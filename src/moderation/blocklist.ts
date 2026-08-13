/**
 * Module D — blocage local 100 %.
 * Les K_pub bloquées sont ignorées côté client (1-on-1 et groupes).
 * Aucune identité réelle n’est envoyée au serveur pour un blocage.
 */
import {
  deleteSecret,
  getSecret,
  setSecret,
  STORE_KEYS,
} from '../storage/secureStore';

const BLOCKLIST_KEY = 'ox.moderation.blocklist.v1';

export type BlockedPeer = {
  fingerprint: string;
  blockedAt: number;
  note?: string;
};

let memoryCache: BlockedPeer[] | null = null;
const listeners = new Set<() => void>();

function normalizeFp(fp: string): string {
  return fp.trim().toLowerCase().replace(/^ox:/, '');
}

function notify(): void {
  for (const l of listeners) {
    l();
  }
}

export function subscribeBlocklist(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function readAll(): Promise<BlockedPeer[]> {
  if (memoryCache) {
    return memoryCache;
  }
  try {
    const raw = await getSecret(BLOCKLIST_KEY);
    if (!raw) {
      memoryCache = [];
      return memoryCache;
    }
    const parsed = JSON.parse(raw) as BlockedPeer[];
    memoryCache = Array.isArray(parsed) ? parsed : [];
    return memoryCache;
  } catch {
    memoryCache = [];
    return memoryCache;
  }
}

async function writeAll(list: BlockedPeer[]): Promise<void> {
  memoryCache = list;
  await setSecret(BLOCKLIST_KEY, JSON.stringify(list));
  notify();
}

export async function listBlockedPeers(): Promise<BlockedPeer[]> {
  const list = await readAll();
  return [...list].sort((a, b) => b.blockedAt - a.blockedAt);
}

export async function isBlocked(fingerprint: string): Promise<boolean> {
  const fp = normalizeFp(fingerprint);
  const list = await readAll();
  return list.some((p) => normalizeFp(p.fingerprint) === fp);
}

/** Sync check against last loaded cache (best-effort for hot path). */
export function isBlockedCached(fingerprint: string): boolean {
  if (!memoryCache) {
    return false;
  }
  const fp = normalizeFp(fingerprint);
  return memoryCache.some((p) => normalizeFp(p.fingerprint) === fp);
}

export async function blockPeer(
  fingerprint: string,
  note?: string,
): Promise<BlockedPeer> {
  const fp = normalizeFp(fingerprint);
  if (!/^[0-9a-f]{64}$/.test(fp)) {
    throw new Error('Empreinte publique invalide.');
  }
  const list = await readAll();
  const existing = list.find((p) => normalizeFp(p.fingerprint) === fp);
  if (existing) {
    return existing;
  }
  const entry: BlockedPeer = {
    fingerprint: fp,
    blockedAt: Date.now(),
    note,
  };
  await writeAll([entry, ...list]);
  return entry;
}

export async function unblockPeer(fingerprint: string): Promise<void> {
  const fp = normalizeFp(fingerprint);
  const list = await readAll();
  await writeAll(list.filter((p) => normalizeFp(p.fingerprint) !== fp));
}

export async function clearBlocklist(): Promise<void> {
  memoryCache = [];
  await deleteSecret(BLOCKLIST_KEY);
  notify();
}

/** Prefetch into memory for ingest hot-path. */
export async function warmBlocklist(): Promise<void> {
  await readAll();
}

// Keep STORE_KEYS imported for future schema alignment.
void STORE_KEYS;
