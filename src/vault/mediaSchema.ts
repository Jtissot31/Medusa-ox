import type * as SQLite from 'expo-sqlite';

export const MEDIA_VAULT_SCHEMA_VERSION = 4;

export async function migrateMediaVaultSchema(db: SQLite.SQLiteDatabase): Promise<void> {
  const versionRow = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM ox_meta WHERE key = 'media_vault_schema_version'",
  );
  let version = Number(versionRow?.value ?? '0');

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS ox_media_vault (
      id TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
      mime_type TEXT NOT NULL,
      filename TEXT,
      created_at INTEGER NOT NULL,
      size_bytes INTEGER NOT NULL,
      ciphertext BLOB NOT NULL,
      nonce TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ox_media_vault_created
      ON ox_media_vault (created_at DESC);
  `);

  if (version < 1) {
    version = 1;
  }

  if (version < 2) {
    // Recreate to widen CHECK (image|video → image|video|file) on existing DBs.
    await db.execAsync(`
      CREATE TABLE ox_media_vault_v2 (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
        mime_type TEXT NOT NULL,
        filename TEXT,
        created_at INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        ciphertext BLOB NOT NULL,
        nonce TEXT NOT NULL
      );

      INSERT INTO ox_media_vault_v2
        (id, kind, mime_type, filename, created_at, size_bytes, ciphertext, nonce)
      SELECT id, kind, mime_type, filename, created_at, size_bytes, ciphertext, nonce
        FROM ox_media_vault;

      DROP TABLE ox_media_vault;
      ALTER TABLE ox_media_vault_v2 RENAME TO ox_media_vault;

      CREATE INDEX IF NOT EXISTS idx_ox_media_vault_created
        ON ox_media_vault (created_at DESC);
    `);
    version = 2;
  }

  if (version < 3) {
    // Residual metadata scan results (item meta — not plaintext on disk).
    await db.execAsync(`
      ALTER TABLE ox_media_vault ADD COLUMN metadata_residue_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE ox_media_vault ADD COLUMN metadata_flags TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE ox_media_vault ADD COLUMN scanned_at INTEGER;
    `);
    version = 3;
  }

  if (version < 4) {
    // Fichiers library: folder metadata + optional folder_id on sealed items.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS ox_media_folders (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        parent_id TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ox_media_folders_parent
        ON ox_media_folders (parent_id);

      ALTER TABLE ox_media_vault ADD COLUMN folder_id TEXT;

      CREATE INDEX IF NOT EXISTS idx_ox_media_vault_folder
        ON ox_media_vault (folder_id);
    `);
    version = 4;
  }

  await db.runAsync(
    "INSERT OR REPLACE INTO ox_meta (key, value) VALUES ('media_vault_schema_version', ?)",
    [String(MEDIA_VAULT_SCHEMA_VERSION)],
  );
}
