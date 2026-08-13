/**
 * SQLCipher profile switcher — main vs decoy databases.
 * Decoy DB has zero cross-references with main; first open seeds fake chats.
 *
 * Web / Expo Go: returns EncryptedDb failure (callers use memory repos).
 */
import Constants from 'expo-constants';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import { networkFingerprint } from '../../crypto/fingerprint';
import type { Conversation } from '../../conversations/types';
import type { ChatMessage } from '../../messages/types';
import { assertWrapKeyHex } from '../../storage/dbKey';
import type { EncryptedDb } from '../../storage/sqlcipher';

export type VaultProfile = 'main' | 'decoy';

export const MAIN_DATABASE_FILE = 'main_database.db';
export const DECOY_DATABASE_FILE = 'decoy_database.db';
/** Pre-duress-feature installs. */
export const LEGACY_MAIN_DATABASE_FILE = 'medusa-ox.db';

const DECOY_SEEDED_META = 'decoy_seeded_v1';

let activeProfile: VaultProfile | null = null;
let activeDb: SQLite.SQLiteDatabase | null = null;

export function getVaultProfile(): VaultProfile | null {
  return activeProfile;
}

export function resetVaultProfile(): void {
  activeProfile = null;
}

export function getActiveVaultDb(): SQLite.SQLiteDatabase | null {
  return activeDb;
}

async function migrateSchema(db: SQLite.SQLiteDatabase): Promise<number> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS ox_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
  await db.runAsync(
    "INSERT OR IGNORE INTO ox_meta (key, value) VALUES ('schema_version', '1')",
  );
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM ox_meta WHERE key = ?',
    ['schema_version'],
  );
  return Number(row?.value ?? '0');
}

async function databaseExists(name: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }
  try {
    const { File } = await import('expo-file-system');
    const dir = SQLite.defaultDatabaseDirectory;
    if (!dir) {
      return false;
    }
    const file = new File(dir, name);
    return Boolean(file.exists);
  } catch {
    return false;
  }
}

async function resolveMainDatabaseName(): Promise<string> {
  const hasMain = await databaseExists(MAIN_DATABASE_FILE);
  if (hasMain) {
    return MAIN_DATABASE_FILE;
  }
  const hasLegacy = await databaseExists(LEGACY_MAIN_DATABASE_FILE);
  if (hasLegacy) {
    return LEGACY_MAIN_DATABASE_FILE;
  }
  return MAIN_DATABASE_FILE;
}

async function openWithKey(
  name: string,
  wrapKeyHex: string,
): Promise<EncryptedDb> {
  assertWrapKeyHex(wrapKeyHex);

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
    const db = await SQLite.openDatabaseAsync(name);
    await db.execAsync(`PRAGMA key = "x'${wrapKeyHex}'"`);
    try {
      await db.execAsync('PRAGMA cipher_memory_security = ON');
    } catch {
      // Optional pragma.
    }
    await db.execAsync('PRAGMA foreign_keys = ON');
    await db.execAsync('PRAGMA journal_mode = WAL');
    const schemaVersion = await migrateSchema(db);
    return { ok: true, db, schemaVersion };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: 'error', message };
  }
}

/**
 * Open main or decoy SQLCipher DB. Closes any previously active handle first.
 */
export async function openVaultDatabase(
  profile: VaultProfile,
  wrapKeyHex: string,
): Promise<EncryptedDb> {
  await closeActiveVaultDatabase();

  const name =
    profile === 'decoy'
      ? DECOY_DATABASE_FILE
      : await resolveMainDatabaseName();

  const result = await openWithKey(name, wrapKeyHex);
  if (result.ok) {
    activeDb = result.db;
    activeProfile = profile;
  } else {
    activeDb = null;
    activeProfile = null;
  }
  return result;
}

export async function closeActiveVaultDatabase(): Promise<void> {
  if (activeDb) {
    try {
      await activeDb.closeAsync();
    } catch {
      // ignore
    }
  }
  activeDb = null;
}

async function deleteDbBestEffort(name: string): Promise<void> {
  try {
    await SQLite.deleteDatabaseAsync(name);
  } catch {
    // ignore missing
  }
}

/**
 * Wipe main + decoy + legacy DB files (and best-effort sidecars via delete).
 */
export async function destroyAllVaultDatabases(): Promise<void> {
  await closeActiveVaultDatabase();
  activeProfile = null;

  if (Platform.OS === 'web') {
    return;
  }

  const names = [
    MAIN_DATABASE_FILE,
    DECOY_DATABASE_FILE,
    LEGACY_MAIN_DATABASE_FILE,
  ];

  for (const name of names) {
    try {
      const db = await SQLite.openDatabaseAsync(name);
      try {
        await db.execAsync(
          "PRAGMA key = \"x'0000000000000000000000000000000000000000000000000000000000000000'\"",
        );
      } catch {
        // ignore wrong-key / cipher errors
      }
      try {
        await db.closeAsync();
      } catch {
        // ignore
      }
    } catch {
      // ignore
    }
    await deleteDbBestEffort(name);
  }
}

function fakePeerFingerprint(label: string): string {
  const bytes = new TextEncoder().encode(`decoy:${label}:medusa-ox`);
  const padded = new Uint8Array(32);
  for (let i = 0; i < padded.length; i += 1) {
    padded[i] = bytes[i % bytes.length]! ^ (i * 17 + 41);
  }
  return networkFingerprint(padded);
}

/**
 * Seed 2–3 harmless fake conversations the first time the decoy DB is opened.
 * Call after conversation/message schema migrations.
 */
export async function seedDecoyContentIfNeeded(
  db: SQLite.SQLiteDatabase,
  myFingerprint: string,
): Promise<void> {
  const seeded = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM ox_meta WHERE key = ?',
    [DECOY_SEEDED_META],
  );
  if (seeded?.value === '1') {
    return;
  }

  const { migrateConversationSchema } = await import(
    '../../storage/conversationSchema'
  );
  const { migrateMessageSchema } = await import('../../storage/messageSchema');
  await migrateConversationSchema(db);
  await migrateMessageSchema(db);

  const now = Date.now();
  const notesFp = fakePeerFingerprint('notes');
  const marketFp = fakePeerFingerprint('market');
  const tipsFp = fakePeerFingerprint('tips');

  const selfMember = {
    fingerprint: myFingerprint,
    ed25519PublicKeyHex: '00'.repeat(32),
    x25519PublicKeyHex: '00'.repeat(32),
    role: 'owner' as const,
  };

  const conversations: Conversation[] = [
    {
      id: 'decoy-notes-local',
      kind: 'dm',
      title: null,
      displayName: 'Notes personnelles',
      createdAt: now - 86_400_000 * 4,
      ephemeralTimerSec: null,
      members: [
        selfMember,
        {
          fingerprint: notesFp,
          ed25519PublicKeyHex: '11'.repeat(32),
          x25519PublicKeyHex: '11'.repeat(32),
          role: 'member',
        },
      ],
    },
    {
      id: 'decoy-courses',
      kind: 'dm',
      title: null,
      displayName: 'Liste de courses',
      createdAt: now - 86_400_000 * 2,
      ephemeralTimerSec: null,
      members: [
        selfMember,
        {
          fingerprint: marketFp,
          ed25519PublicKeyHex: '22'.repeat(32),
          x25519PublicKeyHex: '22'.repeat(32),
          role: 'member',
        },
      ],
    },
    {
      id: 'decoy-tips',
      kind: 'dm',
      title: null,
      displayName: 'Rappels budget',
      createdAt: now - 86_400_000,
      ephemeralTimerSec: null,
      members: [
        selfMember,
        {
          fingerprint: tipsFp,
          ed25519PublicKeyHex: '33'.repeat(32),
          x25519PublicKeyHex: '33'.repeat(32),
          role: 'member',
        },
      ],
    },
  ];

  for (const c of conversations) {
    await db.runAsync(
      `INSERT OR REPLACE INTO ox_conversations
        (id, kind, title, display_name, created_at, ephemeral_timer_sec)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [c.id, c.kind, c.title, c.displayName, c.createdAt, c.ephemeralTimerSec],
    );
    for (const m of c.members) {
      await db.runAsync(
        `INSERT OR REPLACE INTO ox_members
          (conversation_id, fingerprint, ed25519_pk, x25519_pk, role)
         VALUES (?, ?, ?, ?, ?)`,
        [
          c.id,
          m.fingerprint,
          m.ed25519PublicKeyHex,
          m.x25519PublicKeyHex,
          m.role,
        ],
      );
    }
  }

  const messages: ChatMessage[] = [
    {
      id: 'decoy-msg-1',
      conversationId: 'decoy-notes-local',
      senderFingerprint: myFingerprint,
      body: 'Penser à exporter le relevé du mois.',
      createdAt: now - 86_400_000 * 3,
      direction: 'outbound',
      readAt: null,
      eraseAt: null,
      deliveryStatus: 'delivered',
    },
    {
      id: 'decoy-msg-2',
      conversationId: 'decoy-notes-local',
      senderFingerprint: notesFp,
      body: 'OK — rappel ajouté pour dimanche.',
      createdAt: now - 86_400_000 * 3 + 120_000,
      direction: 'inbound',
      readAt: now - 86_400_000 * 2,
      eraseAt: null,
      deliveryStatus: null,
    },
    {
      id: 'decoy-msg-3',
      conversationId: 'decoy-courses',
      senderFingerprint: myFingerprint,
      body: 'Lait, pain, café, fruits.',
      createdAt: now - 86_400_000,
      direction: 'outbound',
      readAt: null,
      eraseAt: null,
      deliveryStatus: 'delivered',
    },
    {
      id: 'decoy-msg-4',
      conversationId: 'decoy-tips',
      senderFingerprint: tipsFp,
      body: 'Objectif épargne : 10 % des revenus ce mois-ci.',
      createdAt: now - 40_000_000,
      direction: 'inbound',
      readAt: now - 39_000_000,
      eraseAt: null,
      deliveryStatus: null,
    },
    {
      id: 'decoy-msg-5',
      conversationId: 'decoy-tips',
      senderFingerprint: myFingerprint,
      body: 'Noté, merci.',
      createdAt: now - 38_000_000,
      direction: 'outbound',
      readAt: null,
      eraseAt: null,
      deliveryStatus: 'sent',
    },
  ];

  for (const msg of messages) {
    await db.runAsync(
      `INSERT OR REPLACE INTO ox_messages
        (id, conversation_id, sender_fingerprint, body, created_at, direction, read_at, erase_at, delivery_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        msg.id,
        msg.conversationId,
        msg.senderFingerprint,
        msg.body,
        msg.createdAt,
        msg.direction,
        msg.readAt,
        msg.eraseAt,
        msg.deliveryStatus,
      ],
    );
  }

  await db.runAsync(
    'INSERT OR REPLACE INTO ox_meta (key, value) VALUES (?, ?)',
    [DECOY_SEEDED_META, '1'],
  );
}
