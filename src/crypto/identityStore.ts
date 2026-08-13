import {
  STORE_KEYS,
  SecureStoreError,
  biometricGatedOptions,
  deleteSecretQuiet,
  deviceBoundOptions,
  getSecretQuiet,
  setSecret,
  tryGetSecret,
} from '../storage/secureStore';
import {
  ensureSessionUnlocked,
  isSessionUnlocked,
  lockVaultSession,
  markSessionUnlocked,
  subscribeVaultSession,
} from '../storage/biometricLock';
import { getVaultProfile } from '../services/database/dbManager';

import { bytesToHex, hexToBytes, wipeBytes } from './bytes';
import { networkFingerprint } from './fingerprint';
import {
  deriveIdentityFromMnemonic,
  wipeIdentitySecrets,
  type IdentityKeypair,
} from './keygen';
import './polyfill';
import * as ed from '@noble/ed25519';
import { ed25519 as edCurve, x25519 } from '@noble/curves/ed25519.js';

const IDENTITY_AUTH_PROMPT = 'Déverrouiller l’identité MEDUSA OX';
const LEGACY_MIGRATE_PROMPT = 'Migrer l’identité MEDUSA OX';

/** In-memory seed hex for the active vault session (cleared on lock). */
let sessionSecretHex: string | null = null;
/** When true, session seed must never reconcile against SecureStore identity keys. */
let ephemeralSessionOnly = false;

// Keep identity cache in sync with vault session (background timeout, cadence, etc.).
subscribeVaultSession(() => {
  if (!isSessionUnlocked()) {
    sessionSecretHex = null;
    ephemeralSessionOnly = false;
  }
});

export function clearIdentitySessionCache(): void {
  sessionSecretHex = null;
  ephemeralSessionOnly = false;
}

export function hasIdentitySessionCache(): boolean {
  return sessionSecretHex != null;
}

/**
 * Install an in-memory identity seed for this process (decoy profile).
 * Does not read or write SecureStore master identity keys.
 */
export function installEphemeralIdentitySession(secretHex: string): void {
  if (!/^[0-9a-f]{64}$/i.test(secretHex)) {
    throw new Error('Graine d’identité invalide.');
  }
  ephemeralSessionOnly = true;
  sessionSecretHex = secretHex.toLowerCase();
  markSessionUnlocked();
}

/** Lock vault session + wipe cached identity material. */
export function lockIdentitySession(): void {
  clearIdentitySessionCache();
  lockVaultSession();
}

export async function hasStoredIdentity(): Promise<boolean> {
  const fp = await getSecretQuiet(
    STORE_KEYS.NETWORK_IDENTITY_FP,
    deviceBoundOptions(),
  );
  if (fp) {
    return true;
  }
  // Fingerprint missing but seed may still exist (partial write / legacy).
  const seed = await peekMasterSecretPresent();
  return seed;
}

async function peekMasterSecretPresent(): Promise<boolean> {
  const v2 = await tryGetSecret(STORE_KEYS.MASTER_IDENTITY_SK, deviceBoundOptions());
  if (v2.ok && v2.value) {
    return true;
  }
  const legacyPlain = await tryGetSecret(
    STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
    deviceBoundOptions(),
  );
  if (legacyPlain.ok && legacyPlain.value) {
    return true;
  }
  // Do not probe biometric-gated legacy here (would prompt / reject).
  return false;
}

export async function readNetworkFingerprint(): Promise<string | null> {
  return getSecretQuiet(STORE_KEYS.NETWORK_IDENTITY_FP, deviceBoundOptions());
}

/**
 * Persist K_priv (Ed25519 seed hex) under device-bound SecureStore.
 * Access is gated by LocalAuthentication session unlock, not per-read biometrics.
 */
export async function storeIdentity(identity: IdentityKeypair): Promise<void> {
  const secretHex = bytesToHex(identity.ed25519SecretKey);
  try {
    if (ephemeralSessionOnly || getVaultProfile() === 'decoy') {
      sessionSecretHex = secretHex;
      return;
    }
    await setSecret(
      STORE_KEYS.MASTER_IDENTITY_SK,
      secretHex,
      deviceBoundOptions(),
    );
    await setSecret(
      STORE_KEYS.NETWORK_IDENTITY_FP,
      identity.fingerprint,
      deviceBoundOptions(),
    );
    sessionSecretHex = secretHex;
    // Best-effort cleanup of legacy key without triggering biometric prompts.
    await deleteSecretQuiet(
      STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
      deviceBoundOptions(),
    );
  } finally {
    void secretHex;
  }
}

/**
 * Create identity from mnemonic, store under session gate, return public view.
 * Caller must never log the mnemonic or secret keys.
 */
export async function createAndStoreIdentity(mnemonic: string): Promise<{
  fingerprint: string;
  ed25519PublicKeyHex: string;
}> {
  const identity = await deriveIdentityFromMnemonic(mnemonic);
  try {
    const auth = await ensureSessionUnlocked(
      'Confirmer pour enregistrer l’identité',
    );
    if (!auth.ok) {
      throw new Error(auth.error);
    }
    await storeIdentity(identity);
    return {
      fingerprint: identity.fingerprint,
      ed25519PublicKeyHex: bytesToHex(identity.ed25519PublicKey),
    };
  } finally {
    wipeIdentitySecrets(identity);
  }
}

/**
 * Read master seed: session cache → device-bound v2 → legacy plain → legacy
 * biometric (only when a fingerprint hints an identity exists).
 * SecureStore rejections are thrown, never treated as missing.
 */
async function readMasterSecretHex(): Promise<string | null> {
  if (sessionSecretHex) {
    return sessionSecretHex;
  }

  const current = await tryGetSecret(
    STORE_KEYS.MASTER_IDENTITY_SK,
    deviceBoundOptions(),
  );
  if (!current.ok) {
    throw current.error;
  }
  if (current.value) {
    sessionSecretHex = current.value;
    return current.value;
  }

  const legacyPlain = await tryGetSecret(
    STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
    deviceBoundOptions(),
  );
  if (!legacyPlain.ok) {
    throw legacyPlain.error;
  }
  if (legacyPlain.value) {
    await migrateLegacySeed(legacyPlain.value);
    return legacyPlain.value;
  }

  // Only prompt SecureStore biometrics when an identity is expected (FP present).
  // Fresh installs must not hit requireAuthentication (rejection → false “missing”).
  const fpHint = await readNetworkFingerprint();
  if (!fpHint) {
    return null;
  }

  const legacyBio = await tryGetSecret(
    STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
    biometricGatedOptions(LEGACY_MIGRATE_PROMPT),
  );
  if (!legacyBio.ok) {
    throw legacyBio.error;
  }
  if (legacyBio.value) {
    await migrateLegacySeed(legacyBio.value);
    return legacyBio.value;
  }

  return null;
}

async function migrateLegacySeed(secretHex: string): Promise<void> {
  try {
    await setSecret(
      STORE_KEYS.MASTER_IDENTITY_SK,
      secretHex,
      deviceBoundOptions(),
    );
    await deleteSecretQuiet(
      STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
      biometricGatedOptions(LEGACY_MIGRATE_PROMPT),
    );
    await deleteSecretQuiet(
      STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
      deviceBoundOptions(),
    );
  } catch {
    // Keep using the hex we already read even if migrate write fails.
  }
  sessionSecretHex = secretHex;
}

function buildIdentityFromSeed(seed: Uint8Array): IdentityKeypair {
  const ed25519PublicKey = ed.getPublicKey(seed);
  const x25519SecretKey = edCurve.utils.toMontgomerySecret(seed);
  const x25519PublicKey = x25519.getPublicKey(x25519SecretKey);
  const fingerprint = networkFingerprint(ed25519PublicKey);
  return {
    ed25519SecretKey: seed,
    ed25519PublicKey,
    x25519SecretKey,
    x25519PublicKey,
    fingerprint,
  };
}

/**
 * Load K_priv from SecureStore (session-gated), rebuild public/ECDH material.
 * Returns null only when no seed is stored. Throws on auth/SecureStore rejection.
 */
export async function loadIdentity(): Promise<IdentityKeypair | null> {
  const auth = await ensureSessionUnlocked(IDENTITY_AUTH_PROMPT);
  if (!auth.ok) {
    throw new Error(auth.error);
  }

  const secretHex = await readMasterSecretHex();
  if (!secretHex) {
    return null;
  }

  let seed: Uint8Array;
  try {
    seed = hexToBytes(secretHex);
  } catch {
    throw new Error('Identité corrompue dans SecureStore.');
  }

  if (seed.length !== 32) {
    wipeBytes(seed);
    throw new Error('Identité corrompue (longueur).');
  }

  const identity = buildIdentityFromSeed(seed);

  // Decoy / ephemeral sessions must not touch or compare against real SecureStore identity.
  if (ephemeralSessionOnly || getVaultProfile() === 'decoy') {
    return identity;
  }

  const storedFp = await readNetworkFingerprint();
  if (storedFp && storedFp !== identity.fingerprint) {
    wipeIdentitySecrets(identity);
    throw new Error('Empreinte réseau incohérente.');
  }

  // Heal missing fingerprint if seed is valid.
  if (!storedFp) {
    try {
      await setSecret(
        STORE_KEYS.NETWORK_IDENTITY_FP,
        identity.fingerprint,
        deviceBoundOptions(),
      );
    } catch {
      // Non-fatal: identity still usable this session.
    }
  }

  return identity;
}

/**
 * After vault LocalAuthentication unlock: load + cache identity for the session.
 * Call before opening Discussions so hub never hits a false “introuvable”.
 */
export async function hydrateIdentitySession(): Promise<{
  fingerprint: string;
} | null> {
  const identity = await loadIdentity();
  if (!identity) {
    return null;
  }
  const { fingerprint } = identity;
  wipeIdentitySecrets(identity);
  return { fingerprint };
}

/** Remove identity material from SecureStore (does not wipe SQLCipher wrap key). */
export async function wipeStoredIdentity(): Promise<void> {
  clearIdentitySessionCache();
  await deleteSecretQuiet(STORE_KEYS.MASTER_IDENTITY_SK, deviceBoundOptions());
  await deleteSecretQuiet(
    STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
    biometricGatedOptions(LEGACY_MIGRATE_PROMPT),
  );
  await deleteSecretQuiet(
    STORE_KEYS.MASTER_IDENTITY_SK_LEGACY,
    deviceBoundOptions(),
  );
  await deleteSecretQuiet(STORE_KEYS.NETWORK_IDENTITY_FP, deviceBoundOptions());
  lockVaultSession();
}

export { markSessionUnlocked, SecureStoreError };
