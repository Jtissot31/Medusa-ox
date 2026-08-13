import * as Crypto from 'expo-crypto';

import { bytesToHex } from '../crypto/bytes';

/** High-entropy invite token: 32 random bytes → 64 hex chars. */
export const INVITE_TOKEN_HEX_LENGTH = 64;

export async function generateInviteToken(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(32);
  const token = bytesToHex(bytes);
  if (token.length !== INVITE_TOKEN_HEX_LENGTH) {
    throw new Error('Génération du jeton d’invitation échouée.');
  }
  return token;
}

export function isInviteToken(value: string): boolean {
  return /^[0-9a-f]{64}$/i.test(value.trim());
}

export async function generateConversationId(): Promise<string> {
  // UUID v4 via expo-crypto
  return Crypto.randomUUID();
}
