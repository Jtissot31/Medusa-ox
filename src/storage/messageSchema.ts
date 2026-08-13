import type * as SQLite from 'expo-sqlite';

/** Bump with conversation schema when adding message tables. */
export const MESSAGE_SCHEMA_VERSION = 5;

export async function migrateMessageSchema(
  db: SQLite.SQLiteDatabase,
): Promise<void> {
  const versionRow = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM ox_meta WHERE key = 'message_schema_version'",
  );
  let version = Number(versionRow?.value ?? '0');

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS ox_messages (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL,
      sender_fingerprint TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
      read_at INTEGER,
      erase_at INTEGER,
      delivery_status TEXT CHECK (delivery_status IN ('pending', 'sent', 'delivered')),
      FOREIGN KEY (conversation_id) REFERENCES ox_conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ox_messages_conv
      ON ox_messages (conversation_id, created_at);
  `);

  if (version < 5) {
    try {
      await db.execAsync(
        "ALTER TABLE ox_messages ADD COLUMN delivery_status TEXT CHECK (delivery_status IN ('pending', 'sent', 'delivered'))",
      );
    } catch {
      // Column may already exist on fresh installs with updated CREATE TABLE.
    }
    await db.runAsync(
      "UPDATE ox_messages SET delivery_status = 'sent' WHERE direction = 'outbound' AND delivery_status IS NULL",
    );
    await db.runAsync(
      'UPDATE ox_messages SET read_at = NULL WHERE direction = ? AND read_at IS NOT NULL',
      ['outbound'],
    );
    version = 5;
  }

  await db.runAsync(
    "INSERT OR REPLACE INTO ox_meta (key, value) VALUES ('message_schema_version', ?)",
    [String(MESSAGE_SCHEMA_VERSION)],
  );
}
