/**
 * Web dev fallback — localStorage + sessionStorage + in-memory.
 * NOT hardware-backed. Native builds use secureStore.ts (Keychain / Keystore).
 *
 * Prefer localStorage (survives full reload). If unavailable (private mode),
 * fall back to sessionStorage (survives soft reload in the same tab) then RAM.
 */
export const STORE_KEYS = {
  DB_WRAP_KEY: 'ox.db.wrap.v1',
  MASTER_IDENTITY_SK: 'ox.identity.sk.v2',
  MASTER_IDENTITY_SK_LEGACY: 'ox.identity.sk.v1',
  NETWORK_IDENTITY_FP: 'ox.identity.fp.v1',
  DM_ROOT_PREFIX: 'ox.dm.root.v1',
  SENDER_DIST_PREFIX: 'ox.sk.dist.v1',
  IDENTITY_OT_ACTIVE: 'ox.identity.ot.active.v1',
  IDENTITY_QR_PREFS: 'ox.identity.qr.prefs.v1',
  ALIAS_PROFILE: 'ox.alias.profile.v1',
  /** Must match native secureStore — missing this minted a new OX- alias every load. */
  OX_ALIAS_PROFILE: 'ox.alias.ox.v2',
  CONTACT_REQUESTS: 'ox.contacts.pending.v1',
  SESSION_KEY_ROTATION: 'ox.crypto.session.rotation.v1',
} as const;

export class SecureStoreError extends Error {
  readonly code: 'web' | 'rejected' | 'unavailable' | 'unknown';

  constructor(message: string, code: SecureStoreError['code'] = 'unknown') {
    super(message);
    this.name = 'SecureStoreError';
    this.code = code;
  }
}

export function isSecureStoreSupported(): boolean {
  return false;
}

export function assertNativeSecureStorage(): void {
  // Web uses degraded storage — never throw here.
}

export function deviceBoundOptions(): Record<string, never> {
  return {};
}

export function biometricGatedOptions(_prompt: string): Record<string, never> {
  return {};
}

const STORAGE_PREFIX = 'ox.vault.';

const memoryFallback = new Map<string, string>();

function storageKey(key: string): string {
  return `${STORAGE_PREFIX}${key}`;
}

function readFromWebStorage(key: string): string | null {
  const sk = storageKey(key);
  try {
    if (typeof localStorage !== 'undefined') {
      const v = localStorage.getItem(sk);
      if (v != null) {
        return v;
      }
    }
  } catch {
    // Private mode / SSR — try sessionStorage.
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      const v = sessionStorage.getItem(sk);
      if (v != null) {
        return v;
      }
    }
  } catch {
    // ignore
  }
  return memoryFallback.get(key) ?? null;
}

function writeToWebStorage(key: string, value: string): void {
  const sk = storageKey(key);
  let persisted = false;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(sk, value);
      persisted = true;
    }
  } catch {
    // Quota / private mode.
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(sk, value);
      persisted = true;
    }
  } catch {
    // ignore
  }
  memoryFallback.set(key, value);
  void persisted;
}

function removeFromWebStorage(key: string): void {
  const sk = storageKey(key);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(sk);
    }
  } catch {
    // ignore
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(sk);
    }
  } catch {
    // ignore
  }
  memoryFallback.delete(key);
}

export async function setSecret(
  key: string,
  value: string,
  _options?: Record<string, never>,
): Promise<void> {
  writeToWebStorage(key, value);
}

export async function getSecret(
  key: string,
  _options?: Record<string, never>,
): Promise<string | null> {
  return readFromWebStorage(key);
}

export type TryGetSecretResult =
  | { ok: true; value: string | null }
  | { ok: false; error: SecureStoreError };

export async function tryGetSecret(
  key: string,
  _options?: Record<string, never>,
): Promise<TryGetSecretResult> {
  try {
    const value = readFromWebStorage(key);
    return { ok: true, value };
  } catch {
    return {
      ok: false,
      error: new SecureStoreError('Erreur de stockage web.', 'unknown'),
    };
  }
}

export async function getSecretQuiet(
  key: string,
  _options?: Record<string, never>,
): Promise<string | null> {
  try {
    return readFromWebStorage(key);
  } catch {
    return null;
  }
}

export async function deleteSecret(
  key: string,
  _options?: Record<string, never>,
): Promise<void> {
  removeFromWebStorage(key);
}

export async function deleteSecretQuiet(
  key: string,
  _options?: Record<string, never>,
): Promise<void> {
  removeFromWebStorage(key);
}
