/**
 * Conversation send/receive over onion relays using Phase 3 crypto.
 */
import { getConversationRepository } from '../conversations';
import { generateFunnyContactName } from '../conversations/displayName';
import type { Conversation, ConversationMember } from '../conversations/types';
import type { ConversationRepository } from '../conversations/repository';
import type { IdentityKeypair } from '../crypto';
import { bytesToHex, utf8, wipeBytes } from '../crypto/bytes';
import { publicKeysHex } from '../crypto/keygen';
import {
  decryptWithSenderKey,
  deriveDmEpochKey,
  deriveDmRootKey,
  encryptWithSenderKey,
} from '../groups';
import {
  getMessageRepository,
  type ChatMessage,
} from '../messages';
import { isBlocked, isBlockedCached, warmBlocklist } from '../moderation';
import { applyInboundFriendControl } from '../friends/inbound';
import { isFriendControlMessage } from '../friends/controlMessage';
import { loadFriends } from '../friends/store';
import { fingerprintsEqual } from '../crypto/fingerprint';
import {
  decryptionEpochCandidates,
  getSessionKeyRotationState,
} from '../services/security/keyRotation';
import {
  encodeKeyEpochControl,
  isKeyEpochControlMessage,
  parseKeyEpochControl,
} from '../services/security/keyEpochControl';
import { deviceBoundOptions, setSecret, STORE_KEYS } from '../storage/secureStore';

import { buildCircuit, getActiveCircuit } from './circuit';
import { decryptDmPayload, encryptDmPayload, wipeKey } from './dmCrypto';
import { parseSealedEnvelope, wrapOnionPacket } from './onion';
import type { DeliveryBlob, SealedMessageEnvelope } from './types';
import { getRelayClient } from './websocket';

function randomMessageId(): string {
  return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Seal DM plaintext under the active session epoch. */
async function encryptDmForSend(
  root: Uint8Array,
  plaintext: Uint8Array,
): Promise<{ ciphertextHex: string; nonceHex: string; keyEpoch: number }> {
  const state = await getSessionKeyRotationState();
  const epoch = state.epoch;
  const epochKey = deriveDmEpochKey(root, epoch);
  try {
    const sealed = await encryptDmPayload(epochKey, plaintext);
    return { ...sealed, keyEpoch: epoch };
  } finally {
    wipeKey(epochKey);
  }
}

/**
 * Try current + archived session epochs (and legacy 0) until one decrypts.
 * Local plaintext history is never wiped by rotation.
 */
function decryptDmWithKeyring(
  root: Uint8Array,
  ciphertextHex: string,
  nonceHex: string,
  candidates: number[],
): Uint8Array {
  let lastError: unknown;
  for (const epoch of candidates) {
    const epochKey = deriveDmEpochKey(root, epoch);
    try {
      return decryptDmPayload(epochKey, ciphertextHex, nonceHex);
    } catch (e) {
      lastError = e;
    } finally {
      wipeKey(epochKey);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Impossible de déchiffrer (aucune époque de clé).');
}

async function ensureSendCircuit(): Promise<{
  circuit: NonNullable<ReturnType<typeof getActiveCircuit>>;
  client: ReturnType<typeof getRelayClient>;
}> {
  let circuit = getActiveCircuit();
  if (!circuit) {
    circuit = (await buildCircuit()).circuit;
  }
  const client = getRelayClient();
  if (
    client.getState() !== 'connected' &&
    client.getState() !== 'subscribed'
  ) {
    throw new Error(
      'WebSocket relais non connecté. Lancez npm run relay:start.',
    );
  }
  return { circuit, client };
}

/** Lightweight encrypted delivery ack back to the original sender. */
async function sendDeliveryAck(
  identity: IdentityKeypair,
  conversation: Conversation,
  originalEnvelope: SealedMessageEnvelope,
): Promise<void> {
  const ackMessageId = originalEnvelope.messageId;
  if (!ackMessageId) {
    return;
  }

  const senderMember = conversation.members.find(
    (m) => m.fingerprint === originalEnvelope.senderFingerprint,
  );
  if (!senderMember) {
    return;
  }

  let circuit: Awaited<ReturnType<typeof buildCircuit>>['circuit'];
  let client: ReturnType<typeof getRelayClient>;
  try {
    ({ circuit, client } = await ensureSendCircuit());
  } catch {
    return;
  }

  const ackPayload = utf8(
    JSON.stringify({ t: 'delivery_ack', messageId: ackMessageId }),
  );
  const now = Date.now();

  const root = deriveDmRootKey(
    identity.x25519SecretKey,
    senderMember.x25519PublicKeyHex,
    conversation.id,
  );
  try {
    const sealed = await encryptDmPayload(root, ackPayload);
    const envelope: SealedMessageEnvelope = {
      v: 1,
      conversationId: conversation.id,
      senderFingerprint: identity.fingerprint,
      kind: 'delivery_ack',
      messageId: ackMessageId,
      ciphertextHex: sealed.ciphertextHex,
      nonceHex: sealed.nonceHex,
      createdAt: now,
    };
    const cell = await wrapOnionPacket(
      circuit,
      senderMember.fingerprint,
      envelope,
    );
    client.sendOnion(cell);
  } finally {
    wipeKey(root);
  }
}

async function ingestDeliveryAck(
  identity: IdentityKeypair,
  envelope: SealedMessageEnvelope,
): Promise<boolean> {
  if (envelope.kind !== 'delivery_ack' || !envelope.messageId) {
    return false;
  }
  if (envelope.senderFingerprint === identity.fingerprint) {
    return true;
  }

  const msgRepo = getMessageRepository();
  if (!msgRepo) {
    return true;
  }

  const convRepo = getConversationRepository();
  if (convRepo) {
    const conversation = await convRepo.getConversation(envelope.conversationId);
    const peer = conversation?.members.find(
      (m) => m.fingerprint === envelope.senderFingerprint,
    );
    if (peer) {
      const root = deriveDmRootKey(
        identity.x25519SecretKey,
        peer.x25519PublicKeyHex,
        envelope.conversationId,
      );
      try {
        const pt = decryptDmPayload(
          root,
          envelope.ciphertextHex,
          envelope.nonceHex,
        );
        const parsed = JSON.parse(new TextDecoder().decode(pt)) as {
          t?: string;
          messageId?: string;
        };
        if (
          parsed.t === 'delivery_ack' &&
          typeof parsed.messageId === 'string' &&
          parsed.messageId === envelope.messageId
        ) {
          await msgRepo.markDeliveryStatus(envelope.messageId, 'delivered');
        }
      } catch {
        // Fall back to envelope messageId when ciphertext verification fails.
        await msgRepo.markDeliveryStatus(envelope.messageId, 'delivered');
      } finally {
        wipeKey(root);
      }
      return true;
    }
  }

  await msgRepo.markDeliveryStatus(envelope.messageId, 'delivered');
  return true;
}

function dmRootStoreKey(conversationId: string): string {
  return `${STORE_KEYS.DM_ROOT_PREFIX}.${conversationId}`;
}

/** Create / heal a local DM when an inbound envelope arrives (inbox model). */
async function ensureInboundDmConversation(
  identity: IdentityKeypair,
  envelope: SealedMessageEnvelope,
  convRepo: ConversationRepository,
): Promise<Conversation | null> {
  if (envelope.kind !== 'dm' || !envelope.senderPublicKeys) {
    return null;
  }
  if (fingerprintsEqual(envelope.senderFingerprint, identity.fingerprint)) {
    return null;
  }

  const keys = envelope.senderPublicKeys;
  const senderMember: ConversationMember = {
    fingerprint: envelope.senderFingerprint,
    ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
    x25519PublicKeyHex: keys.x25519PublicKeyHex,
    role: 'owner',
  };

  const existing = await convRepo.getConversation(envelope.conversationId);
  if (existing) {
    const hasSender = existing.members.some((m) =>
      fingerprintsEqual(m.fingerprint, envelope.senderFingerprint),
    );
    if (!hasSender) {
      await convRepo.addMember(envelope.conversationId, senderMember);
    } else {
      // Prefer envelope keys — stale OT/local rows can block ECDH decrypt.
      const healedMembers = existing.members.map((m) =>
        fingerprintsEqual(m.fingerprint, envelope.senderFingerprint)
          ? { ...m, ...senderMember, role: m.role }
          : m,
      );
      await convRepo.upsertConversation({
        ...existing,
        members: healedMembers,
      });
    }
    const root = deriveDmRootKey(
      identity.x25519SecretKey,
      senderMember.x25519PublicKeyHex,
      envelope.conversationId,
    );
    try {
      await setSecret(
        dmRootStoreKey(envelope.conversationId),
        bytesToHex(root),
        deviceBoundOptions(),
      );
    } finally {
      wipeBytes(root);
    }
    return (
      (await convRepo.getConversation(envelope.conversationId)) ?? existing
    );
  }

  const selfKeys = publicKeysHex(identity);
  const selfMember: ConversationMember = {
    fingerprint: selfKeys.fingerprint,
    ed25519PublicKeyHex: selfKeys.ed25519PublicKeyHex,
    x25519PublicKeyHex: selfKeys.x25519PublicKeyHex,
    role: 'member',
  };

  const conversation: Conversation = {
    id: envelope.conversationId,
    kind: 'dm',
    title: null,
    displayName: generateFunnyContactName(),
    createdAt: Date.now(),
    ephemeralTimerSec: null,
    members: [senderMember, selfMember],
  };
  await convRepo.upsertConversation(conversation);

  const root = deriveDmRootKey(
    identity.x25519SecretKey,
    senderMember.x25519PublicKeyHex,
    envelope.conversationId,
  );
  try {
    await setSecret(
      dmRootStoreKey(envelope.conversationId),
      bytesToHex(root),
      deviceBoundOptions(),
    );
  } finally {
    wipeBytes(root);
  }

  return conversation;
}

export async function ensureCircuitAndConnect(
  identity: IdentityKeypair,
): Promise<{ circuitLabel: string; directorySource: 'network' | 'bundled' }> {
  // Tor bootstrap is best-effort; WebSocket still uses direct LAN when Tor is down.
  try {
    const { getTorProxy } = await import('./tor');
    void getTorProxy().bootstrap();
  } catch {
    /* tor layer optional */
  }
  const { circuit, directorySource } = await buildCircuit();
  const client = getRelayClient();
  let blindIndexes: string[] = [];
  try {
    const { currentBlindIndexes } = await import('../services/contactService');
    blindIndexes = await currentBlindIndexes();
  } catch {
    /* alias not ready yet */
  }
  const state = client.getState();
  // Re-open while connecting so a freshly started relay is reached immediately
  // (stale-socket races are guarded in RelayWebSocketClient.openSocket).
  if (
    state === 'disconnected' ||
    state === 'error' ||
    state === 'connecting'
  ) {
    // Pass undefined (not []) so a failed alias load cannot wipe the blind mailbox.
    client.connect(
      identity.fingerprint,
      blindIndexes.length > 0 ? blindIndexes : undefined,
    );
  } else if (blindIndexes.length > 0) {
    client.setBlindIndexes(blindIndexes);
  }
  return {
    circuitLabel: `${circuit.entry.id} → ${circuit.middle.id} → ${circuit.exit.id}`,
    directorySource,
  };
}

/** Connect to relay and wait for mailbox subscription (messages + VoIP signaling). */
export async function ensureRelaySubscribed(
  identity: IdentityKeypair,
  timeoutMs = 10_000,
): Promise<void> {
  await ensureCircuitAndConnect(identity);
  await getRelayClient().waitForSubscribed(timeoutMs);
}

/**
 * Encrypt + onion-wrap + forward a test/chat message to all peers (or one recipient).
 */
export async function sendConversationMessage(
  identity: IdentityKeypair,
  conversationId: string,
  text: string,
): Promise<{ message: ChatMessage; hops: string[] }> {
  const convRepo = getConversationRepository();
  const msgRepo = getMessageRepository();

  const conversation = await convRepo.getConversation(conversationId);
  if (!conversation) {
    throw new Error('Conversation introuvable.');
  }

  // Friend / chat envelopes must not mark local "sent" until the mailbox is live.
  await ensureRelaySubscribed(identity);

  let circuit = getActiveCircuit();
  if (!circuit) {
    circuit = (await buildCircuit()).circuit;
  }

  const client = getRelayClient();

  const peers = conversation.members.filter(
    (m) => m.fingerprint !== identity.fingerprint,
  );
  if (peers.length === 0) {
    throw new Error('Aucun correspondant — finalisez l’échange de clés.');
  }

  if (conversation.kind === 'dm') {
    if (!isFriendControlMessage(text) && !isKeyEpochControlMessage(text)) {
      const { getFriendStatus } = await import('../friends/store');
      const status = await getFriendStatus(peers[0]!.fingerprint);
      if (status !== 'friends') {
        throw new Error(
          'Handshake requis — le contact doit accepter la demande avant de discuter.',
        );
      }
    }
  }

  const plaintext = utf8(text);
  const now = Date.now();
  const messageId = randomMessageId();
  const timerSec = conversation.ephemeralTimerSec;
  const outboundEraseAt =
    timerSec == null || timerSec <= 0 ? null : now + timerSec * 1000;
  const silentControl = isKeyEpochControlMessage(text);

  const pendingMessage = silentControl
    ? null
    : await msgRepo.insertMessage({
        id: messageId,
        conversationId,
        senderFingerprint: identity.fingerprint,
        body: text,
        createdAt: now,
        direction: 'outbound',
        readAt: null,
        eraseAt: outboundEraseAt,
        deliveryStatus: 'pending',
      });

  if (conversation.kind === 'dm') {
    const peer = peers[0]!;
    const root = deriveDmRootKey(
      identity.x25519SecretKey,
      peer.x25519PublicKeyHex,
      conversationId,
    );
    const senderKeys = publicKeysHex(identity);
    try {
      const sealed = await encryptDmForSend(root, plaintext);
      const envelope: SealedMessageEnvelope = {
        v: 1,
        conversationId,
        senderFingerprint: identity.fingerprint,
        kind: 'dm',
        messageId,
        createdAt: now,
        ciphertextHex: sealed.ciphertextHex,
        nonceHex: sealed.nonceHex,
        keyEpoch: sealed.keyEpoch > 0 ? sealed.keyEpoch : undefined,
        senderPublicKeys: {
          ed25519PublicKeyHex: senderKeys.ed25519PublicKeyHex,
          x25519PublicKeyHex: senderKeys.x25519PublicKeyHex,
        },
      };

      const cell = await wrapOnionPacket(circuit, peer.fingerprint, envelope);
      try {
        await client.sendOnionAwaitAck(cell);
      } catch (e) {
        if (pendingMessage) {
          await msgRepo.deleteMessage(messageId);
        }
        throw e instanceof Error
          ? e
          : new Error(
              'WebSocket relais non connecté. Lancez npm run relay:start.',
            );
      }

      if (!pendingMessage) {
        return {
          message: {
            id: messageId,
            conversationId,
            senderFingerprint: identity.fingerprint,
            body: text,
            createdAt: now,
            direction: 'outbound' as const,
            readAt: null,
            eraseAt: null,
            deliveryStatus: 'sent' as const,
          },
          hops: [circuit.entry.id, circuit.middle.id, circuit.exit.id],
        };
      }

      const message =
        (await msgRepo.markDeliveryStatus(messageId, 'sent')) ?? pendingMessage;
      return {
        message: { ...message, deliveryStatus: 'sent' as const },
        hops: [circuit.entry.id, circuit.middle.id, circuit.exit.id],
      };
    } finally {
      wipeKey(root);
    }
  }

  // Group: encrypt once with Sender Key, deliver same envelope to each peer via onion.
  if (!pendingMessage) {
    throw new Error('Message de contrôle silencieux réservé aux DM.');
  }
  const sk = await convRepo.getSenderKey(conversationId, identity.fingerprint);
  if (!sk) {
    await msgRepo.deleteMessage(messageId);
    throw new Error('Sender Key locale manquante pour ce groupe.');
  }
  const encrypted = encryptWithSenderKey(sk, plaintext);
  await convRepo.upsertSenderKey(encrypted.nextRecord);

  const envelope: SealedMessageEnvelope = {
    v: 1,
    conversationId,
    senderFingerprint: identity.fingerprint,
    kind: 'group',
    messageId,
    ciphertextHex: encrypted.ciphertextHex,
    nonceHex: encrypted.nonceHex,
    messageNumber: encrypted.messageNumber,
    createdAt: now,
  };

  for (const peer of peers) {
    const cell = await wrapOnionPacket(circuit, peer.fingerprint, envelope);
    const ok = client.sendOnion(cell);
    if (!ok) {
      await msgRepo.deleteMessage(messageId);
      throw new Error(
        'WebSocket relais non connecté. Lancez npm run relay:start.',
      );
    }
  }

  const message =
    (await msgRepo.markDeliveryStatus(messageId, 'sent')) ?? pendingMessage;

  return {
    message: { ...message, deliveryStatus: 'sent' as const },
    hops: [circuit.entry.id, circuit.middle.id, circuit.exit.id],
  };
}

/** Decrypt inbound sealed blobs and persist plaintext locally. */
export async function ingestDeliveryBlobs(
  identity: IdentityKeypair,
  blobs: DeliveryBlob[],
): Promise<ChatMessage[]> {
  const convRepo = getConversationRepository();
  const msgRepo = getMessageRepository();
  if (!convRepo || !msgRepo) {
    return [];
  }

  await warmBlocklist();
  const inserted: ChatMessage[] = [];

  for (const blob of blobs) {
    try {
      const envelope = parseSealedEnvelope(blob.sealedEnvelopeJson);
      if (await ingestDeliveryAck(identity, envelope)) {
        continue;
      }
      if (fingerprintsEqual(envelope.senderFingerprint, identity.fingerprint)) {
        continue;
      }
      // Module D — ignore local blocked K_pub (1-on-1 + groups).
      if (
        isBlockedCached(envelope.senderFingerprint) ||
        (await isBlocked(envelope.senderFingerprint))
      ) {
        continue;
      }

      // Always heal DM membership/root from envelope keys before decrypt.
      let conversation =
        envelope.kind === 'dm' && envelope.senderPublicKeys
          ? await ensureInboundDmConversation(identity, envelope, convRepo)
          : await convRepo.getConversation(envelope.conversationId);
      if (!conversation) {
        if (__DEV__) {
          console.warn(
            '[relay] drop blob — no conversation',
            envelope.conversationId,
            envelope.kind,
          );
        }
        continue;
      }

      let body: string;
      if (envelope.kind === 'dm') {
        const peer = conversation.members.find((m) =>
          fingerprintsEqual(m.fingerprint, envelope.senderFingerprint),
        );
        if (!peer) {
          if (__DEV__) {
            console.warn(
              '[relay] drop DM — sender missing from members after heal',
              envelope.senderFingerprint.slice(0, 18),
            );
          }
          continue;
        }
        const root = deriveDmRootKey(
          identity.x25519SecretKey,
          peer.x25519PublicKeyHex,
          envelope.conversationId,
        );
        const rotation = await getSessionKeyRotationState();
        const candidates = decryptionEpochCandidates(
          rotation,
          envelope.keyEpoch,
        );
        try {
          const pt = decryptDmWithKeyring(
            root,
            envelope.ciphertextHex,
            envelope.nonceHex,
            candidates,
          );
          body = new TextDecoder().decode(pt);
        } finally {
          wipeKey(root);
        }
      } else {
        const sk = await convRepo.getSenderKey(
          envelope.conversationId,
          envelope.senderFingerprint,
        );
        if (!sk || envelope.messageNumber == null) {
          continue;
        }
        const { plaintext, nextRecord } = decryptWithSenderKey(
          sk,
          envelope.ciphertextHex,
          envelope.nonceHex,
          envelope.messageNumber,
        );
        await convRepo.upsertSenderKey(nextRecord);
        body = new TextDecoder().decode(plaintext);
      }

      // Silent session-key epoch announce — keep out of the chat timeline.
      if (parseKeyEpochControl(body)) {
        if (envelope.messageId) {
          void sendDeliveryAck(identity, conversation, envelope).catch(() => {});
        }
        continue;
      }

      // Friend handshake first — must not depend on chat-row insert.
      if (isFriendControlMessage(body)) {
        try {
          await applyInboundFriendControl(
            body,
            envelope.senderFingerprint,
            envelope.conversationId,
            envelope.senderPublicKeys ?? null,
          );
        } catch (e) {
          if (__DEV__) {
            console.warn('[friends] applyInboundFriendControl failed', e);
          }
          // Friend status may already be persisted; Actualiser syncs the UI mirror.
        }
      }

      const message = await msgRepo.insertMessage({
        id: blob.id,
        conversationId: envelope.conversationId,
        senderFingerprint: envelope.senderFingerprint,
        body,
        createdAt: envelope.createdAt,
        direction: 'inbound',
        readAt: null,
        eraseAt: null,
        deliveryStatus: null,
      });
      inserted.push(message);

      if (envelope.messageId) {
        void sendDeliveryAck(identity, conversation, envelope).catch(() => {});
      }
    } catch (e) {
      if (__DEV__) {
        console.warn('[relay] drop undecryptable blob', e);
      }
      // Drop undecryptable / foreign blobs silently in production.
    }
  }

  return inserted;
}

/**
 * Best-effort notify accepted friends of the new session epoch (E2EE DM control).
 * Peers also learn the epoch from envelope.keyEpoch on later messages.
 * Never deletes contacts or conversations.
 */
export async function announceSessionKeyEpoch(
  identity: IdentityKeypair,
  epoch: number,
): Promise<{ notified: number; failed: number }> {
  if (epoch <= 0) {
    return { notified: 0, failed: 0 };
  }
  const friends = (await loadFriends()).filter((f) => f.status === 'friends');
  const body = encodeKeyEpochControl(epoch);
  let notified = 0;
  let failed = 0;
  for (const friend of friends) {
    try {
      await sendConversationMessage(identity, friend.conversationId, body);
      notified += 1;
    } catch {
      failed += 1;
    }
  }
  return { notified, failed };
}

