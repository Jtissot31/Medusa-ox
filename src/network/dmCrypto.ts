/** DM payload seal using Phase 3 ECDH root key. */
import { gcm } from '@noble/ciphers/aes.js';
import * as Crypto from 'expo-crypto';

import { bytesToHex, hexToBytes, wipeBytes } from '../crypto/bytes';

export async function encryptDmPayload(
  rootKey: Uint8Array,
  plaintext: Uint8Array,
): Promise<{ ciphertextHex: string; nonceHex: string }> {
  const nonce = await Crypto.getRandomBytesAsync(12);
  const aes = gcm(rootKey, nonce);
  const ciphertext = aes.encrypt(plaintext);
  return {
    ciphertextHex: bytesToHex(ciphertext),
    nonceHex: bytesToHex(nonce),
  };
}

export function decryptDmPayload(
  rootKey: Uint8Array,
  ciphertextHex: string,
  nonceHex: string,
): Uint8Array {
  const aes = gcm(rootKey, hexToBytes(nonceHex));
  return aes.decrypt(hexToBytes(ciphertextHex));
}

export function wipeKey(key: Uint8Array): void {
  wipeBytes(key);
}
