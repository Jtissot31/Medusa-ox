/**
 * E2EE contact handshake after alias blind-index discovery.
 *
 * Contact requests are onion-routed to SHA256(alias‖pepper) mailboxes (not
 * cleartext pubkey). Accept exchanges public keys and provisions a DM root;
 * refuse/ignore never sends a network confirmation.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import { getConversationRepository } from '../conversations';
import type { ConversationMember } from '../conversations/types';
import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../crypto/bytes';
import { deterministicDmConversationId } from '../crypto/fingerprint';
import {
  publicKeysHex,
  type IdentityKeypair,
} from '../crypto/keygen';
import { setFriendStatus } from '../friends/store';
import { deriveDmRootKey } from '../groups';
import { buildCircuit, getActiveCircuit } from '../network/circuit';
import { wrapOnionPayload } from '../network/onion';
import type { DeliveryBlob } from '../network/types';
import { getRelayClient } from '../network/websocket';
import {
  deviceBoundOptions,
  setSecret,
  STORE_KEYS,
} from '../storage/secureStore';

import {
  computeBlindIndex,
  normalizeAlias,
  recordIncomingContactRequest,
  resolveOutgoingOnAccept,
  type EnvelopeSenderPublicKeys,
  type PendingContactRequest,
} from './contactService';

const CONTACT_SEAL_INFO = utf8('MEDUSA-OX-CONTACT-SEAL-v1');

export type ContactRequestInner = {
  v: 1;
  kind: 'contact_request';
  requestId: string;
  targetAlias: string;
  senderAlias: string;
  senderFingerprint: string;
  senderPublicKeys: EnvelopeSenderPublicKeys;
  createdAt: number;
};

export type SealedContactRequestEnvelope = {
  v: 1;
  kind: 'contact_request_sealed';
  /** Blind index hex — routing hint only (also onion recipient). */
  blindIndex: string;
  ciphertextHex: string;
  nonceHex: string;
};

export type HandshakeAcceptEnvelope = {
  v: 1;
  kind: 'handshake_accept';
  requestId: string;
  conversationId: string;
  acceptorAlias: string;
  acceptorFingerprint: string;
  acceptorPublicKeys: EnvelopeSenderPublicKeys;
  createdAt: number;
};

export type HandshakeEnvelope =
  | SealedContactRequestEnvelope
  | HandshakeAcceptEnvelope;

function dmRootStoreKey(conversationId: string): string {
  return `${STORE_KEYS.DM_ROOT_PREFIX}.${conversationId}`;
}

function randomRequestId(): string {
  return `cr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Alias-derived AES key — exit relay never sees clear contact metadata. */
async function deriveContactSealKey(alias: string): Promise<Uint8Array> {
  const normalized = normalizeAlias(alias);
  if (!normalized) {
    throw new Error('Alias invalide pour le scellement.');
  }
  const ikm = sha256(utf8(`seal:${normalized}`));
  try {
    return hkdf(sha256, ikm, undefined, CONTACT_SEAL_INFO, 32);
  } finally {
    wipeBytes(ikm);
  }
}

export async function sealContactRequest(
  targetAlias: string,
  inner: ContactRequestInner,
): Promise<SealedContactRequestEnvelope> {
  const key = await deriveContactSealKey(targetAlias);
  try {
    const nonce = await Crypto.getRandomBytesAsync(12);
    const aes = gcm(key, nonce);
    const ciphertext = aes.encrypt(utf8(JSON.stringify(inner)));
    return {
      v: 1,
      kind: 'contact_request_sealed',
      blindIndex: computeBlindIndex(targetAlias),
      ciphertextHex: bytesToHex(ciphertext),
      nonceHex: bytesToHex(nonce),
    };
  } finally {
    wipeBytes(key);
  }
}

export async function openSealedContactRequest(
  myAlias: string,
  envelope: SealedContactRequestEnvelope,
): Promise<ContactRequestInner | null> {
  const key = await deriveContactSealKey(myAlias);
  try {
    const aes = gcm(key, hexToBytes(envelope.nonceHex));
    const pt = aes.decrypt(hexToBytes(envelope.ciphertextHex));
    const parsed = JSON.parse(new TextDecoder().decode(pt)) as ContactRequestInner;
    if (
      parsed?.v !== 1 ||
      parsed.kind !== 'contact_request' ||
      typeof parsed.requestId !== 'string' ||
      typeof parsed.senderFingerprint !== 'string' ||
      !parsed.senderPublicKeys
    ) {
      return null;
    }
    const target = normalizeAlias(parsed.targetAlias);
    const mine = normalizeAlias(myAlias);
    if (!target || !mine || target !== mine) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  } finally {
    wipeBytes(key);
  }
}

export function parseHandshakeEnvelope(json: string): HandshakeEnvelope | null {
  try {
    const parsed = JSON.parse(json) as Partial<HandshakeEnvelope>;
    if (parsed?.v !== 1) {
      return null;
    }
    if (
      parsed.kind === 'contact_request_sealed' &&
      typeof parsed.blindIndex === 'string' &&
      typeof parsed.ciphertextHex === 'string' &&
      typeof parsed.nonceHex === 'string'
    ) {
      return parsed as SealedContactRequestEnvelope;
    }
    if (
      parsed.kind === 'handshake_accept' &&
      typeof parsed.requestId === 'string' &&
      typeof parsed.conversationId === 'string' &&
      typeof parsed.acceptorAlias === 'string' &&
      typeof parsed.acceptorFingerprint === 'string' &&
      parsed.acceptorPublicKeys &&
      typeof parsed.acceptorPublicKeys.ed25519PublicKeyHex === 'string' &&
      typeof parsed.acceptorPublicKeys.x25519PublicKeyHex === 'string'
    ) {
      return parsed as HandshakeAcceptEnvelope;
    }
    return null;
  } catch {
    return null;
  }
}

async function ensureSendCircuit(
  identity: IdentityKeypair,
): Promise<{
  circuit: NonNullable<ReturnType<typeof getActiveCircuit>>;
  client: ReturnType<typeof getRelayClient>;
}> {
  const { ensureRelaySubscribed } = await import('../network/messaging');
  await ensureRelaySubscribed(identity);
  let circuit = getActiveCircuit();
  if (!circuit) {
    circuit = (await buildCircuit()).circuit;
  }
  return { circuit, client: getRelayClient() };
}

export function buildContactRequestInner(params: {
  identity: IdentityKeypair;
  senderAlias: string;
  targetAlias: string;
  requestId?: string;
}): ContactRequestInner {
  const keys = publicKeysHex(params.identity);
  return {
    v: 1,
    kind: 'contact_request',
    requestId: params.requestId ?? randomRequestId(),
    targetAlias: normalizeAlias(params.targetAlias) ?? params.targetAlias,
    senderAlias: normalizeAlias(params.senderAlias) ?? params.senderAlias,
    senderFingerprint: params.identity.fingerprint,
    senderPublicKeys: {
      ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
      x25519PublicKeyHex: keys.x25519PublicKeyHex,
    },
    createdAt: Date.now(),
  };
}

/** Onion-forward a sealed contact request to the peer's blind-index mailbox. */
export async function sendSealedContactRequest(
  identity: IdentityKeypair,
  targetAlias: string,
  inner: ContactRequestInner,
): Promise<void> {
  const { circuit, client } = await ensureSendCircuit(identity);
  const sealed = await sealContactRequest(targetAlias, inner);
  const blindIndex = sealed.blindIndex;
  const cell = await wrapOnionPayload(circuit, blindIndex, sealed);
  await client.sendOnionAwaitAck(cell);
  void identity;
}

async function storeDmRoot(
  identity: IdentityKeypair,
  peerX25519PublicKeyHex: string,
  conversationId: string,
): Promise<void> {
  const root = deriveDmRootKey(
    identity.x25519SecretKey,
    peerX25519PublicKeyHex,
    conversationId,
  );
  try {
    await setSecret(
      dmRootStoreKey(conversationId),
      bytesToHex(root),
      deviceBoundOptions(),
    );
  } finally {
    wipeBytes(root);
  }
}

async function upsertHandshakeConversation(
  identity: IdentityKeypair,
  peer: {
    fingerprint: string;
    publicKeys: EnvelopeSenderPublicKeys;
    displayAlias: string;
  },
): Promise<string> {
  const conversationId = deterministicDmConversationId(
    identity.fingerprint,
    peer.fingerprint,
  );
  const repo = getConversationRepository();
  const existing = await repo.getConversation(conversationId);
  const selfKeys = publicKeysHex(identity);
  const selfMember: ConversationMember = {
    fingerprint: selfKeys.fingerprint,
    ed25519PublicKeyHex: selfKeys.ed25519PublicKeyHex,
    x25519PublicKeyHex: selfKeys.x25519PublicKeyHex,
    role: 'member',
  };
  const peerMember: ConversationMember = {
    fingerprint: peer.fingerprint,
    ed25519PublicKeyHex: peer.publicKeys.ed25519PublicKeyHex,
    x25519PublicKeyHex: peer.publicKeys.x25519PublicKeyHex,
    role: 'owner',
  };

  if (existing) {
    const hasPeer = existing.members.some(
      (m) => m.fingerprint === peer.fingerprint,
    );
    if (!hasPeer) {
      await repo.addMember(conversationId, peerMember);
    }
    if (!existing.displayName?.trim()) {
      await repo.setDisplayName(conversationId, peer.displayAlias);
    }
  } else {
    await repo.upsertConversation({
      id: conversationId,
      kind: 'dm',
      title: null,
      displayName: peer.displayAlias,
      createdAt: Date.now(),
      ephemeralTimerSec: null,
      members: [peerMember, selfMember],
    });
  }

  await storeDmRoot(
    identity,
    peer.publicKeys.x25519PublicKeyHex,
    conversationId,
  );
  await setFriendStatus(peer.fingerprint, conversationId, 'friends');
  return conversationId;
}

/** Accept an incoming alias contact request — creates DM + notifies sender. */
export async function acceptContactHandshake(
  identity: IdentityKeypair,
  pending: PendingContactRequest,
  myAlias: string,
): Promise<{ conversationId: string }> {
  if (pending.direction !== 'incoming' || !pending.peerPublicKeys) {
    throw new Error('Demande entrante invalide.');
  }

  const conversationId = await upsertHandshakeConversation(identity, {
    fingerprint: pending.peerFingerprint,
    publicKeys: pending.peerPublicKeys,
    displayAlias: pending.peerAlias,
  });

  const keys = publicKeysHex(identity);
  const accept: HandshakeAcceptEnvelope = {
    v: 1,
    kind: 'handshake_accept',
    requestId: pending.id,
    conversationId,
    acceptorAlias: normalizeAlias(myAlias) ?? myAlias,
    acceptorFingerprint: identity.fingerprint,
    acceptorPublicKeys: {
      ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
      x25519PublicKeyHex: keys.x25519PublicKeyHex,
    },
    createdAt: Date.now(),
  };

  const { circuit, client } = await ensureSendCircuit(identity);
  const cell = await wrapOnionPayload(
    circuit,
    pending.peerFingerprint,
    accept,
  );
  await client.sendOnionAwaitAck(cell);

  return { conversationId };
}

async function handleInboundSealedRequest(
  identity: IdentityKeypair,
  envelope: SealedContactRequestEnvelope,
  myAlias: string,
): Promise<boolean> {
  const expectedBlind = computeBlindIndex(myAlias);
  if (envelope.blindIndex !== expectedBlind) {
    // Stale alias / wrong mailbox — drop silently.
    return true;
  }
  const inner = await openSealedContactRequest(myAlias, envelope);
  if (!inner) {
    return true;
  }
  if (inner.senderFingerprint === identity.fingerprint) {
    return true;
  }
  await recordIncomingContactRequest({
    id: inner.requestId,
    peerAlias: normalizeAlias(inner.senderAlias) ?? inner.senderAlias,
    peerFingerprint: inner.senderFingerprint,
    peerPublicKeys: inner.senderPublicKeys,
    createdAt: inner.createdAt,
  });
  return true;
}

async function handleInboundAccept(
  identity: IdentityKeypair,
  envelope: HandshakeAcceptEnvelope,
): Promise<boolean> {
  if (envelope.acceptorFingerprint === identity.fingerprint) {
    return true;
  }
  await upsertHandshakeConversation(identity, {
    fingerprint: envelope.acceptorFingerprint,
    publicKeys: envelope.acceptorPublicKeys,
    displayAlias: normalizeAlias(envelope.acceptorAlias) ?? envelope.acceptorAlias,
  });
  await resolveOutgoingOnAccept(envelope.requestId, {
    peerFingerprint: envelope.acceptorFingerprint,
    peerAlias: normalizeAlias(envelope.acceptorAlias) ?? envelope.acceptorAlias,
    conversationId: envelope.conversationId,
  });
  return true;
}

/** Ingest handshake / sealed contact blobs from the relay mailbox. */
export async function ingestHandshakeBlob(
  identity: IdentityKeypair,
  blob: DeliveryBlob,
  myAlias: string | null,
): Promise<boolean> {
  const envelope = parseHandshakeEnvelope(blob.sealedEnvelopeJson);
  if (!envelope) {
    return false;
  }
  if (envelope.kind === 'contact_request_sealed') {
    if (!myAlias) {
      return true;
    }
    return handleInboundSealedRequest(identity, envelope, myAlias);
  }
  return handleInboundAccept(identity, envelope);
}
