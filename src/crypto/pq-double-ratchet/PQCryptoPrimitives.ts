/**
 * Hybrid post-quantum primitives: X25519 + ML-KEM-768.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { randomBytes } from '@noble/hashes/utils.js';

import { bytesToHex, hexToBytes, wipeBytes } from '../bytes';

import {
  combineHybridSecrets,
  deriveInitialRootKey,
  deriveRootAndChainKeys,
} from './KDF';

export type CipherSuite = 'aes-gcm' | 'xchacha20';

export type HybridKeyPair = {
  x25519SecretKey: Uint8Array;
  x25519PublicKey: Uint8Array;
  mlKemSecretKey: Uint8Array;
  mlKemPublicKey: Uint8Array;
};

export type HybridPublicKeys = {
  x25519PublicKey: Uint8Array;
  mlKemPublicKey: Uint8Array;
};

export type EphemeralHybridHeader = {
  x25519EphPublicKey: Uint8Array;
  mlKemCiphertext: Uint8Array;
};

export type HybridRatchetOutput = {
  combinedSecret: Uint8Array;
  header: EphemeralHybridHeader;
};

const X25519_PK_LEN = 32;
const ML_KEM768_CT_LEN = ml_kem768.lengths.cipherText;
const ML_KEM768_PK_LEN = ml_kem768.lengths.publicKey;
const ML_KEM768_SK_LEN = ml_kem768.lengths.secretKey;

export const HYBRID_PUBLIC_KEY_LENGTHS = {
  x25519: X25519_PK_LEN,
  mlKem768: ML_KEM768_PK_LEN,
  mlKem768Ciphertext: ML_KEM768_CT_LEN,
} as const;

/** Generate a fresh hybrid X25519 + ML-KEM-768 keypair. */
export function generateHybridKeyPair(): HybridKeyPair {
  const x25519SecretKey = randomBytes(32);
  const x25519PublicKey = x25519.getPublicKey(x25519SecretKey);
  const { secretKey: mlKemSecretKey, publicKey: mlKemPublicKey } =
    ml_kem768.keygen(randomBytes(ml_kem768.lengths.seed));
  return {
    x25519SecretKey,
    x25519PublicKey,
    mlKemSecretKey,
    mlKemPublicKey,
  };
}

export function hybridPublicKeysFromPair(pair: HybridKeyPair): HybridPublicKeys {
  return {
    x25519PublicKey: pair.x25519PublicKey,
    mlKemPublicKey: pair.mlKemPublicKey,
  };
}

export function encodeHybridPublicKeys(keys: HybridPublicKeys): {
  x25519PublicKeyHex: string;
  mlKemPublicKeyHex: string;
} {
  return {
    x25519PublicKeyHex: bytesToHex(keys.x25519PublicKey),
    mlKemPublicKeyHex: bytesToHex(keys.mlKemPublicKey),
  };
}

export function decodeHybridPublicKeys(
  x25519PublicKeyHex: string,
  mlKemPublicKeyHex: string,
): HybridPublicKeys {
  const x25519PublicKey = hexToBytes(x25519PublicKeyHex);
  const mlKemPublicKey = hexToBytes(mlKemPublicKeyHex);
  if (x25519PublicKey.length !== X25519_PK_LEN) {
    throw new Error('Clé X25519 publique invalide.');
  }
  if (mlKemPublicKey.length !== ML_KEM768_PK_LEN) {
    throw new Error('Clé ML-KEM-768 publique invalide.');
  }
  return { x25519PublicKey, mlKemPublicKey };
}

/** Wipe secret material from a hybrid keypair (best-effort). */
export function wipeHybridKeyPair(pair: HybridKeyPair): void {
  wipeBytes(pair.x25519SecretKey);
  wipeBytes(pair.mlKemSecretKey);
}

/**
 * Initiator-side hybrid ratchet step: ephemeral X25519 + ML-KEM encapsulation
 * to the remote long-term ML-KEM public key.
 */
export function performHybridRatchetSend(
  remoteKeys: HybridPublicKeys,
  salt: Uint8Array,
): HybridRatchetOutput {
  const ephSecret = randomBytes(32);
  const x25519EphPublicKey = x25519.getPublicKey(ephSecret);
  const x25519Shared = x25519.getSharedSecret(
    ephSecret,
    remoteKeys.x25519PublicKey,
  );
  wipeBytes(ephSecret);

  const { cipherText: mlKemCiphertext, sharedSecret: mlKemShared } =
    ml_kem768.encapsulate(remoteKeys.mlKemPublicKey, randomBytes(ml_kem768.lengths.msgRand));

  try {
    const combinedSecret = combineHybridSecrets(salt, x25519Shared, mlKemShared);
    return {
      combinedSecret,
      header: { x25519EphPublicKey, mlKemCiphertext },
    };
  } finally {
    wipeBytes(x25519Shared);
    wipeBytes(mlKemShared);
  }
}

/**
 * Responder-side hybrid ratchet step: decapsulate ML-KEM + X25519 ECDH
 * with local long-term secret keys.
 */
export function performHybridRatchetReceive(
  localKeys: HybridKeyPair,
  header: EphemeralHybridHeader,
  salt: Uint8Array,
): Uint8Array {
  if (header.x25519EphPublicKey.length !== X25519_PK_LEN) {
    throw new Error('En-tête X25519 éphémère invalide.');
  }
  if (header.mlKemCiphertext.length !== ML_KEM768_CT_LEN) {
    throw new Error('Ciphertext ML-KEM-768 invalide.');
  }

  const x25519Shared = x25519.getSharedSecret(
    localKeys.x25519SecretKey,
    header.x25519EphPublicKey,
  );
  const mlKemShared = ml_kem768.decapsulate(
    header.mlKemCiphertext,
    localKeys.mlKemSecretKey,
  );

  try {
    return combineHybridSecrets(salt, x25519Shared, mlKemShared);
  } finally {
    wipeBytes(x25519Shared);
    wipeBytes(mlKemShared);
  }
}

export function deriveRatchetKeysFromCombined(
  combinedSecret: Uint8Array,
  currentRootKey: Uint8Array,
): { rootKey: Uint8Array; chainKey: Uint8Array } {
  return deriveRootAndChainKeys(combinedSecret, currentRootKey);
}

export function deriveInitialSessionRoot(
  combinedSecret: Uint8Array,
  conversationId: string,
): Uint8Array {
  return deriveInitialRootKey(combinedSecret, conversationId);
}

export function encryptWithMessageKey(
  messageKey: Uint8Array,
  plaintext: Uint8Array,
  cipher: CipherSuite,
  nonce?: Uint8Array,
): { ciphertext: Uint8Array; nonce: Uint8Array } {
  if (cipher === 'aes-gcm') {
    const iv = nonce ?? randomBytes(12);
    if (iv.length !== 12) {
      throw new Error('Nonce AES-GCM invalide.');
    }
    const aes = gcm(messageKey, iv);
    return { ciphertext: aes.encrypt(plaintext), nonce: iv };
  }
  const iv = nonce ?? randomBytes(24);
  if (iv.length !== 24) {
    throw new Error('Nonce XChaCha20 invalide.');
  }
  const xchacha = xchacha20poly1305(messageKey, iv);
  return { ciphertext: xchacha.encrypt(plaintext), nonce: iv };
}

export function decryptWithMessageKey(
  messageKey: Uint8Array,
  ciphertext: Uint8Array,
  nonce: Uint8Array,
  cipher: CipherSuite,
): Uint8Array {
  if (cipher === 'aes-gcm') {
    const aes = gcm(messageKey, nonce);
    return aes.decrypt(ciphertext);
  }
  const xchacha = xchacha20poly1305(messageKey, nonce);
  return xchacha.decrypt(ciphertext);
}

export function encodeEphemeralHeader(header: EphemeralHybridHeader): {
  x25519EphPubHex: string;
  mlKemCtHex: string;
} {
  return {
    x25519EphPubHex: bytesToHex(header.x25519EphPublicKey),
    mlKemCtHex: bytesToHex(header.mlKemCiphertext),
  };
}

export function decodeEphemeralHeader(
  x25519EphPubHex: string,
  mlKemCtHex: string,
): EphemeralHybridHeader {
  return {
    x25519EphPublicKey: hexToBytes(x25519EphPubHex),
    mlKemCiphertext: hexToBytes(mlKemCtHex),
  };
}

export const HYBRID_SECRET_KEY_LENGTHS = {
  x25519: 32,
  mlKem768: ML_KEM768_SK_LEN,
} as const;
