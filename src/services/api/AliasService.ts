/**
 * Blind-index alias registration on the relay — plaintext alias never sent.
 */
import { bytesToHex, utf8 } from '../../crypto/bytes';
import type { IdentityKeypair } from '../../crypto/keygen';
import { publicKeysHex } from '../../crypto/keygen';
import {
  computeBlindIndex,
  DEFAULT_ALIAS_SERVER_SALT,
  generateRandomAlias,
  loadOxAliasProfile,
  normalizeOxAlias,
  saveOxAliasProfile,
  signAliasOwnership,
  signAliasRegeneration,
  wipeOxAliasProfile,
  type AliasStatus,
  type OxAliasProfile,
} from '../../crypto/alias';
import { getRelayHttpUrl } from '../../network/config';
import { getRelayClient } from '../../network/websocket';

let cachedServerSalt: string | null = null;
/** Only true when cachedServerSalt came from a successful GET /alias/salt. */
let saltConfirmedFromRelay = false;
let saltFetchPromise: Promise<string> | null = null;
let lastSaltFailureAt = 0;
const SALT_NEGATIVE_CACHE_MS = 2_000;

export type AliasRegistrationResult = {
  blindIndex: string;
  pendingBoxId: string;
  status: Exclude<AliasStatus, 'DELETED'>;
};

/**
 * Fetch relay alias HMAC salt.
 * Never permanently cache the offline DEFAULT — that poisoned cache caused
 * sender/receiver blind-index mismatches (request ACK'd but never delivered).
 */
async function fetchServerSalt(force = false): Promise<string> {
  if (!force && saltConfirmedFromRelay && cachedServerSalt) {
    return cachedServerSalt;
  }
  if (
    !force &&
    !saltConfirmedFromRelay &&
    Date.now() - lastSaltFailureAt < SALT_NEGATIVE_CACHE_MS
  ) {
    return cachedServerSalt ?? DEFAULT_ALIAS_SERVER_SALT;
  }
  if (saltFetchPromise) {
    return saltFetchPromise;
  }
  saltFetchPromise = (async () => {
    const base = getRelayHttpUrl().replace(/\/$/, '');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4_000);
    try {
      const res = await fetch(`${base}/alias/salt`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: ac.signal,
      });
      if (res.ok) {
        const body = (await res.json()) as { salt?: string };
        if (typeof body.salt === 'string' && body.salt.length > 0) {
          cachedServerSalt = body.salt;
          saltConfirmedFromRelay = true;
          return body.salt;
        }
      }
    } catch {
      /* offline / timeout — ephemeral default, retry later */
    } finally {
      clearTimeout(timer);
    }
    lastSaltFailureAt = Date.now();
    // Soft cache only — next call after TTL retries the relay.
    if (!saltConfirmedFromRelay) {
      cachedServerSalt = DEFAULT_ALIAS_SERVER_SALT;
    }
    return cachedServerSalt ?? DEFAULT_ALIAS_SERVER_SALT;
  })();
  try {
    return await saltFetchPromise;
  } finally {
    saltFetchPromise = null;
  }
}

export async function getAliasServerSalt(options?: {
  force?: boolean;
}): Promise<string> {
  return fetchServerSalt(options?.force === true);
}

/** Drop confirmed salt so the next lookup hits GET /alias/salt again. */
export function invalidateAliasServerSaltCache(): void {
  cachedServerSalt = null;
  saltConfirmedFromRelay = false;
  lastSaltFailureAt = 0;
  saltFetchPromise = null;
}

export function isAliasServerSaltConfirmed(): boolean {
  return saltConfirmedFromRelay;
}

async function relayPost<T>(
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const base = getRelayHttpUrl().replace(/\/$/, '');
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok || json.ok === false) {
    const msg =
      typeof json.error === 'string'
        ? json.error
        : `Relais alias (${res.status}).`;
    throw new Error(msg);
  }
  return json;
}

/** Push blind-index mailbox subscription when alias is ACTIVE. */
export async function refreshAliasMailboxSubscription(
  profile?: OxAliasProfile,
): Promise<void> {
  const salt = await fetchServerSalt();
  const current = profile ?? (await loadOxAliasProfile(salt));
  if (current.status !== 'ACTIVE') {
    getRelayClient().setBlindIndexes([]);
    return;
  }
  // Always recompute with the live server salt — never trust a stale cached index.
  // Also subscribe the DEFAULT-salt index when salts differ so a peer that
  // briefly used the offline fallback can still reach us.
  const primary = computeBlindIndex(current.alias, salt);
  const indexes = [primary];
  if (salt !== DEFAULT_ALIAS_SERVER_SALT) {
    const legacy = computeBlindIndex(current.alias, DEFAULT_ALIAS_SERVER_SALT);
    if (legacy !== primary) {
      indexes.push(legacy);
    }
  }
  getRelayClient().setBlindIndexes(indexes);
}

/**
 * Register blind index + ownership proof on relay.
 * Never transmits plaintext alias.
 */
export async function registerAlias(
  identity: IdentityKeypair,
  alias: string,
  status: Exclude<AliasStatus, 'DELETED'> = 'ACTIVE',
): Promise<AliasRegistrationResult> {
  const normalized = normalizeOxAlias(alias);
  if (!normalized) {
    throw new Error('Alias OX- invalide.');
  }
  const salt = await fetchServerSalt();
  const blindIndex = computeBlindIndex(normalized, salt);
  const keys = publicKeysHex(identity);
  const signatureHex = signAliasOwnership(
    normalized,
    identity.ed25519SecretKey,
    salt,
    status,
  );

  const result = await relayPost<{
    blindIndex: string;
    pendingBoxId: string;
    status: Exclude<AliasStatus, 'DELETED'>;
  }>('/alias/register', {
    blindIndex,
    ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
    signatureHex,
    status,
  });

  await saveOxAliasProfile({ alias: normalized, status }, salt);
  await refreshAliasMailboxSubscription();
  return result;
}

/** Toggle ACTIVE ↔ PAUSED (Ghost Mode) on relay + locally. */
export async function toggleAliasStatus(
  identity: IdentityKeypair,
  alias: string,
  isActive: boolean,
): Promise<OxAliasProfile> {
  const normalized = normalizeOxAlias(alias);
  if (!normalized) {
    throw new Error('Alias OX- invalide.');
  }
  const salt = await fetchServerSalt();
  const status: Exclude<AliasStatus, 'DELETED'> = isActive ? 'ACTIVE' : 'PAUSED';
  const blindIndex = computeBlindIndex(normalized, salt);
  const keys = publicKeysHex(identity);
  const signatureHex = signAliasOwnership(
    normalized,
    identity.ed25519SecretKey,
    salt,
    status,
  );

  await relayPost('/alias/toggle', {
    blindIndex,
    ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
    signatureHex,
    status,
  });

  const profile = await saveOxAliasProfile({ alias: normalized, status }, salt);
  await refreshAliasMailboxSubscription(profile);
  return profile;
}

/**
 * Mint new alias — drops old blind index on relay, registers new one.
 * Old alias stops receiving contact requests immediately.
 */
export async function regenerateAlias(
  identity: IdentityKeypair,
  oldAlias: string,
): Promise<OxAliasProfile> {
  const oldNormalized = normalizeOxAlias(oldAlias);
  if (!oldNormalized) {
    throw new Error('Ancien alias OX- invalide.');
  }
  const salt = await fetchServerSalt();
  const oldBlindIndex = computeBlindIndex(oldNormalized, salt);
  const newAlias = generateRandomAlias();
  const newBlindIndex = computeBlindIndex(newAlias, salt);
  const keys = publicKeysHex(identity);
  const signatureHex = signAliasRegeneration(
    oldNormalized,
    newAlias,
    identity.ed25519SecretKey,
    salt,
  );

  await relayPost('/alias/regenerate', {
    oldBlindIndex,
    newBlindIndex,
    ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
    signatureHex,
    status: 'ACTIVE',
  });

  const profile = await saveOxAliasProfile(
    { alias: newAlias, status: 'ACTIVE' },
    salt,
  );
  await refreshAliasMailboxSubscription(profile);
  return profile;
}

/**
 * Delete alias — wipes local binding + relay drops blind index.
 * Contact requests via old alias stop routing here.
 */
export async function deleteAlias(
  identity: IdentityKeypair,
  alias: string,
): Promise<void> {
  const normalized = normalizeOxAlias(alias);
  if (!normalized) {
    throw new Error('Alias OX- invalide.');
  }
  const salt = await fetchServerSalt();
  const blindIndex = computeBlindIndex(normalized, salt);
  const keys = publicKeysHex(identity);
  const signatureHex = signAliasOwnership(
    normalized,
    identity.ed25519SecretKey,
    salt,
    'PAUSED',
  );

  await relayPost('/alias/delete', {
    blindIndex,
    ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
    signatureHex,
  });

  await wipeOxAliasProfile();
  getRelayClient().setBlindIndexes([]);
}

/** Ensure alias is registered and mailbox subscribed (warm path). */
export async function ensureAliasRegistered(
  identity: IdentityKeypair,
): Promise<OxAliasProfile> {
  const salt = await fetchServerSalt();
  const profile = await loadOxAliasProfile(salt);
  if (profile.status === 'DELETED') {
    const alias = generateRandomAlias();
    await registerAlias(identity, alias, 'ACTIVE');
    return loadOxAliasProfile(salt);
  }
  try {
    if (profile.status === 'ACTIVE' || profile.status === 'PAUSED') {
      await registerAlias(identity, profile.alias, profile.status);
    }
  } catch {
    /* relay offline — local alias still usable */
    await refreshAliasMailboxSubscription(profile);
  }
  return profile;
}

/** Alias QR payload — encodes blind index only (no plaintext on wire if shared digitally). */
export function buildAliasQrValue(alias: string, salt?: string): string {
  const normalized = normalizeOxAlias(alias);
  if (!normalized) {
    throw new Error('Alias OX- invalide.');
  }
  const blindIndex = computeBlindIndex(
    normalized,
    salt ?? cachedServerSalt ?? DEFAULT_ALIAS_SERVER_SALT,
  );
  return `oxalias:${normalized}:${blindIndex.slice(0, 16)}`;
}

export function aliasOwnershipDigest(alias: string, salt: string): string {
  const blindIndex = computeBlindIndex(alias, salt);
  return bytesToHex(utf8(`ox-alias-bind:${blindIndex}`));
}
