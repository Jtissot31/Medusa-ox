/**
 * Chiffrement AES-256-GCM pour le coffre médias.
 * Clé dérivée HKDF-SHA256 depuis la clé d'enveloppe SQLCipher (SecureStore).
 */
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../crypto/bytes';
import { isSessionUnlocked } from '../storage/biometricLock';
import { getOrCreateDbWrapKey } from '../storage/dbKey';

import type { EncryptedBlob } from './mediaTypes';

const MEDIA_VAULT_INFO = utf8('medusa-ox-media-vault-v1');

let cachedKey: Uint8Array | null = null;

export function clearMediaVaultKeyCache(): void {
  if (cachedKey) {
    wipeBytes(cachedKey);
    cachedKey = null;
  }
}

async function getMediaVaultKey(): Promise<Uint8Array> {
  if (!isSessionUnlocked()) {
    throw new Error('Coffre verrouillé.');
  }
  if (cachedKey) {
    return cachedKey;
  }
  const wrapKeyHex = await getOrCreateDbWrapKey();
  const wrapKey = hexToBytes(wrapKeyHex);
  const derived = hkdf(sha256, wrapKey, undefined, MEDIA_VAULT_INFO, 32);
  wipeBytes(wrapKey);
  cachedKey = derived;
  return derived;
}

export async function encryptMediaBytes(plaintext: Uint8Array): Promise<EncryptedBlob> {
  const key = await getMediaVaultKey();
  const nonce = await Crypto.getRandomBytesAsync(12);
  const aes = gcm(key, nonce);
  const ciphertext = aes.encrypt(plaintext);
  return { ciphertext, nonceHex: bytesToHex(nonce) };
}

export async function decryptMediaBytes(
  ciphertext: Uint8Array,
  nonceHex: string,
): Promise<Uint8Array> {
  const key = await getMediaVaultKey();
  const aes = gcm(key, hexToBytes(nonceHex));
  return aes.decrypt(ciphertext);
}

/** Sérialise un blob chiffré pour stockage mémoire / localStorage. */
export function sealedBlobToRecord(blob: EncryptedBlob): {
  ciphertextHex: string;
  nonceHex: string;
} {
  return {
    ciphertextHex: bytesToHex(blob.ciphertext),
    nonceHex: blob.nonceHex,
  };
}

export function sealedBlobFromRecord(record: {
  ciphertextHex: string;
  nonceHex: string;
}): EncryptedBlob {
  return {
    ciphertext: hexToBytes(record.ciphertextHex),
    nonceHex: record.nonceHex,
  };
}
