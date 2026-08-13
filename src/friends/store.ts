/**
 * Friendship status keyed by peer fingerprint.
 * Persisted via SecureStore (localStorage on web).
 */
import { fingerprintsEqual } from '../crypto/fingerprint';
import { getVaultProfile } from '../services/database/dbManager';
import { getSecret, setSecret } from '../storage/secureStore';

import type { FriendRecord, FriendRelationStatus } from './types';

const STORE_KEY = 'ox.friends.v1';

type FriendsMap = Record<string, FriendRecord>;

let cache: FriendsMap | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function keyOf(fingerprint: string): string {
  return fingerprint.trim().toLowerCase().replace(/^ox:/, '');
}

function parseMap(raw: string | null): FriendsMap {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as FriendsMap;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    const out: FriendsMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (
        v &&
        typeof v.peerFingerprint === 'string' &&
        typeof v.conversationId === 'string' &&
        typeof v.status === 'string' &&
        typeof v.updatedAt === 'number'
      ) {
        out[keyOf(k)] = {
          peerFingerprint: v.peerFingerprint,
          conversationId: v.conversationId,
          status: v.status as FriendRelationStatus,
          updatedAt: v.updatedAt,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function loadMap(): Promise<FriendsMap> {
  // Decoy profile must not surface real friend graph from SecureStore.
  if (getVaultProfile() === 'decoy') {
    return {};
  }
  if (cache) {
    return cache;
  }
  try {
    const raw = await getSecret(STORE_KEY);
    cache = parseMap(raw);
  } catch {
    cache = {};
  }
  return cache;
}

async function persist(map: FriendsMap): Promise<void> {
  if (getVaultProfile() === 'decoy') {
    notify();
    return;
  }
  cache = map;
  try {
    await setSecret(STORE_KEY, JSON.stringify(map));
  } catch {
    // Keep in-memory state if vault write fails (e.g. transient).
  }
  notify();
}

export async function loadFriends(): Promise<FriendRecord[]> {
  const map = await loadMap();
  return Object.values(map);
}

export function getCachedFriendStatus(
  peerFingerprint: string,
): FriendRelationStatus {
  if (getVaultProfile() === 'decoy' || !cache) {
    return 'none';
  }
  return cache[keyOf(peerFingerprint)]?.status ?? 'none';
}

export async function getFriendStatus(
  peerFingerprint: string,
): Promise<FriendRelationStatus> {
  const map = await loadMap();
  return map[keyOf(peerFingerprint)]?.status ?? 'none';
}

export async function getFriendRecord(
  peerFingerprint: string,
): Promise<FriendRecord | null> {
  const map = await loadMap();
  return map[keyOf(peerFingerprint)] ?? null;
}

export async function upsertFriendRecord(
  record: Omit<FriendRecord, 'updatedAt'> & { updatedAt?: number },
): Promise<FriendRecord> {
  const map = await loadMap();
  const next: FriendRecord = {
    peerFingerprint: record.peerFingerprint,
    conversationId: record.conversationId,
    status: record.status,
    updatedAt: record.updatedAt ?? Date.now(),
  };
  map[keyOf(record.peerFingerprint)] = next;
  await persist(map);
  return next;
}

export async function setFriendStatus(
  peerFingerprint: string,
  conversationId: string,
  status: FriendRelationStatus,
): Promise<FriendRecord> {
  return upsertFriendRecord({
    peerFingerprint,
    conversationId,
    status,
  });
}

export function isAcceptedFriend(peerFingerprint: string): boolean {
  return getCachedFriendStatus(peerFingerprint) === 'friends';
}

export function listAcceptedFriendFingerprints(): string[] {
  if (getVaultProfile() === 'decoy' || !cache) {
    return [];
  }
  return Object.values(cache)
    .filter((r) => r.status === 'friends')
    .map((r) => r.peerFingerprint);
}

export function subscribeFriends(listener: () => void): () => void {
  listeners.add(listener);
  void loadMap().then(() => listener());
  return () => {
    listeners.delete(listener);
  };
}

/** Warm cache at app start / hub mount. */
export async function warmFriends(): Promise<void> {
  await loadMap();
  notify();
}

export function friendMatchesPeer(
  record: FriendRecord,
  peerFingerprint: string,
): boolean {
  return fingerprintsEqual(record.peerFingerprint, peerFingerprint);
}
