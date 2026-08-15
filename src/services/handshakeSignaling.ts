/**
 * E2EE contact handshake after alias blind-index discovery.
 *
 * Contact requests are onion-routed to HMAC-SHA256(key = serverSalt, message = alias) mailboxes (not
 * cleartext pubkey). Accept exchanges public keys and provisions a DM root;
 * refuse/ignore never sends a network confirmation.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import { getConversationRepository, mergeConversationMembers } from '../conversations';
import type { ConversationMember } from '../conversations/types';
import {
  computeBlindIndex,
  DEFAULT_ALIAS_SERVER_SALT,
  normalizeOxAlias,
} from '../crypto/alias';
import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../crypto/bytes';
import {
  deterministicDmConversationId,
  fingerprintsEqual,
  relayFingerprintHex,
} from '../crypto/fingerprint';
import {
  publicKeysHex,
  type IdentityKeypair,
} from '../crypto/keygen';
import { setFriendStatus } from '../friends/store';
import { deriveDmRootKey } from '../groups';
import { buildCircuit } from '../network/circuit';
import { wrapOnionPayload } from '../network/onion';
import type { Circuit, DeliveryBlob } from '../network/types';
import { getRelayClient } from '../network/websocket';
import {
  deviceBoundOptions,
  setSecret,
  STORE_KEYS,
} from '../storage/secureStore';

import { getAliasServerSalt } from './api/AliasService';
import {
  normalizeAlias,
  recordIncomingContactRequest,
  resolveOutgoingOnAccept,
  type EnvelopeSenderPublicKeys,
  type PendingContactRequest,
} from './contactService';

async function routingBlindIndex(alias: string): Promise<string> {
  const salt = await getAliasServerSalt();
  return computeBlindIndex(alias, salt);
}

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
  /** Accepter's PQ Double Ratchet session_init (initiator). */
  pqSessionInit?: {
    v: 1;
    kind: 'session_init';
    conversationId: string;
    x25519PublicKeyHex: string;
    mlKemPublicKeyHex: string;
    cipher: 'aes-gcm' | 'xchacha20';
  };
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
  salt?: string,
): Promise<SealedContactRequestEnvelope> {
  const key = await deriveContactSealKey(targetAlias);
  try {
    const nonce = await Crypto.getRandomBytesAsync(12);
    const aes = gcm(key, nonce);
    const ciphertext = aes.encrypt(utf8(JSON.stringify(inner)));
    const resolvedSalt = salt ?? (await getAliasServerSalt());
    return {
      v: 1,
      kind: 'contact_request_sealed',
      blindIndex: computeBlindIndex(targetAlias, resolvedSalt),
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
  circuit: Circuit;
  client: ReturnType<typeof getRelayClient>;
}> {
  const { ensureRelaySubscribed } = await import('../network/messaging');
  await ensureRelaySubscribed(identity);
  // Always refresh hop keys from /directory — stale circuits after relay restart
  // decrypt-fail or silent-drop on half-open sockets.
  const circuit = (await buildCircuit()).circuit;
  return { circuit, client: getRelayClient() };
}

export function buildContactRequestInner(params: {
  identity: IdentityKeypair;
  senderAlias: string;
  targetAlias: string;
  requestId?: string;
  pqHybridPubs?: {
    x25519PublicKeyHex: string;
    mlKemPublicKeyHex: string;
  };
}): ContactRequestInner {
  const keys = publicKeysHex(params.identity);
  return {
    v: 1,
    kind: 'contact_request',
    requestId: params.requestId ?? randomRequestId(),
    targetAlias: normalizeOxAlias(params.targetAlias) ?? params.targetAlias,
    senderAlias: normalizeOxAlias(params.senderAlias) ?? params.senderAlias,
    senderFingerprint: params.identity.fingerprint,
    senderPublicKeys: {
      ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
      x25519PublicKeyHex: keys.x25519PublicKeyHex,
      ...(params.pqHybridPubs
        ? {
            pqX25519PublicKeyHex: params.pqHybridPubs.x25519PublicKeyHex,
            mlKemPublicKeyHex: params.pqHybridPubs.mlKemPublicKeyHex,
          }
        : {}),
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
  const salt = await getAliasServerSalt({ force: true });
  const sealed = await sealContactRequest(targetAlias, inner, salt);
  const cell = await wrapOnionPayload(circuit, sealed.blindIndex, sealed);
  await client.sendOnionAwaitAck(cell);
  void identity;
}

/** Fingerprint mailbox is canonical; alias blind-index is a fallback if the peer's FP sub is stale. */
async function notifyHandshakeAccept(
  identity: IdentityKeypair,
  accept: HandshakeAcceptEnvelope,
  dest: { fingerprint: string; alias?: string | null },
): Promise<void> {
  const { circuit, client } = await ensureSendCircuit(identity);
  const cell = await wrapOnionPayload(circuit, dest.fingerprint, accept);
  await client.sendOnionAwaitAck(cell);
  const alias = dest.alias ? normalizeAlias(dest.alias) : null;
  if (!alias) {
    return;
  }
  try {
    const blind = await routingBlindIndex(alias);
    const fpHex = relayFingerprintHex(dest.fingerprint);
    if (blind === fpHex) {
      return;
    }
    const aliasCell = await wrapOnionPayload(circuit, blind, accept);
    await client.sendOnionAwaitAck(aliasCell);
  } catch {
    /* Fingerprint delivery already succeeded. */
  }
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

function assertPeerHandshakeKeys(keys: EnvelopeSenderPublicKeys): void {
  if (
    typeof keys.ed25519PublicKeyHex !== 'string' ||
    keys.ed25519PublicKeyHex.length !== 64 ||
    typeof keys.x25519PublicKeyHex !== 'string' ||
    keys.x25519PublicKeyHex.length !== 64
  ) {
    throw new Error('Clés du correspondant invalides — handshake incomplet.');
  }
}

/**
 * Local half of alias handshake: bind DM to peer fingerprint, store ECDH root,
 * initialize PQ Double Ratchet when hybrid pubs are known, mark friends so BOTH
 * parties can send immediately (no wait for first inbound).
 */
export async function establishAcceptedDmSession(
  identity: IdentityKeypair,
  peer: {
    fingerprint: string;
    publicKeys: EnvelopeSenderPublicKeys;
    displayAlias: string;
  },
  options?: {
    /** When accepter: create initiator and return session_init for handshake_accept. */
    asInitiator?: boolean;
    /** When requester: create responder from acceptor's session_init. */
    peerSessionInit?: HandshakeAcceptEnvelope['pqSessionInit'];
    pendingRequestId?: string;
  },
): Promise<{ conversationId: string; pqSessionInit?: HandshakeAcceptEnvelope['pqSessionInit'] }> {
  assertPeerHandshakeKeys(peer.publicKeys);
  relayFingerprintHex(peer.fingerprint);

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

  await repo.upsertConversation({
    id: conversationId,
    kind: 'dm',
    title: existing?.title ?? null,
    displayName: existing?.displayName?.trim() || peer.displayAlias,
    createdAt: existing?.createdAt ?? Date.now(),
    ephemeralTimerSec: existing?.ephemeralTimerSec ?? null,
    members: mergeConversationMembers(existing?.members ?? [], [
      peerMember,
      selfMember,
    ]),
  });

  try {
    await storeDmRoot(
      identity,
      peer.publicKeys.x25519PublicKeyHex,
      conversationId,
    );
  } catch {
    /* Send/receive derive the root live from member X25519 keys. */
  }

  let pqSessionInit: HandshakeAcceptEnvelope['pqSessionInit'] | undefined;
  try {
    const {
      establishPqRatchetAsInitiator,
      establishPqRatchetAsResponder,
      hybridPubsFromSenderKeys,
      loadPendingHybridPair,
      deletePendingHybridPair,
      bindPendingHybridToConversation,
      notePeerSessionInit,
      isUsableSessionInit,
    } = await import('../network/pqDmSession');

    const peerHybrid = hybridPubsFromSenderKeys(peer.publicKeys);
    if (options?.asInitiator && peerHybrid) {
      pqSessionInit = await establishPqRatchetAsInitiator({
        conversationId,
        remoteX25519PublicHex: peerHybrid.x25519PublicKeyHex,
        remoteMlKemPublicHex: peerHybrid.mlKemPublicKeyHex,
      });
    } else if (
      options?.peerSessionInit &&
      isUsableSessionInit(options.peerSessionInit)
    ) {
      await notePeerSessionInit(conversationId, options.peerSessionInit);
      const pendingId = options.pendingRequestId;
      if (pendingId) {
        await bindPendingHybridToConversation(pendingId, conversationId);
      }
      const localPair =
        (await loadPendingHybridPair(conversationId)) ??
        (pendingId ? await loadPendingHybridPair(pendingId) : null);
      if (localPair) {
        try {
          await establishPqRatchetAsResponder(
            options.peerSessionInit,
            localPair,
          );
          // Keep conversationId pending as backup for first inbound PQ recovery.
          if (pendingId) {
            await deletePendingHybridPair(pendingId);
          }
        } finally {
          const { wipeHybridKeyPair } = await import(
            '../crypto/pq-double-ratchet/PQCryptoPrimitives'
          );
          wipeHybridKeyPair(localPair);
        }
      } else if (__DEV__) {
        console.warn(
          '[pq] accept: pending hybrid missing — peer must re-friend if PQ DMs fail',
          conversationId,
        );
      }
    }
  } catch (e) {
    if (__DEV__) {
      console.warn('[pq] establishAcceptedDmSession ratchet init failed', e);
    }
    /* Ratchet init is best-effort at accept; messaging migrates on next DM. */
  }

  await setFriendStatus(peer.fingerprint, conversationId, 'friends');
  return { conversationId, pqSessionInit };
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

  const { conversationId, pqSessionInit } = await establishAcceptedDmSession(
    identity,
    {
      fingerprint: pending.peerFingerprint,
      publicKeys: pending.peerPublicKeys,
      displayAlias: pending.peerAlias,
    },
    { asInitiator: true },
  );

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
      ...(pqSessionInit
        ? {
            pqX25519PublicKeyHex: pqSessionInit.x25519PublicKeyHex,
            mlKemPublicKeyHex: pqSessionInit.mlKemPublicKeyHex,
          }
        : {}),
    },
    createdAt: Date.now(),
    ...(pqSessionInit ? { pqSessionInit } : {}),
  };

  await notifyHandshakeAccept(identity, accept, {
    fingerprint: pending.peerFingerprint,
    alias: pending.peerAlias,
  });

  return { conversationId };
}

async function handleInboundSealedRequest(
  identity: IdentityKeypair,
  envelope: SealedContactRequestEnvelope,
  myAlias: string,
): Promise<boolean> {
  const expectedBlind = await routingBlindIndex(myAlias);
  const legacyBlind = computeBlindIndex(myAlias, DEFAULT_ALIAS_SERVER_SALT);
  if (
    envelope.blindIndex !== expectedBlind &&
    envelope.blindIndex !== legacyBlind
  ) {
    // Stale alias / wrong mailbox — drop silently.
    return true;
  }
  const inner = await openSealedContactRequest(myAlias, envelope);
  if (!inner) {
    return true;
  }
  if (fingerprintsEqual(inner.senderFingerprint, identity.fingerprint)) {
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
  if (fingerprintsEqual(envelope.acceptorFingerprint, identity.fingerprint)) {
    return true;
  }
  await establishAcceptedDmSession(
    identity,
    {
      fingerprint: envelope.acceptorFingerprint,
      publicKeys: envelope.acceptorPublicKeys,
      displayAlias: normalizeAlias(envelope.acceptorAlias) ?? envelope.acceptorAlias,
    },
    {
      peerSessionInit: envelope.pqSessionInit,
      pendingRequestId: envelope.requestId,
    },
  );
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
