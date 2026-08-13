import * as Crypto from 'expo-crypto';
import type * as SQLite from 'expo-sqlite';

import type { VaultBackend } from '../conversations/repository';
import { bytesToHex, hexToBytes } from '../crypto/bytes';

import {
  clearMediaVaultKeyCache,
  decryptMediaBytes,
  encryptMediaBytes,
} from './mediaCrypto';
import { memoryMediaStore, memoryRowToItem } from './mediaMemory';
import { migrateMediaVaultSchema } from './mediaSchema';
import type {
  AddMediaInput,
  DecryptedMedia,
  MediaVaultItem,
  MediaVaultStats,
} from './mediaTypes';

export type MediaVaultRepository = {
  backend: VaultBackend;
  listItems(): Promise<MediaVaultItem[]>;
  getItem(id: string): Promise<MediaVaultItem | null>;
  addItem(input: AddMediaInput): Promise<MediaVaultItem>;
  deleteItem(id: string): Promise<void>;
  decryptItem(id: string): Promise<DecryptedMedia | null>;
  stats(): Promise<MediaVaultStats>;
};

let activeRepo: MediaVaultRepository | null = null;

/** Cache URI déchiffrées en mémoire — effacé au verrouillage. */
const previewUriCache = new Map<string, string>();

export function clearMediaVaultPreviewCache(): void {
  for (const uri of previewUriCache.values()) {
    if (uri.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(uri);
      } catch {
        // ignore
      }
    }
  }
  previewUriCache.clear();
  clearMediaVaultKeyCache();
}

export function getMediaVault(): MediaVaultRepository {
  if (!activeRepo) {
    activeRepo = createMemoryRepo();
  }
  return activeRepo;
}

export async function initSqlMediaVault(
  db: SQLite.SQLiteDatabase,
): Promise<MediaVaultRepository> {
  await migrateMediaVaultSchema(db);
  activeRepo = createSqlRepo(db);
  return activeRepo;
}

export function initMemoryMediaVault(): MediaVaultRepository {
  activeRepo = createMemoryRepo();
  return activeRepo;
}

function rowToItem(row: {
  id: string;
  kind: string;
  mime_type: string;
  filename: string | null;
  created_at: number;
  size_bytes: number;
}): MediaVaultItem {
  return {
    id: row.id,
    kind: row.kind as MediaVaultItem['kind'],
    mimeType: row.mime_type,
    filename: row.filename,
    createdAt: row.created_at,
    sizeBytes: row.size_bytes,
  };
}

function createMemoryRepo(): MediaVaultRepository {
  return {
    backend: 'memory',
    async listItems() {
      return memoryMediaStore.listRows().map(memoryRowToItem);
    },
    async getItem(id) {
      const row = memoryMediaStore.getRow(id);
      return row ? memoryRowToItem(row) : null;
    },
    async addItem(input) {
      const id = bytesToHex(await Crypto.getRandomBytesAsync(16));
      const sealed = await encryptMediaBytes(input.bytes);
      const row = {
        id,
        kind: input.kind,
        mimeType: input.mimeType,
        filename: input.filename,
        createdAt: Date.now(),
        sizeBytes: input.bytes.byteLength,
        ciphertextHex: bytesToHex(sealed.ciphertext),
        nonceHex: sealed.nonceHex,
      };
      memoryMediaStore.upsertRow(row);
      previewUriCache.delete(id);
      return memoryRowToItem(row);
    },
    async deleteItem(id) {
      memoryMediaStore.deleteRow(id);
      previewUriCache.delete(id);
    },
    async decryptItem(id) {
      const row = memoryMediaStore.getRow(id);
      if (!row) {
        return null;
      }
      const bytes = await decryptMediaBytes(hexToBytes(row.ciphertextHex), row.nonceHex);
      return { item: memoryRowToItem(row), bytes };
    },
    async stats() {
      const items = memoryMediaStore.listRows();
      return {
        count: items.length,
        totalBytes: items.reduce((sum, row) => sum + row.sizeBytes, 0),
      };
    },
  };
}

function createSqlRepo(db: SQLite.SQLiteDatabase): MediaVaultRepository {
  return {
    backend: 'sqlcipher',
    async listItems() {
      const rows = await db.getAllAsync<{
        id: string;
        kind: string;
        mime_type: string;
        filename: string | null;
        created_at: number;
        size_bytes: number;
      }>(
        `SELECT id, kind, mime_type, filename, created_at, size_bytes
         FROM ox_media_vault
         ORDER BY created_at DESC`,
      );
      return rows.map(rowToItem);
    },
    async getItem(id) {
      const row = await db.getFirstAsync<{
        id: string;
        kind: string;
        mime_type: string;
        filename: string | null;
        created_at: number;
        size_bytes: number;
      }>(
        `SELECT id, kind, mime_type, filename, created_at, size_bytes
         FROM ox_media_vault WHERE id = ?`,
        [id],
      );
      return row ? rowToItem(row) : null;
    },
    async addItem(input) {
      const id = bytesToHex(await Crypto.getRandomBytesAsync(16));
      const sealed = await encryptMediaBytes(input.bytes);
      const createdAt = Date.now();
      await db.runAsync(
        `INSERT INTO ox_media_vault
         (id, kind, mime_type, filename, created_at, size_bytes, ciphertext, nonce)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.kind,
          input.mimeType,
          input.filename,
          createdAt,
          input.bytes.byteLength,
          sealed.ciphertext,
          sealed.nonceHex,
        ],
      );
      previewUriCache.delete(id);
      return {
        id,
        kind: input.kind,
        mimeType: input.mimeType,
        filename: input.filename,
        createdAt,
        sizeBytes: input.bytes.byteLength,
      };
    },
    async deleteItem(id) {
      await db.runAsync('DELETE FROM ox_media_vault WHERE id = ?', [id]);
      previewUriCache.delete(id);
    },
    async decryptItem(id) {
      const row = await db.getFirstAsync<{
        id: string;
        kind: string;
        mime_type: string;
        filename: string | null;
        created_at: number;
        size_bytes: number;
        ciphertext: Uint8Array;
        nonce: string;
      }>(
        `SELECT id, kind, mime_type, filename, created_at, size_bytes, ciphertext, nonce
         FROM ox_media_vault WHERE id = ?`,
        [id],
      );
      if (!row) {
        return null;
      }
      const ciphertext =
        row.ciphertext instanceof Uint8Array
          ? row.ciphertext
          : new Uint8Array(row.ciphertext as ArrayLike<number>);
      const bytes = await decryptMediaBytes(ciphertext, row.nonce);
      return { item: rowToItem(row), bytes };
    },
    async stats() {
      const row = await db.getFirstAsync<{ count: number; total: number | null }>(
        'SELECT COUNT(*) AS count, SUM(size_bytes) AS total FROM ox_media_vault',
      );
      return {
        count: row?.count ?? 0,
        totalBytes: row?.total ?? 0,
      };
    },
  };
}

export function cachePreviewUri(id: string, uri: string): void {
  previewUriCache.set(id, uri);
}

export function getCachedPreviewUri(id: string): string | undefined {
  return previewUriCache.get(id);
}
