import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  SECURE_STORE_TIMEOUT_MS,
  withTimeout,
} from '../utils/withTimeout';

/**
 * Hardware-backed vault (iOS Keychain / Android Keystore via Expo SecureStore).
 *
 * Phase 1: SQLCipher wrapping key.
 * Phase 2: master Ed25519 seed in MASTER_IDENTITY_SK — device-bound storage,
 * gated by LocalAuthentication session unlock (not per-read SecureStore auth).
 *
 * Never store telecom credentials, onion routing keys, or server private keys here.
 */
export const STORE_KEYS = {
  DB_WRAP_KEY: 'ox.db.wrap.v1',
  /**
   * Ed25519 32-byte seed (hex). Device-bound; session-gated via LocalAuthentication.
   * v2 avoids Expo SecureStore requireAuthentication (which rejects / re-prompts every get).
   */
  MASTER_IDENTITY_SK: 'ox.identity.sk.v2',
  /** Legacy biometric-gated seed (v1). Migrated once to MASTER_IDENTITY_SK then deleted. */
  MASTER_IDENTITY_SK_LEGACY: 'ox.identity.sk.v1',
  /** Public network fingerprint (ox:<sha256 hex>). Device-bound, no biometric. */
  NETWORK_IDENTITY_FP: 'ox.identity.fp.v1',
  /** Prefix for DM ECDH root keys: `${DM_ROOT_PREFIX}.${conversationId}` */
  DM_ROOT_PREFIX: 'ox.dm.root.v1',
  /** Prefix for pending Sender Key distributions (Phase 4 outbox). */
  SENDER_DIST_PREFIX: 'ox.sk.dist.v1',
  /** Active one-time identity QR token JSON: `{ otToken, issuedAt }`. */
  IDENTITY_OT_ACTIVE: 'ox.identity.ot.active.v1',
  /** Identity QR UX prefs: `{ qrDisabled, qrPersistent }`. */
  IDENTITY_QR_PREFS: 'ox.identity.qr.prefs.v1',
  /** Ephemeral anonymous alias profile: `{ alias, updatedAt }` (legacy @-format). */
  ALIAS_PROFILE: 'ox.alias.profile.v1',
  /** OX- alias profile: `{ alias, status, blindIndex, updatedAt }`. */
  OX_ALIAS_PROFILE: 'ox.alias.ox.v2',
  /** Pending alias contact requests (local only). */
  CONTACT_REQUESTS: 'ox.contacts.pending.v1',
  /**
   * DM session-key epoch / rotation prefs JSON:
   * `{ epoch, keyCreatedAt, interval, previousEpochs, lastRotationCheckAt }`.
   * Does not rotate the long-term identity seed (fingerprints / QR stay stable).
   */
  SESSION_KEY_ROTATION: 'ox.crypto.session.rotation.v1',
} as const;

const KEYCHAIN_SERVICE = 'ox.medusa.vault';

export class SecureStoreError extends Error {
  readonly code: 'web' | 'rejected' | 'unavailable' | 'unknown';

  constructor(message: string, code: SecureStoreError['code'] = 'unknown') {
    super(message);
    this.name = 'SecureStoreError';
    this.code = code;
  }
}

export function isSecureStoreSupported(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

export function assertNativeSecureStorage(): void {
  if (!isSecureStoreSupported()) {
    throw new SecureStoreError(
      'SecureStore n’est pas sûr sur le web (localStorage). Utilisez iOS ou Android.',
      'web',
    );
  }
}

/** Device-bound Keychain/Keystore. No iCloud backup. No biometric prompt on each read. */
export function deviceBoundOptions(): SecureStore.SecureStoreOptions {
  return {
    keychainService: KEYCHAIN_SERVICE,
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    requireAuthentication: false,
  };
}

/**
 * @deprecated Prefer LocalAuthentication session unlock + deviceBoundOptions().
 * Expo SecureStore re-prompts (and often rejects) on every get/set when
 * requireAuthentication is true — do not use for hot-path identity reads.
 */
export function biometricGatedOptions(prompt: string): SecureStore.SecureStoreOptions {
  return {
    keychainService: KEYCHAIN_SERVICE,
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    requireAuthentication: true,
    authenticationPrompt: prompt,
  };
}

function mapSecureStoreRejection(err: unknown): SecureStoreError {
  if (err instanceof SecureStoreError) {
    return err;
  }
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (
    lower.includes('rejected') ||
    lower.includes('cancel') ||
    lower.includes('user_cancel') ||
    lower.includes('authentication')
  ) {
    return new SecureStoreError(
      'Accès au coffre annulé ou refusé. Déverrouillez à nouveau.',
      'rejected',
    );
  }
  if (lower.includes('not available') || lower.includes('unavailable')) {
    return new SecureStoreError(
      'Coffre sécurisé indisponible sur cet appareil.',
      'unavailable',
    );
  }
  return new SecureStoreError(
    'Erreur du coffre sécurisé. Réessayez.',
    'unknown',
  );
}

async function secureStoreCall<T>(
  op: Promise<T>,
  hangMessage: string,
): Promise<T> {
  try {
    return await withTimeout(op, SECURE_STORE_TIMEOUT_MS, hangMessage);
  } catch (err) {
    if (err instanceof Error && err.message === hangMessage) {
      throw new SecureStoreError(hangMessage, 'unavailable');
    }
    throw err;
  }
}

export async function setSecret(
  key: string,
  value: string,
  options: SecureStore.SecureStoreOptions = deviceBoundOptions(),
): Promise<void> {
  assertNativeSecureStorage();
  try {
    // Android Keystore can hang indefinitely — never block unlock UI forever.
    await secureStoreCall(
      SecureStore.setItemAsync(key, value, options),
      'Coffre sécurisé ne répond pas. Réessayez.',
    );
  } catch (err) {
    throw mapSecureStoreRejection(err);
  }
}

export async function getSecret(
  key: string,
  options: SecureStore.SecureStoreOptions = deviceBoundOptions(),
): Promise<string | null> {
  assertNativeSecureStorage();
  try {
    return await secureStoreCall(
      SecureStore.getItemAsync(key, options),
      'Coffre sécurisé ne répond pas. Réessayez.',
    );
  } catch (err) {
    throw mapSecureStoreRejection(err);
  }
}

export type TryGetSecretResult =
  | { ok: true; value: string | null }
  | { ok: false; error: SecureStoreError };

/**
 * Distinguishes missing value (ok + null) from SecureStore rejection.
 * Never throws — callers decide how to surface French errors.
 */
export async function tryGetSecret(
  key: string,
  options: SecureStore.SecureStoreOptions = deviceBoundOptions(),
): Promise<TryGetSecretResult> {
  if (!isSecureStoreSupported()) {
    return {
      ok: false,
      error: new SecureStoreError(
        'SecureStore n’est pas sûr sur le web (localStorage). Utilisez iOS ou Android.',
        'web',
      ),
    };
  }
  try {
    const value = await secureStoreCall(
      SecureStore.getItemAsync(key, options),
      'Coffre sécurisé ne répond pas. Réessayez.',
    );
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: mapSecureStoreRejection(err) };
  }
}

/**
 * Best-effort read that never throws (null on miss / reject / web).
 * Prefer tryGetSecret when “rejected” must not look like “missing”.
 */
export async function getSecretQuiet(
  key: string,
  options: SecureStore.SecureStoreOptions = deviceBoundOptions(),
): Promise<string | null> {
  const result = await tryGetSecret(key, options);
  return result.ok ? result.value : null;
}

export async function deleteSecret(
  key: string,
  options: SecureStore.SecureStoreOptions = deviceBoundOptions(),
): Promise<void> {
  assertNativeSecureStorage();
  try {
    await secureStoreCall(
      SecureStore.deleteItemAsync(key, options),
      'Coffre sécurisé ne répond pas. Réessayez.',
    );
  } catch (err) {
    throw mapSecureStoreRejection(err);
  }
}

/** Best-effort delete; ignores missing keys and auth rejections. */
export async function deleteSecretQuiet(
  key: string,
  options: SecureStore.SecureStoreOptions = deviceBoundOptions(),
): Promise<void> {
  if (!isSecureStoreSupported()) {
    return;
  }
  try {
    await secureStoreCall(
      SecureStore.deleteItemAsync(key, options),
      'Coffre sécurisé ne répond pas. Réessayez.',
    );
  } catch {
    // ignore
  }
}
