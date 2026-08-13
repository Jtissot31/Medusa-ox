/**
 * Encrypted WebSocket signaling for VoIP (zero-metadata relay forwarding).
 *
 * Relay sees: recipient fingerprint + opaque ciphertext + nonce.
 * conversationId and SDP/ICE live inside the AES-GCM payload (DM root key).
 */
import Constants from 'expo-constants';
import { gcm } from '@noble/ciphers/aes.js';

import { getConversationRepository } from '../conversations';
import type { IdentityKeypair } from '../crypto';
import { fingerprintsEqual } from '../crypto/fingerprint';
import { hexToBytes, utf8 } from '../crypto/bytes';
import { deriveDmRootKey } from '../groups';
import { ensureRelaySubscribed } from '../network/messaging';
import { encryptDmPayload, wipeKey } from '../network/dmCrypto';
import { getRelayClient } from '../network/websocket';

export type CallSignalType =
  | 'ring'
  | 'offer'
  | 'answer'
  | 'ice-candidate'
  | 'hangup'
  | 'reject';

export type CallSignalPayload = {
  v: 1;
  type: CallSignalType;
  callId: string;
  conversationId: string;
  fromFingerprint: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  anonymizationMode?: string;
  ts: number;
};

export type DecryptedCallSignal = CallSignalPayload & {
  nonceHex: string;
};

type SignalListener = (signal: DecryptedCallSignal) => void | Promise<void>;

const listeners = new Set<SignalListener>();

/** Serialize decrypt so ring always lands before offer/ICE from the same burst. */
let inboundDecryptChain: Promise<void> = Promise.resolve();

/** Expo Go — full push unavailable; log stub for silent wake. */
export function isPushSignalingAvailable(): boolean {
  return Constants.appOwnership !== 'expo';
}

/** Stub: would wake app via silent push when callee is backgrounded. */
export function stubPushIncomingCall(callId: string, conversationId: string): void {
  if (isPushSignalingAvailable()) {
    return;
  }
  console.info(
    `[medusa-ox/voip] push stub · appel entrant ${callId.slice(0, 8)}… ` +
      `(conversation ${conversationId.slice(0, 8)}…) — Expo Go ne supporte pas le push silencieux.`,
  );
}

export function subscribeCallSignals(listener: SignalListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function decryptDmPayloadLocal(
  rootKey: Uint8Array,
  ciphertextHex: string,
  nonceHex: string,
): Uint8Array {
  const aes = gcm(rootKey, hexToBytes(nonceHex));
  return aes.decrypt(hexToBytes(ciphertextHex));
}

async function tryDecryptSignal(
  identity: IdentityKeypair,
  ciphertextHex: string,
  nonceHex: string,
): Promise<CallSignalPayload | null> {
  const repo = getConversationRepository();
  const conversations = await repo.listConversations();
  for (const conv of conversations) {
    if (conv.kind !== 'dm') {
      continue;
    }
    const peer = conv.members.find(
      (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
    );
    if (!peer) {
      continue;
    }
    const root = deriveDmRootKey(
      identity.x25519SecretKey,
      peer.x25519PublicKeyHex,
      conv.id,
    );
    try {
      const plain = decryptDmPayloadLocal(root, ciphertextHex, nonceHex);
      const payload = JSON.parse(new TextDecoder().decode(plain)) as CallSignalPayload;
      if (payload.v === 1 && payload.conversationId === conv.id) {
        return payload;
      }
    } catch {
      /* wrong key */
    } finally {
      wipeKey(root);
    }
  }
  return null;
}

export function dispatchIncomingCallSignal(
  ciphertextHex: string,
  nonceHex: string,
  identity: IdentityKeypair,
): void {
  inboundDecryptChain = inboundDecryptChain
    .then(async () => {
      const payload = await tryDecryptSignal(identity, ciphertextHex, nonceHex);
      if (!payload || fingerprintsEqual(payload.fromFingerprint, identity.fingerprint)) {
        return;
      }
      stubPushIncomingCall(payload.callId, payload.conversationId);
      const signal: DecryptedCallSignal = { ...payload, nonceHex };
      for (const listener of listeners) {
        await listener(signal);
      }
    })
    .catch(() => {
      /* keep chain alive */
    });
}

function randomCallId(): string {
  return `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export type OutgoingCallContext = {
  callId: string;
  conversationId: string;
  peerFingerprint: string;
};

export async function createOutgoingCallContext(
  identity: IdentityKeypair,
  conversationId: string,
): Promise<OutgoingCallContext> {
  const repo = getConversationRepository();
  const conv = await repo.getConversation(conversationId);
  if (!conv || conv.kind !== 'dm') {
    throw new Error('Appels audio disponibles en 1-on-1 uniquement.');
  }
  const peer = conv.members.find(
    (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
  );
  if (!peer) {
    throw new Error('Correspondant introuvable — finalisez l’échange de clés.');
  }
  const { getFriendStatus } = await import('../friends/store');
  if ((await getFriendStatus(peer.fingerprint)) !== 'friends') {
    throw new Error(
      'Handshake requis — le contact doit accepter avant un appel.',
    );
  }
  return {
    callId: randomCallId(),
    conversationId,
    peerFingerprint: peer.fingerprint,
  };
}

async function resolveDmRoot(
  identity: IdentityKeypair,
  conversationId: string,
): Promise<Uint8Array | null> {
  const repo = getConversationRepository();
  const conv = await repo.getConversation(conversationId);
  if (!conv) {
    return null;
  }
  const peer = conv.members.find(
    (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
  );
  if (!peer) {
    return null;
  }
  return deriveDmRootKey(
    identity.x25519SecretKey,
    peer.x25519PublicKeyHex,
    conversationId,
  );
}

export async function sendCallSignal(
  identity: IdentityKeypair,
  ctx: OutgoingCallContext,
  type: CallSignalType,
  extra: Partial<Pick<CallSignalPayload, 'sdp' | 'candidate' | 'anonymizationMode'>> = {},
): Promise<void> {
  const payload: CallSignalPayload = {
    v: 1,
    type,
    callId: ctx.callId,
    conversationId: ctx.conversationId,
    fromFingerprint: identity.fingerprint,
    ts: Date.now(),
    ...extra,
  };

  const root = await resolveDmRoot(identity, ctx.conversationId);
  if (!root) {
    throw new Error('Clé DM introuvable pour la signalisation.');
  }

  await ensureRelaySubscribed(identity);

  try {
    const plaintext = utf8(JSON.stringify(payload));
    const { ciphertextHex, nonceHex } = await encryptDmPayload(root, plaintext);

    const client = getRelayClient();
    const sent = client.sendCallSignal({
      to: ctx.peerFingerprint,
      ciphertextHex,
      nonceHex,
    });
    if (!sent) {
      throw new Error('Relais WebSocket indisponible pour la signalisation.');
    }
  } finally {
    wipeKey(root);
  }
}

/** Notify relay layer of inbound call_signal frame (from WebSocket). */
export function ingestCallSignalFrame(
  frame: { ciphertextHex: string; nonceHex: string },
  identity: IdentityKeypair,
): void {
  void (async () => {
    const { tryHandleIncomingOtSeal } = await import('../invites/identityOtRedeem');
    const handled = await tryHandleIncomingOtSeal(
      identity,
      frame.ciphertextHex,
      frame.nonceHex,
    );
    if (handled) {
      return;
    }
    dispatchIncomingCallSignal(frame.ciphertextHex, frame.nonceHex, identity);
  })();
}
