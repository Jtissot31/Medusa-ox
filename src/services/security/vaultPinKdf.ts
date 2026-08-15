/**
 * Vault PIN KDF — Argon2id with app pepper + per-device salt.
 *
 * See `vaultPinKdfParams.ts` for documented Argon2id cost parameters.
 *
 * ## Worker honesty
 * Expo Go / React Native have no reliable Web Worker path for this KDF.
 * We rely on noble’s async Argon2 which yields every `asyncTick` ms.
 */
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../../crypto/bytes';
import {
  deleteSecretQuiet,
  getSecretQuiet,
  setSecret,
} from '../../storage/secureStore';
import {
  ARGON2_VAULT_PIN,
  type Argon2PinParams,
  WRAP_KEY_LEN,
} from './vaultPinKdfParams';

export {
  ARGON2_VAULT_PIN,
  PBKDF2_ITERATIONS,
  PBKDF2_ITERATIONS_LEGACY,
  pbkdf2IterationsForLegacyRecord,
  VAULT_SLOT_VERSION_ARGON2,
  VAULT_SLOT_VERSION_PBKDF2,
  WRAP_KEY_LEN,
  type Argon2PinParams,
} from './vaultPinKdfParams';

/**
 * App-embedded pepper — binds ciphertext to this binary.
 * Not a substitute for PIN entropy; mixed as Argon2 `key`.
 */
export const VAULT_PIN_APP_PEPPER = utf8('MEDUSA-OX-VAULT-PEPPER-v2');

const DEVICE_SALT_KEY = 'ox.vault.device.salt.v1';
const DEVICE_SALT_LEN = 16;

let deviceSaltHexCache: string | null = null;
let pepperKeyCache: Uint8Array | null = null;

/**
 * Per-device salt in SecureStore (or regenerated in-memory if store fails).
 * Mixed into the Argon2 secret/`key` with the app pepper.
 */
export async function getOrCreateVaultDeviceSaltHex(): Promise<string> {
  if (deviceSaltHexCache) {
    return deviceSaltHexCache;
  }
  try {
    const existing = await getSecretQuiet(DEVICE_SALT_KEY);
    if (existing && /^[0-9a-f]{32}$/i.test(existing)) {
      deviceSaltHexCache = existing.toLowerCase();
      return deviceSaltHexCache;
    }
  } catch {
    // fall through — create
  }
  const bytes = await Crypto.getRandomBytesAsync(DEVICE_SALT_LEN);
  const hex = bytesToHex(bytes);
  wipeBytes(bytes);
  try {
    await setSecret(DEVICE_SALT_KEY, hex);
  } catch {
    // Memory-only degradation (web / SecureStore failure).
  }
  deviceSaltHexCache = hex;
  return hex;
}

/** Clear pepper / device-salt caches (emergency wipe / tests). */
export function clearVaultKdfCaches(): void {
  deviceSaltHexCache = null;
  if (pepperKeyCache) {
    wipeBytes(pepperKeyCache);
    pepperKeyCache = null;
  }
}

async function pepperKeyMaterial(): Promise<Uint8Array> {
  if (pepperKeyCache) {
    return pepperKeyCache;
  }
  const deviceSaltHex = await getOrCreateVaultDeviceSaltHex();
  const deviceSalt = hexToBytes(deviceSaltHex);
  const material = new Uint8Array(
    VAULT_PIN_APP_PEPPER.length + 1 + deviceSalt.length,
  );
  material.set(VAULT_PIN_APP_PEPPER, 0);
  material[VAULT_PIN_APP_PEPPER.length] = 0;
  material.set(deviceSalt, VAULT_PIN_APP_PEPPER.length + 1);
  const key = sha256(material);
  wipeBytes(material);
  wipeBytes(deviceSalt);
  pepperKeyCache = key;
  return key;
}

/**
 * Argon2id KEK derivation (v2 slots). Yields via asyncTick — do not block the UI.
 */
export async function deriveKekArgon2id(
  pin: string,
  salt: Uint8Array,
  params: Argon2PinParams = ARGON2_VAULT_PIN,
): Promise<Uint8Array> {
  const key = await pepperKeyMaterial();
  return argon2idAsync(utf8(pin), salt, {
    t: params.t,
    m: params.m,
    p: params.p,
    dkLen: ARGON2_VAULT_PIN.dkLen,
    maxmem: ARGON2_VAULT_PIN.maxmem,
    asyncTick: ARGON2_VAULT_PIN.asyncTick,
    key,
  });
}

/** Legacy PBKDF2-SHA256 (v1 slots) — no pepper (historical). */
export async function deriveKekPbkdf2(
  pin: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  return pbkdf2Async(sha256, utf8(pin), salt, {
    c: iterations,
    dkLen: WRAP_KEY_LEN,
  });
}

/** Wipe device salt from SecureStore (best-effort; used by full vault wipe). */
export async function wipeVaultDeviceSalt(): Promise<void> {
  clearVaultKdfCaches();
  await deleteSecretQuiet(DEVICE_SALT_KEY).catch(() => undefined);
}
