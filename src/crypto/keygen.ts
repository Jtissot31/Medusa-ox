import './polyfill';

import * as ed from '@noble/ed25519';
import { ed25519 as edCurve, x25519 } from '@noble/curves/ed25519.js';
import { argon2idAsync } from '@noble/hashes/argon2.js';

import { bytesToHex, wipeBytes, utf8 } from './bytes';
import { isValidRecoveryPhrase, normalizeMnemonic } from './mnemonic';
import { networkFingerprint } from './fingerprint';

/**
 * Argon2id parameters for mnemonic → identity seed.
 * Tuned for mobile JS (Hermes): 16 MiB / t=2. Raise `m` in a native build if needed.
 */
export const ARGON2_IDENTITY = {
  t: 2,
  m: 16_384,
  p: 1,
  dkLen: 32,
  maxmem: 64 * 1024 * 1024,
} as const;

/** Domain-separated salt — not a user secret; mnemonic carries the entropy. */
export const IDENTITY_KDF_SALT = utf8('MEDUSA-OX-IDENTITY-v1');

export type IdentityKeypair = {
  /** Ed25519 32-byte seed (RFC 8032). Never log. */
  ed25519SecretKey: Uint8Array;
  ed25519PublicKey: Uint8Array;
  /** X25519 secret for ECDH (derived from Ed25519). */
  x25519SecretKey: Uint8Array;
  x25519PublicKey: Uint8Array;
  /** Network identity = fingerprint of Ed25519 public key only. */
  fingerprint: string;
};

/**
 * Derive Ed25519 (+ X25519 ECDH) identity from a BIP-39 recovery phrase via Argon2id.
 * Does not persist anything — caller stores K_priv via identityStore.
 */
export async function deriveIdentityFromMnemonic(phrase: string): Promise<IdentityKeypair> {
  const normalized = normalizeMnemonic(phrase);
  if (!isValidRecoveryPhrase(normalized)) {
    throw new Error('Phrase BIP-39 invalide (12 mots).');
  }

  const seed = await argon2idAsync(utf8(normalized), IDENTITY_KDF_SALT, {
    ...ARGON2_IDENTITY,
  });

  try {
    const ed25519SecretKey = seed;
    const ed25519PublicKey = ed.getPublicKey(ed25519SecretKey);
    const x25519SecretKey = edCurve.utils.toMontgomerySecret(ed25519SecretKey);
    const x25519PublicKey = x25519.getPublicKey(x25519SecretKey);
    const fingerprint = networkFingerprint(ed25519PublicKey);

    return {
      ed25519SecretKey,
      ed25519PublicKey,
      x25519SecretKey,
      x25519PublicKey,
      fingerprint,
    };
  } catch (error) {
    wipeBytes(seed);
    throw error;
  }
}

export function publicKeysHex(identity: IdentityKeypair): {
  ed25519PublicKeyHex: string;
  x25519PublicKeyHex: string;
  fingerprint: string;
} {
  return {
    ed25519PublicKeyHex: bytesToHex(identity.ed25519PublicKey),
    x25519PublicKeyHex: bytesToHex(identity.x25519PublicKey),
    fingerprint: identity.fingerprint,
  };
}

/** Wipe secret material from a keypair object (best-effort). */
export function wipeIdentitySecrets(identity: IdentityKeypair): void {
  wipeBytes(identity.ed25519SecretKey);
  wipeBytes(identity.x25519SecretKey);
}
