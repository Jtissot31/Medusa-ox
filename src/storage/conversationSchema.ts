import type * as SQLite from 'expo-sqlite';

import { generateFunnyContactName } from '../conversations/displayName';

/** Conversation schema version (ox_meta.schema_version). Messages: see messageSchema. */
export const CONVERSATION_SCHEMA_VERSION = 5;

export async function migrateConversationSchema(
  db: SQLite.SQLiteDatabase,
): Promise<void> {
  const versionRow = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM ox_meta WHERE key = 'conversation_schema_version'",
  );
  const legacyRow = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM ox_meta WHERE key = 'schema_version'",
  );
  let version = Number(versionRow?.value ?? legacyRow?.value ?? '0');

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS ox_conversations (
      id TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('dm', 'group')),
      title TEXT,
      display_name TEXT,
      created_at INTEGER NOT NULL,
      ephemeral_timer_sec INTEGER
    );

    CREATE TABLE IF NOT EXISTS ox_members (
      conversation_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      ed25519_pk TEXT NOT NULL,
      x25519_pk TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
      PRIMARY KEY (conversation_id, fingerprint),
      FOREIGN KEY (conversation_id) REFERENCES ox_conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ox_invites (
      token TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('dm', 'group')),
      conversation_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'revoked')),
      payload_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      direction TEXT NOT NULL CHECK (direction IN ('outbound', 'inbound')),
      FOREIGN KEY (conversation_id) REFERENCES ox_conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ox_sender_keys (
      conversation_id TEXT NOT NULL,
      owner_fingerprint TEXT NOT NULL,
      chain_key_hex TEXT NOT NULL,
      message_number INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (conversation_id, owner_fingerprint),
      FOREIGN KEY (conversation_id) REFERENCES ox_conversations(id) ON DELETE CASCADE
    );
  `);

  if (version < 5) {
    try {
      await db.execAsync('ALTER TABLE ox_conversations ADD COLUMN display_name TEXT');
    } catch {
      // Column may already exist on fresh installs with updated CREATE TABLE.
    }
    const rows = await db.getAllAsync<{ id: string }>(
      "SELECT id FROM ox_conversations WHERE kind = 'dm' AND (display_name IS NULL OR display_name = '')",
    );
    for (const row of rows) {
      await db.runAsync('UPDATE ox_conversations SET display_name = ? WHERE id = ?', [
        generateFunnyContactName(),
        row.id,
      ]);
    }
    version = 5;
  }

  await db.runAsync(
    "INSERT OR REPLACE INTO ox_meta (key, value) VALUES ('conversation_schema_version', ?)",
    [String(CONVERSATION_SCHEMA_VERSION)],
  );

  await db.runAsync(
    "INSERT OR REPLACE INTO ox_meta (key, value) VALUES ('schema_version', ?)",
    [String(CONVERSATION_SCHEMA_VERSION)],
  );
}
