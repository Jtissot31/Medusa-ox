import * as Crypto from 'expo-crypto';

import { STORE_KEYS, deleteSecret, getSecret, setSecret } from './secureStore';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 256-bit SQLCipher wrapping key, stored only in SecureStore.
 * This is NOT the user identity key (Phase 2). It only encrypts the local DB.
 */
export async function getOrCreateDbWrapKey(): Promise<string> {
  const existing = await getSecret(STORE_KEYS.DB_WRAP_KEY);
  if (existing) {
    assertWrapKeyHex(existing);
    return existing;
  }

  const bytes = await Crypto.getRandomBytesAsync(32);
  const hex = bytesToHex(bytes);
  await setSecret(STORE_KEYS.DB_WRAP_KEY, hex);
  return hex;
}

export async function wipeDbWrapKey(): Promise<void> {
  await deleteSecret(STORE_KEYS.DB_WRAP_KEY);
}

export function assertWrapKeyHex(hex: string): void {
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error('Clé SQLCipher invalide.');
  }
}
