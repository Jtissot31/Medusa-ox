/**
 * HKDF-SHA256 / SHA512 helpers for PQ double-ratchet root and chain keys.
 */
import { extract, expand, hkdf } from '@noble/hashes/hkdf.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';

import { utf8, wipeBytes } from '../bytes';

export type KdfHash = typeof sha256 | typeof sha512;

export const ROOT_KDF_INFO = utf8('MEDUSA-OX-PQ-RATCHET-ROOT-v1');
export const CHAIN_KDF_INFO = utf8('MEDUSA-OX-PQ-RATCHET-CHAIN-v1');
export const MESSAGE_KDF_INFO = utf8('MEDUSA-OX-PQ-RATCHET-MSG-v1');
export const NEXT_CHAIN_KDF_INFO = utf8('MEDUSA-OX-PQ-RATCHET-NEXT-v1');
export const HYBRID_KDF_INFO = utf8('MEDUSA-OX-PQ-HYBRID-v1');

/** HKDF-Extract(salt, IKM) — default SHA-256. */
export function hkdfExtract(
  ikm: Uint8Array,
  salt: Uint8Array,
  hash: KdfHash = sha256,
): Uint8Array {
  return extract(hash, ikm, salt);
}

/** HKDF-Expand(PRK, info, length) — default SHA-256. */
export function hkdfExpand(
  prk: Uint8Array,
  info: Uint8Array,
  length: number,
  hash: KdfHash = sha256,
): Uint8Array {
  return expand(hash, prk, info, length);
}

/** Full HKDF (extract + expand) — default SHA-256. */
export function hkdfDerive(
  ikm: Uint8Array,
  salt: Uint8Array | undefined,
  info: Uint8Array,
  length: number,
  hash: KdfHash = sha256,
): Uint8Array {
  return hkdf(hash, ikm, salt, info, length);
}

/**
 * Hybrid KEX combiner:
 * Combined_Secret = HKDF-Extract(salt, SS_X25519 || SS_ML_KEM768)
 */
export function combineHybridSecrets(
  salt: Uint8Array,
  x25519SharedSecret: Uint8Array,
  mlKemSharedSecret: Uint8Array,
  hash: KdfHash = sha256,
): Uint8Array {
  const ikm = new Uint8Array(x25519SharedSecret.length + mlKemSharedSecret.length);
  ikm.set(x25519SharedSecret, 0);
  ikm.set(mlKemSharedSecret, x25519SharedSecret.length);
  try {
    return hkdfExtract(ikm, salt, hash);
  } finally {
    wipeBytes(ikm);
  }
}

/** Derive updated root + chain keys from a hybrid ratchet step. */
export function deriveRootAndChainKeys(
  combinedSecret: Uint8Array,
  currentRootKey: Uint8Array,
  hash: KdfHash = sha256,
): { rootKey: Uint8Array; chainKey: Uint8Array } {
  const prk = hkdfExtract(combinedSecret, currentRootKey, hash);
  try {
    return {
      rootKey: hkdfExpand(prk, ROOT_KDF_INFO, 32, hash),
      chainKey: hkdfExpand(prk, CHAIN_KDF_INFO, 32, hash),
    };
  } finally {
    wipeBytes(prk);
  }
}

/** Symmetric ratchet: derive message key + next chain key. */
export function ratchetChainKey(
  chainKey: Uint8Array,
  hash: KdfHash = sha256,
): { messageKey: Uint8Array; nextChainKey: Uint8Array } {
  return {
    messageKey: hkdfDerive(chainKey, undefined, MESSAGE_KDF_INFO, 32, hash),
    nextChainKey: hkdfDerive(chainKey, undefined, NEXT_CHAIN_KDF_INFO, 32, hash),
  };
}

/** Initial session root from hybrid material (no prior root). */
export function deriveInitialRootKey(
  combinedSecret: Uint8Array,
  conversationId: string,
  hash: KdfHash = sha256,
): Uint8Array {
  return hkdfDerive(
    combinedSecret,
    utf8(conversationId),
    HYBRID_KDF_INFO,
    32,
    hash,
  );
}
