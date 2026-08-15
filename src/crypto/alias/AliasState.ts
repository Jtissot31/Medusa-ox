/**
 * Local OX- alias profile — SecureStore backed, status-aware.
 */
import {
  deviceBoundOptions,
  deleteSecretQuiet,
  getSecret,
  setSecret,
  STORE_KEYS,
} from '../../storage/secureStore';

import {
  computeBlindIndex,
  DEFAULT_ALIAS_SERVER_SALT,
  generateRandomAlias,
  normalizeOxAlias,
  type AliasStatus,
} from './AliasManager';

export type { AliasStatus };

export type OxAliasProfile = {
  alias: string;
  status: AliasStatus;
  blindIndex: string;
  updatedAt: number;
};

let profileCache: OxAliasProfile | null | undefined;
const listeners = new Set<(profile: OxAliasProfile) => void>();

function notify(profile: OxAliasProfile): void {
  for (const listener of listeners) {
    listener(profile);
  }
}

function isLegacyAtAlias(alias: string): boolean {
  return alias.startsWith('@');
}

async function persist(profile: OxAliasProfile): Promise<void> {
  profileCache = profile;
  await setSecret(
    STORE_KEYS.OX_ALIAS_PROFILE,
    JSON.stringify(profile),
    deviceBoundOptions(),
  );
  notify(profile);
}

function buildProfile(
  alias: string,
  status: AliasStatus,
  salt: string = DEFAULT_ALIAS_SERVER_SALT,
): OxAliasProfile {
  return {
    alias,
    status,
    blindIndex: computeBlindIndex(alias, salt),
    updatedAt: Date.now(),
  };
}

/** Load or mint the local OX- alias profile. Migrates legacy @-aliases automatically. */
export async function loadOxAliasProfile(
  salt: string = DEFAULT_ALIAS_SERVER_SALT,
): Promise<OxAliasProfile> {
  if (profileCache && profileCache.status !== 'DELETED') {
    try {
      const bi = computeBlindIndex(profileCache.alias, salt);
      if (profileCache.blindIndex !== bi) {
        profileCache = { ...profileCache, blindIndex: bi };
      }
    } catch {
      /* keep cached alias even if salt/index recompute fails */
    }
    return profileCache;
  }

  try {
    const raw = await getSecret(STORE_KEYS.OX_ALIAS_PROFILE, deviceBoundOptions());
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<OxAliasProfile>;
      if (
        typeof parsed.alias === 'string' &&
        typeof parsed.status === 'string' &&
        typeof parsed.updatedAt === 'number'
      ) {
        const normalized = normalizeOxAlias(parsed.alias);
        if (normalized && parsed.status !== 'DELETED') {
          const profile = buildProfile(
            normalized,
            parsed.status as AliasStatus,
            salt,
          );
          profileCache = profile;
          return profile;
        }
      }
    }
  } catch {
    /* mint below */
  }

  // Migrate legacy @-alias profile if present.
  try {
    const legacyRaw = await getSecret(STORE_KEYS.ALIAS_PROFILE, deviceBoundOptions());
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as { alias?: string; updatedAt?: number };
      if (typeof legacy.alias === 'string' && isLegacyAtAlias(legacy.alias)) {
        const alias = generateRandomAlias();
        const profile = buildProfile(alias, 'ACTIVE', salt);
        await persist(profile);
        await deleteSecretQuiet(STORE_KEYS.ALIAS_PROFILE, deviceBoundOptions());
        return profile;
      }
    }
  } catch {
    /* fresh mint */
  }

  const alias = generateRandomAlias();
  const profile = buildProfile(alias, 'ACTIVE', salt);
  await persist(profile);
  return profile;
}

export async function saveOxAliasProfile(
  patch: Partial<Pick<OxAliasProfile, 'alias' | 'status'>>,
  salt: string = DEFAULT_ALIAS_SERVER_SALT,
): Promise<OxAliasProfile> {
  const current = await loadOxAliasProfile(salt);
  const alias = patch.alias
    ? normalizeOxAlias(patch.alias)
    : current.alias;
  if (!alias) {
    throw new Error('Alias OX- invalide.');
  }
  const status = patch.status ?? current.status;
  const profile = buildProfile(alias, status, salt);
  await persist(profile);
  return profile;
}

export async function wipeOxAliasProfile(): Promise<void> {
  profileCache = null;
  await deleteSecretQuiet(STORE_KEYS.OX_ALIAS_PROFILE, deviceBoundOptions());
  await deleteSecretQuiet(STORE_KEYS.ALIAS_PROFILE, deviceBoundOptions());
}

export function subscribeOxAlias(
  listener: (profile: OxAliasProfile) => void,
): () => void {
  listeners.add(listener);
  if (profileCache && profileCache.status !== 'DELETED') {
    listener(profileCache);
  } else {
    void loadOxAliasProfile().then(listener);
  }
  return () => {
    listeners.delete(listener);
  };
}

export function peekOxAliasCache(): OxAliasProfile | null {
  return profileCache ?? null;
}
