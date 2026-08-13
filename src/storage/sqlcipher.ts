import Constants from 'expo-constants';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import { openVaultDatabase } from '../services/database/dbManager';
import { assertWrapKeyHex, getOrCreateDbWrapKey } from './dbKey';

export type EncryptedDb =
  | { ok: true; db: SQLite.SQLiteDatabase; schemaVersion: number }
  | { ok: false; reason: 'web' | 'expo-go' | 'error'; message: string };

/**
 * SQLCipher via expo-sqlite (`useSQLCipher: true` in app.json).
 *
 * Requires a native binary: `npx expo prebuild` then `npx expo run:android|ios`.
 * Not available in Expo Go. Not available on web.
 *
 * Opens the main vault profile (main_database.db or legacy medusa-ox.db).
 * Prefer `openVaultDatabase` when selecting main vs decoy explicitly.
 */
export async function openEncryptedDb(): Promise<EncryptedDb> {
  if (Platform.OS === 'web') {
    return {
      ok: false,
      reason: 'web',
      message: 'SQLCipher n’est pas disponible sur le web.',
    };
  }

  if (Constants.appOwnership === 'expo') {
    return {
      ok: false,
      reason: 'expo-go',
      message:
        'SQLCipher exige un build natif (npx expo prebuild && npx expo run:android|ios). Expo Go utilise SQLite non chiffré — refusé.',
    };
  }

  try {
    const wrapKey = await getOrCreateDbWrapKey();
    assertWrapKeyHex(wrapKey);
    return openVaultDatabase('main', wrapKey);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: 'error', message };
  }
}

export async function closeEncryptedDb(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.closeAsync();
}
