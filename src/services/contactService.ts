/**
 * Anonymous alias + blind-index contact requests.
 *
 * ## Salt / pepper strategy
 * Discovery requires that any client who knows an alias can compute the same
 * routing key. We therefore use a **protocol-wide pepper** (client-side
 * domain tag), NOT a per-user salt:
 *
 *   blindIndex = SHA256("MEDUSA-OX-ALIAS-BLIND-v1" ‖ 0x00 ‖ normalize(alias))
 *
 * A per-user salt would either need publishing (linking salt→identity) or make
 * alias search impossible. The pepper is not a secrecy boundary against
 * someone who already knows the alias — it domain-separates hashes and
 * frustrates naive rainbow tables of common usernames without the protocol
 * tag.
 *
 * The relay never stores alias text nor a clear alias↔pubkey map: it only
 * mailboxes by the 64-hex blind index (and separately by network fingerprint
 * for accepted DMs / calls). Regenerating the alias changes the blind index
 * so old findability stops; already-accepted conversations keep using the
 * fingerprint mailbox and are unaffected.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import type { IdentityKeypair } from '../crypto/keygen';
import { bytesToHex, utf8 } from '../crypto/bytes';
import { setFriendStatus } from '../friends/store';
import { getRelayClient } from '../network/websocket';
import {
  deviceBoundOptions,
  getSecret,
  setSecret,
  STORE_KEYS,
} from '../storage/secureStore';

/** Domain-separated pepper — not a per-user secret (see file header). */
export const ALIAS_BLIND_PEPPER = utf8('MEDUSA-OX-ALIAS-BLIND-v1');

const ALIAS_PREFIXES = [
  'Ghost',
  'Shadow',
  'Phantom',
  'Cipher',
  'Onion',
  'Raven',
  'Frost',
  'Echo',
  'Nova',
  'Drift',
  'Velvet',
  'Quartz',
  'Nimbus',
  'Cobalt',
  'Silent',
] as const;

export type AliasProfile = {
  alias: string;
  updatedAt: number;
};

export type EnvelopeSenderPublicKeys = {
  ed25519PublicKeyHex: string;
  x25519PublicKeyHex: string;
};

export type PendingContactRequest = {
  id: string;
  direction: 'incoming' | 'outgoing';
  /** Peer-claimed alias (validated pseudonym for UI). */
  peerAlias: string;
  /** Empty string for outgoing until accept. */
  peerFingerprint: string;
  peerPublicKeys: EnvelopeSenderPublicKeys | null;
  status: 'pending' | 'accepted' | 'ignored';
  createdAt: number;
  conversationId: string | null;
  /** Target alias we searched (outgoing only). */
  targetAlias: string | null;
  /**
   * `friend` = QR / DM OXFRIEND control (conversation already exists).
   * `alias` = sealed blind-index handshake (default).
   */
  source?: 'alias' | 'friend';
};

type ContactRequestMap = Record<string, PendingContactRequest>;

let aliasCache: AliasProfile | null | undefined;
let requestsCache: ContactRequestMap | null = null;
const aliasListeners = new Set<(profile: AliasProfile) => void>();
const requestListeners = new Set<() => void>();

function notifyAlias(profile: AliasProfile): void {
  for (const listener of aliasListeners) {
    listener(profile);
  }
}

function notifyRequests(): void {
  for (const listener of requestListeners) {
    listener();
  }
}

/** Normalize to `@Name` form; returns null if invalid. */
export function normalizeAlias(raw: string): string | null {
  let s = raw.trim();
  if (!s) {
    return null;
  }
  if (!s.startsWith('@')) {
    s = `@${s}`;
  }
  // @ + 3–24 letters/digits (Unicode letters allowed lightly via \p{L} not in RN — ASCII)
  if (!/^@[A-Za-z][A-Za-z0-9_]{2,23}$/.test(s)) {
    return null;
  }
  return `@${s.slice(1, 2).toUpperCase()}${s.slice(2)}`;
}

export function formatAliasDisplay(alias: string): string {
  return normalizeAlias(alias) ?? alias.trim();
}

/** Unidirectional blind index used as relay mailbox key (64 hex). */
export function computeBlindIndex(alias: string): string {
  const normalized = normalizeAlias(alias);
  if (!normalized) {
    throw new Error('Alias invalide.');
  }
  // SHA256(pepper ‖ 0x00 ‖ alias) — pepper is protocol-wide, not per-user.
  const payload = new Uint8Array(ALIAS_BLIND_PEPPER.length + 1 + utf8(normalized).length);
  payload.set(ALIAS_BLIND_PEPPER, 0);
  payload[ALIAS_BLIND_PEPPER.length] = 0;
  payload.set(utf8(normalized), ALIAS_BLIND_PEPPER.length + 1);
  return bytesToHex(sha256(payload));
}

export async function generateAlias(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(4);
  const prefix =
    ALIAS_PREFIXES[bytes[0]! % ALIAS_PREFIXES.length] ?? 'Ghost';
  const n =
    ((bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) % 10000;
  return `@${prefix}${String(n).padStart(4, '0')}`;
}

async function persistAlias(profile: AliasProfile): Promise<void> {
  aliasCache = profile;
  await setSecret(
    STORE_KEYS.ALIAS_PROFILE,
    JSON.stringify(profile),
    deviceBoundOptions(),
  );
  notifyAlias(profile);
}

export async function getAliasProfile(): Promise<AliasProfile> {
  if (aliasCache) {
    return aliasCache;
  }
  try {
    const raw = await getSecret(STORE_KEYS.ALIAS_PROFILE, deviceBoundOptions());
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AliasProfile>;
      if (typeof parsed.alias === 'string' && typeof parsed.updatedAt === 'number') {
        const normalized = normalizeAlias(parsed.alias);
        if (normalized) {
          aliasCache = { alias: normalized, updatedAt: parsed.updatedAt };
          return aliasCache;
        }
      }
    }
  } catch {
    /* mint below */
  }
  const alias = await generateAlias();
  const profile: AliasProfile = { alias, updatedAt: Date.now() };
  await persistAlias(profile);
  return profile;
}

export async function getMyAlias(): Promise<string> {
  return (await getAliasProfile()).alias;
}

export async function setCustomAlias(raw: string): Promise<AliasProfile> {
  const alias = normalizeAlias(raw);
  if (!alias) {
    throw new Error(
      'Alias invalide. Exemple : @Ghost4829 (3–24 caractères alphanumériques).',
    );
  }
  const profile: AliasProfile = { alias, updatedAt: Date.now() };
  await persistAlias(profile);
  await refreshAliasMailboxSubscription();
  return profile;
}

/**
 * Mint a new alias — old blind index stops receiving requests.
 * Accepted DMs (fingerprint mailboxes) are untouched.
 */
export async function regenerateAlias(): Promise<AliasProfile> {
  const alias = await generateAlias();
  const profile: AliasProfile = { alias, updatedAt: Date.now() };
  await persistAlias(profile);
  await refreshAliasMailboxSubscription();
  return profile;
}

export function subscribeAlias(
  listener: (profile: AliasProfile) => void,
): () => void {
  aliasListeners.add(listener);
  void getAliasProfile().then(listener);
  return () => {
    aliasListeners.delete(listener);
  };
}

/** Push current blind index into the relay WS subscription (dual mailbox). */
export async function refreshAliasMailboxSubscription(): Promise<void> {
  const profile = await getAliasProfile();
  const blindIndex = computeBlindIndex(profile.alias);
  getRelayClient().setBlindIndexes([blindIndex]);
}

export async function currentBlindIndexes(): Promise<string[]> {
  const profile = await getAliasProfile();
  return [computeBlindIndex(profile.alias)];
}

function parseRequestMap(raw: string | null): ContactRequestMap {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as ContactRequestMap;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    const out: ContactRequestMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (
        v &&
        typeof v.id === 'string' &&
        (v.direction === 'incoming' || v.direction === 'outgoing') &&
        typeof v.peerAlias === 'string' &&
        typeof v.peerFingerprint === 'string' &&
        typeof v.status === 'string' &&
        typeof v.createdAt === 'number'
      ) {
        out[k] = {
          id: v.id,
          direction: v.direction,
          peerAlias: v.peerAlias,
          peerFingerprint: v.peerFingerprint,
          peerPublicKeys: v.peerPublicKeys ?? null,
          status: v.status as PendingContactRequest['status'],
          createdAt: v.createdAt,
          conversationId: v.conversationId ?? null,
          targetAlias: v.targetAlias ?? null,
          source: v.source === 'friend' ? 'friend' : 'alias',
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function loadRequests(): Promise<ContactRequestMap> {
  if (requestsCache) {
    return requestsCache;
  }
  try {
    const raw = await getSecret(STORE_KEYS.CONTACT_REQUESTS, deviceBoundOptions());
    requestsCache = parseRequestMap(raw);
  } catch {
    requestsCache = {};
  }
  return requestsCache;
}

async function persistRequests(map: ContactRequestMap): Promise<void> {
  requestsCache = map;
  try {
    await setSecret(
      STORE_KEYS.CONTACT_REQUESTS,
      JSON.stringify(map),
      deviceBoundOptions(),
    );
  } catch {
    /* keep memory */
  }
  notifyRequests();
}

export async function listPendingIncomingRequests(): Promise<
  PendingContactRequest[]
> {
  const map = await loadRequests();
  return Object.values(map)
    .filter((r) => r.direction === 'incoming' && r.status === 'pending')
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function listPendingOutgoingRequests(): Promise<
  PendingContactRequest[]
> {
  const map = await loadRequests();
  return Object.values(map)
    .filter((r) => r.direction === 'outgoing' && r.status === 'pending')
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function subscribeContactRequests(listener: () => void): () => void {
  requestListeners.add(listener);
  void loadRequests().then(() => listener());
  return () => {
    requestListeners.delete(listener);
  };
}

export async function warmContactService(): Promise<AliasProfile> {
  const profile = await getAliasProfile();
  await loadRequests();
  // Dual-subscribe fingerprint + blind mailbox (required to receive alias requests).
  try {
    await refreshAliasMailboxSubscription();
  } catch {
    /* relay may be offline — connect path retries */
  }
  return profile;
}

export async function recordIncomingContactRequest(params: {
  id: string;
  peerAlias: string;
  peerFingerprint: string;
  peerPublicKeys: EnvelopeSenderPublicKeys;
  createdAt?: number;
}): Promise<PendingContactRequest> {
  const map = await loadRequests();
  const existing = map[params.id];
  if (existing?.status === 'accepted' || existing?.status === 'ignored') {
    return existing;
  }
  const next: PendingContactRequest = {
    id: params.id,
    direction: 'incoming',
    peerAlias: params.peerAlias,
    peerFingerprint: params.peerFingerprint,
    peerPublicKeys: params.peerPublicKeys,
    status: 'pending',
    createdAt: params.createdAt ?? Date.now(),
    conversationId: null,
    targetAlias: null,
    source: 'alias',
  };
  map[params.id] = next;
  // Provisional incoming friend row — Contacts stay gated until accept.
  await setFriendStatus(params.peerFingerprint, `pending:${params.id}`, 'incoming');
  await persistRequests(map);
  return next;
}

/**
 * Mirror a QR / DM OXFRIEND request into "Demandes reçues".
 * Conversation already exists; accept uses sendFriendRequest accept path.
 */
export async function recordIncomingFriendDmRequest(params: {
  peerFingerprint: string;
  conversationId: string;
  peerPublicKeys: EnvelopeSenderPublicKeys;
  peerAlias: string;
  createdAt?: number;
}): Promise<PendingContactRequest> {
  const id = `friend:${params.peerFingerprint.trim().toLowerCase().replace(/^ox:/, '')}`;
  const map = await loadRequests();
  const existing = map[id];
  if (existing?.status === 'accepted' || existing?.status === 'ignored') {
    return existing;
  }
  const next: PendingContactRequest = {
    id,
    direction: 'incoming',
    peerAlias: params.peerAlias,
    peerFingerprint: params.peerFingerprint,
    peerPublicKeys: params.peerPublicKeys,
    status: 'pending',
    createdAt: existing?.createdAt ?? params.createdAt ?? Date.now(),
    conversationId: params.conversationId,
    targetAlias: null,
    source: 'friend',
  };
  map[id] = next;
  await persistRequests(map);
  return next;
}

export async function resolveOutgoingOnAccept(
  requestId: string,
  peer: {
    peerFingerprint: string;
    peerAlias: string;
    conversationId: string;
  },
): Promise<void> {
  const map = await loadRequests();
  const existing = map[requestId];
  if (existing) {
    map[requestId] = {
      ...existing,
      status: 'accepted',
      peerFingerprint: peer.peerFingerprint,
      peerAlias: peer.peerAlias,
      conversationId: peer.conversationId,
    };
    await persistRequests(map);
  }
}

/**
 * Search by alias → sealed contact request to blind-index mailbox.
 * Sender gets no refusal signal if the peer ignores.
 * (Dynamic import avoids a cycle with handshakeSignaling.)
 */
export async function sendContactRequestByAlias(
  identity: IdentityKeypair,
  targetAliasRaw: string,
): Promise<PendingContactRequest> {
  const targetAlias = normalizeAlias(targetAliasRaw);
  if (!targetAlias) {
    throw new Error('Alias introuvable ou invalide.');
  }
  const myProfile = await getAliasProfile();
  if (normalizeAlias(myProfile.alias) === targetAlias) {
    throw new Error('Vous ne pouvez pas vous ajouter vous-même.');
  }

  const {
    buildContactRequestInner,
    sendSealedContactRequest,
  } = await import('./handshakeSignaling');

  const inner = buildContactRequestInner({
    identity,
    senderAlias: myProfile.alias,
    targetAlias,
  });

  await sendSealedContactRequest(identity, targetAlias, inner);

  const map = await loadRequests();
  const record: PendingContactRequest = {
    id: inner.requestId,
    direction: 'outgoing',
    peerAlias: targetAlias,
    peerFingerprint: '',
    peerPublicKeys: null,
    status: 'pending',
    createdAt: inner.createdAt,
    conversationId: null,
    targetAlias,
  };
  map[inner.requestId] = record;
  await persistRequests(map);
  return record;
}

export async function acceptPendingContactRequest(
  identity: IdentityKeypair,
  requestId: string,
): Promise<{ conversationId: string }> {
  const map = await loadRequests();
  const pending = map[requestId];
  if (!pending || pending.direction !== 'incoming' || pending.status !== 'pending') {
    throw new Error('Demande introuvable.');
  }

  // QR / DM friend request — conversation already provisioned.
  if (
    pending.source === 'friend' ||
    (pending.conversationId != null && pending.id.startsWith('friend:'))
  ) {
    if (!pending.conversationId) {
      throw new Error('Discussion introuvable pour cette demande.');
    }
    const { acceptFriendRequest } = await import('../friends/service');
    await acceptFriendRequest(identity, pending.conversationId);
    map[requestId] = {
      ...pending,
      status: 'accepted',
      conversationId: pending.conversationId,
    };
    await persistRequests(map);
    return { conversationId: pending.conversationId };
  }

  const myAlias = (await getAliasProfile()).alias;
  const { acceptContactHandshake } = await import('./handshakeSignaling');
  const { conversationId } = await acceptContactHandshake(
    identity,
    pending,
    myAlias,
  );
  map[requestId] = {
    ...pending,
    status: 'accepted',
    conversationId,
  };
  await persistRequests(map);
  return { conversationId };
}

/**
 * Ignore / refuse — local purge only.
 * NEVER sends a network confirmation (sender sees no failure).
 */
export async function ignorePendingContactRequest(
  requestId: string,
): Promise<void> {
  const map = await loadRequests();
  const pending = map[requestId];
  if (!pending) {
    return;
  }
  if (pending.peerFingerprint) {
    await setFriendStatus(
      pending.peerFingerprint,
      pending.conversationId ?? `pending:${pending.id}`,
      'refused',
    );
  }
  map[requestId] = { ...pending, status: 'ignored' };
  await persistRequests(map);
}
