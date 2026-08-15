/**
 * Anonymous OX- alias + blind-index contact requests.
 *
 * Blind index: HMAC-SHA256(key = Server_Salt, message = alias.toLowerCase()) — plaintext alias
 * never sent to the relay. Contact requests route to the blind-index mailbox
 * (Pending_Box_ID) without revealing receiver IP or online status.
 */
import type { IdentityKeypair } from '../crypto/keygen';
import {
  computeBlindIndex,
  DEFAULT_ALIAS_SERVER_SALT,
  formatAliasDisplay,
  generateRandomAlias,
  loadOxAliasProfile,
  normalizeOxAlias,
  saveOxAliasProfile,
  subscribeOxAlias,
  type AliasStatus,
  type OxAliasProfile,
} from '../crypto/alias';
import { setFriendStatus } from '../friends/store';
import {
  deleteAlias as apiDeleteAlias,
  ensureAliasRegistered,
  getAliasServerSalt,
  refreshAliasMailboxSubscription,
  regenerateAlias as apiRegenerateAlias,
  registerAlias,
  toggleAliasStatus,
} from './api/AliasService';
import {
  deviceBoundOptions,
  getSecret,
  setSecret,
  STORE_KEYS,
} from '../storage/secureStore';

/** @deprecated Use server salt from relay — kept for re-exports. */
export const ALIAS_BLIND_PEPPER = DEFAULT_ALIAS_SERVER_SALT;

export type AliasProfile = {
  alias: string;
  status: AliasStatus;
  updatedAt: number;
};

export type EnvelopeSenderPublicKeys = {
  ed25519PublicKeyHex: string;
  x25519PublicKeyHex: string;
  /** PQ Double Ratchet hybrid X25519 (session), when advertised. */
  pqX25519PublicKeyHex?: string;
  /** PQ Double Ratchet ML-KEM-768 public key, when advertised. */
  mlKemPublicKeyHex?: string;
};

export type PendingContactRequest = {
  id: string;
  direction: 'incoming' | 'outgoing';
  peerAlias: string;
  peerFingerprint: string;
  peerPublicKeys: EnvelopeSenderPublicKeys | null;
  status: 'pending' | 'accepted' | 'ignored';
  createdAt: number;
  conversationId: string | null;
  targetAlias: string | null;
  source?: 'alias' | 'friend';
};

type ContactRequestMap = Record<string, PendingContactRequest>;

let requestsCache: ContactRequestMap | null = null;
const requestListeners = new Set<() => void>();

function toAliasProfile(ox: OxAliasProfile): AliasProfile {
  return {
    alias: ox.alias,
    status: ox.status,
    updatedAt: ox.updatedAt,
  };
}

function notifyRequests(): void {
  for (const listener of requestListeners) {
    listener();
  }
}

/** Normalize to `OX-…` form; returns null if invalid. */
export function normalizeAlias(raw: string): string | null {
  return normalizeOxAlias(raw);
}

export { formatAliasDisplay, computeBlindIndex };
export type { AliasStatus };

export async function generateAlias(): Promise<string> {
  return generateRandomAlias();
}

export async function getAliasProfile(): Promise<AliasProfile> {
  const salt = await getAliasServerSalt();
  const ox = await loadOxAliasProfile(salt);
  return toAliasProfile(ox);
}

export async function getMyAlias(): Promise<string> {
  return (await getAliasProfile()).alias;
}

export async function setCustomAlias(
  raw: string,
  identity?: IdentityKeypair,
): Promise<AliasProfile> {
  const alias = normalizeOxAlias(raw);
  if (!alias) {
    throw new Error(
      'Alias invalide. Exemple : OX-849-204 ou OX-VIP-99.',
    );
  }
  if (identity) {
    await registerAlias(identity, alias, 'ACTIVE');
    return getAliasProfile();
  }
  const salt = await getAliasServerSalt({ force: true });
  const ox = await saveOxAliasProfile({ alias, status: 'ACTIVE' }, salt);
  await refreshAliasMailboxSubscription(ox);
  return toAliasProfile(ox);
}

export async function regenerateAlias(
  identity?: IdentityKeypair,
): Promise<AliasProfile> {
  if (identity) {
    const current = await getAliasProfile();
    const ox = await apiRegenerateAlias(identity, current.alias);
    return toAliasProfile(ox);
  }
  const salt = await getAliasServerSalt();
  const current = await loadOxAliasProfile(salt);
  const alias = generateRandomAlias();
  const ox = await saveOxAliasProfile({ alias, status: 'ACTIVE' }, salt);
  await refreshAliasMailboxSubscription(ox);
  return toAliasProfile(ox);
}

export function subscribeAlias(
  listener: (profile: AliasProfile) => void,
): () => void {
  return subscribeOxAlias((ox) => {
    listener(toAliasProfile(ox));
  });
}

export { refreshAliasMailboxSubscription };

export async function currentBlindIndexes(): Promise<string[]> {
  const salt = await getAliasServerSalt();
  const ox = await loadOxAliasProfile(salt);
  if (ox.status !== 'ACTIVE') {
    return [];
  }
  const primary = computeBlindIndex(ox.alias, salt);
  const indexes = [primary];
  if (salt !== DEFAULT_ALIAS_SERVER_SALT) {
    const legacy = computeBlindIndex(ox.alias, DEFAULT_ALIAS_SERVER_SALT);
    if (legacy !== primary) {
      indexes.push(legacy);
    }
  }
  return indexes;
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

export async function warmContactService(
  identity?: IdentityKeypair,
): Promise<AliasProfile> {
  if (identity) {
    const ox = await ensureAliasRegistered(identity);
    await loadRequests();
    return toAliasProfile(ox);
  }
  const profile = await getAliasProfile();
  await loadRequests();
  try {
    await refreshAliasMailboxSubscription();
  } catch {
    /* relay offline */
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
  await setFriendStatus(params.peerFingerprint, `pending:${params.id}`, 'incoming');
  await persistRequests(map);
  return next;
}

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

export async function sendContactRequestByAlias(
  identity: IdentityKeypair,
  targetAliasRaw: string,
): Promise<PendingContactRequest> {
  const targetAlias = normalizeOxAlias(targetAliasRaw);
  if (!targetAlias) {
    throw new Error(
      'Alias invalide. Exemple : OX-849-204 ou OX-VIP-99.',
    );
  }
  const myProfile = await getAliasProfile();
  if (normalizeOxAlias(myProfile.alias) === targetAlias) {
    throw new Error('Vous ne pouvez pas vous ajouter vous-même.');
  }

  // Fresh salt before routing — avoids poisoned DEFAULT blind indexes.
  await getAliasServerSalt({ force: true });

  const {
    buildContactRequestInner,
    sendSealedContactRequest,
  } = await import('./handshakeSignaling');
  const { ensurePendingHybridForRequest } = await import('../network/pqDmSession');

  const requestId = `cr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  // PQ hybrid pubs are best-effort — never abort the friend request on PQ failure.
  let pqHybridPubs:
    | { x25519PublicKeyHex: string; mlKemPublicKeyHex: string }
    | undefined;
  try {
    pqHybridPubs = await ensurePendingHybridForRequest(requestId);
  } catch {
    pqHybridPubs = undefined;
  }

  const inner = buildContactRequestInner({
    identity,
    senderAlias: myProfile.alias,
    targetAlias,
    requestId,
    pqHybridPubs,
  });

  try {
    await sendSealedContactRequest(identity, targetAlias, inner);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/paus|fantôme|ghost/i.test(msg)) {
      throw new Error(
        'Impossible d’envoyer la demande (alias en mode fantôme / en pause).',
      );
    }
    if (
      /websocket|relais|réseau|network|fetch|timeout|délai|accusé|connect/i.test(
        msg,
      )
    ) {
      throw e instanceof Error ? e : new Error(msg);
    }
    throw new Error(msg || 'Impossible d’envoyer la demande.');
  }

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

/** Toggle alias ACTIVE/PAUSED (Ghost Mode) with relay registration. */
export async function setAliasGhostMode(
  identity: IdentityKeypair,
  isActive: boolean,
): Promise<AliasProfile> {
  const current = await getAliasProfile();
  const ox = await toggleAliasStatus(identity, current.alias, isActive);
  return toAliasProfile(ox);
}

/** Delete alias — local wipe + relay blind-index drop. */
export async function removeAlias(
  identity: IdentityKeypair,
): Promise<void> {
  const current = await getAliasProfile();
  await apiDeleteAlias(identity, current.alias);
}

/** Register alias on relay (explicit). */
export async function publishAlias(
  identity: IdentityKeypair,
  alias: string,
  status: Exclude<AliasStatus, 'DELETED'> = 'ACTIVE',
): Promise<AliasProfile> {
  await registerAlias(identity, alias, status);
  return getAliasProfile();
}

export { ensureAliasRegistered, registerAlias, toggleAliasStatus };
export {
  apiDeleteAlias as deleteAlias,
  apiRegenerateAlias as regenerateAliasWithIdentity,
};
