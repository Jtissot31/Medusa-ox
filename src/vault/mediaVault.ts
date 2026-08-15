import * as Crypto from 'expo-crypto';
import { File as ExpoFile } from 'expo-file-system';
import type * as SQLite from 'expo-sqlite';

import type { VaultBackend } from '../conversations/repository';
import { bytesToHex, hexToBytes, wipeBytes } from '../crypto/bytes';
import {
  scanMediaMetadata,
  type MetadataScanResult,
} from '../services/media/metadataStripper';

import { VaultImportDispatcher } from './import/VaultImportDispatcher';
import {
  clearMediaVaultKeyCache,
  decryptMediaBytes,
  encryptMediaBytes,
} from './mediaCrypto';
import { memoryMediaStore, memoryRowToItem } from './mediaMemory';
import { migrateMediaVaultSchema } from './mediaSchema';
import type {
  AddMediaInput,
  AddMediaResult,
  DecryptedMedia,
  MediaVaultItem,
  MediaVaultStats,
  MetadataFlag,
  VaultFolder,
} from './mediaTypes';
export type MediaVaultRepository = {
  backend: VaultBackend;
  listItems(): Promise<MediaVaultItem[]>;
  getItem(id: string): Promise<MediaVaultItem | null>;
  /**
   * Always sanitize via VaultImportDispatcher → scan residue → AES-GCM at rest.
   * Plaintext buffers are wiped; only ciphertext + scan meta are stored.
   */
  addItem(input: AddMediaInput): Promise<AddMediaResult>;
  /**
   * Re-seal plaintext into an existing row (same id). Used for re-clean / crop save.
   * Returns null if the id is missing. Wipes input.bytes.
   */
  replaceItem(id: string, input: AddMediaInput): Promise<AddMediaResult | null>;
  deleteItem(id: string): Promise<void>;
  decryptItem(id: string): Promise<DecryptedMedia | null>;
  /**
   * Decrypt briefly in RAM, scan residual metadata, persist scan meta, wipe plaintext.
   */
  rescanItemMetadata(id: string): Promise<MediaVaultItem | null>;
  /**
   * Persist a scan already performed in RAM (e.g. progressive Analyser UI).
   * Does not decrypt again.
   */
  applyMetadataScan(
    id: string,
    scan: MetadataScanResult,
  ): Promise<MediaVaultItem | null>;
  stats(): Promise<MediaVaultStats>;
  /** Folder metadata for Fichiers library (not encrypted). */
  listFolders(): Promise<VaultFolder[]>;
  createFolder(name: string, parentId: string | null): Promise<VaultFolder>;
};

function parseFlagsJson(raw: string | null | undefined): MetadataFlag[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((f): f is MetadataFlag => typeof f === 'string');
  } catch {
    return [];
  }
}

/**
 * VaultImportDispatcher (sanitize always ON, fail-closed) → scan → encrypt → wipe.
 * Shared by memory and SQLCipher backends. Magic bytes decide kind — not picker MIME.
 */
async function sealStrippedMedia(input: AddMediaInput): Promise<{
  kind: MediaVaultItem['kind'];
  mimeType: string;
  filename: string;
  sizeBytes: number;
  ciphertext: Uint8Array;
  nonceHex: string;
  notesFr: string[];
  metadataResidueCount: number;
  metadataFlags: MetadataFlag[];
  scannedAt: number;
}> {
  const prepared = await VaultImportDispatcher.dispatch({
    bytes: input.bytes,
    claimedKind: input.kind,
    sourceUris: input.sourceUris,
  });

  try {
    // Scan plaintext in memory before encrypt (never leave cleartext on disk).
    const scan = scanMediaMetadata(prepared.bytes);
    const sealed = await encryptMediaBytes(prepared.bytes);
    return {
      kind: prepared.kind,
      mimeType: prepared.mimeType,
      filename: prepared.filename,
      sizeBytes: prepared.bytes.byteLength,
      ciphertext: sealed.ciphertext,
      nonceHex: sealed.nonceHex,
      notesFr: prepared.notesFr,
      metadataResidueCount: scan.residueCount,
      metadataFlags: scan.flags,
      scannedAt: scan.scannedAt,
    };
  } finally {
    wipeBytes(prepared.bytes);
  }
}

function computeStats(
  items: Array<{ sizeBytes: number; metadataResidueCount: number }>,
): MediaVaultStats {
  return {
    count: items.length,
    totalBytes: items.reduce((sum, row) => sum + row.sizeBytes, 0),
    metadataResidueTotal: items.reduce((sum, row) => sum + row.metadataResidueCount, 0),
    itemsWithResidue: items.filter((row) => row.metadataResidueCount > 0).length,
  };
}

let activeRepo: MediaVaultRepository | null = null;

/** Cache URI déchiffrées en mémoire — effacé au verrouillage. */
const previewUriCache = new Map<string, string>();

function revokePreviewUri(uri: string): void {
  if (uri.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(uri);
    } catch {
      // ignore
    }
    return;
  }
  if (uri.includes('vault-')) {
    // Native ephemeral decrypt cache for video viewer — purge on lock/replace.
    try {
      const file = new ExpoFile(uri);
      if (file.exists) {
        file.delete();
      }
    } catch {
      // ignore
    }
  }
}

function evictPreviewUri(id: string): void {
  const uri = previewUriCache.get(id);
  if (uri) {
    revokePreviewUri(uri);
    previewUriCache.delete(id);
  }
}

export function clearMediaVaultPreviewCache(): void {
  for (const uri of previewUriCache.values()) {
    revokePreviewUri(uri);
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

type SqlVaultRow = {
  id: string;
  kind: string;
  mime_type: string;
  filename: string | null;
  created_at: number;
  size_bytes: number;
  metadata_residue_count?: number | null;
  metadata_flags?: string | null;
  scanned_at?: number | null;
  folder_id?: string | null;
};

type SqlFolderRow = {
  id: string;
  name: string;
  parent_id: string | null;
  created_at: number;
};

function rowToItem(row: SqlVaultRow): MediaVaultItem {
  return {
    id: row.id,
    kind: row.kind as MediaVaultItem['kind'],
    mimeType: row.mime_type,
    filename: row.filename,
    createdAt: row.created_at,
    sizeBytes: row.size_bytes,
    metadataResidueCount: row.metadata_residue_count ?? 0,
    metadataFlags: parseFlagsJson(row.metadata_flags),
    scannedAt: row.scanned_at ?? null,
    folderId: row.folder_id ?? null,
  };
}

function folderRowToFolder(row: SqlFolderRow): VaultFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id ?? null,
    createdAt: row.created_at,
  };
}

function normalizeFolderName(name: string): string {
  return name.trim().replace(/[/\\]/g, '').slice(0, 120);
}

const SELECT_META_COLS =
  'id, kind, mime_type, filename, created_at, size_bytes, metadata_residue_count, metadata_flags, scanned_at, folder_id';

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
      const sealed = await sealStrippedMedia(input);
      const folderId = input.folderId ?? null;
      const row = {
        id,
        kind: sealed.kind,
        mimeType: sealed.mimeType,
        filename: sealed.filename,
        createdAt: Date.now(),
        sizeBytes: sealed.sizeBytes,
        ciphertextHex: bytesToHex(sealed.ciphertext),
        nonceHex: sealed.nonceHex,
        metadataResidueCount: sealed.metadataResidueCount,
        metadataFlags: sealed.metadataFlags,
        scannedAt: sealed.scannedAt,
        folderId,
      };
      memoryMediaStore.upsertRow(row);
      evictPreviewUri(id);
      return {
        item: memoryRowToItem(row),
        notesFr: sealed.notesFr,
      };
    },
    async replaceItem(id, input) {
      const existing = memoryMediaStore.getRow(id);
      if (!existing) {
        wipeBytes(input.bytes);
        return null;
      }
      const sealed = await sealStrippedMedia(input);
      const row = {
        id,
        kind: sealed.kind,
        mimeType: sealed.mimeType,
        filename: sealed.filename,
        createdAt: existing.createdAt,
        sizeBytes: sealed.sizeBytes,
        ciphertextHex: bytesToHex(sealed.ciphertext),
        nonceHex: sealed.nonceHex,
        metadataResidueCount: sealed.metadataResidueCount,
        metadataFlags: sealed.metadataFlags,
        scannedAt: sealed.scannedAt,
        folderId: input.folderId !== undefined ? input.folderId : existing.folderId,
      };
      memoryMediaStore.upsertRow(row);
      evictPreviewUri(id);
      return {
        item: memoryRowToItem(row),
        notesFr: sealed.notesFr,
      };
    },
    async deleteItem(id) {
      memoryMediaStore.deleteRow(id);
      evictPreviewUri(id);
    },
    async decryptItem(id) {
      const row = memoryMediaStore.getRow(id);
      if (!row) {
        return null;
      }
      const bytes = await decryptMediaBytes(hexToBytes(row.ciphertextHex), row.nonceHex);
      return { item: memoryRowToItem(row), bytes };
    },
    async rescanItemMetadata(id) {
      const row = memoryMediaStore.getRow(id);
      if (!row) {
        return null;
      }
      const bytes = await decryptMediaBytes(hexToBytes(row.ciphertextHex), row.nonceHex);
      try {
        const scan = scanMediaMetadata(bytes);
        const updated = {
          ...row,
          metadataResidueCount: scan.residueCount,
          metadataFlags: scan.flags,
          scannedAt: scan.scannedAt,
        };
        memoryMediaStore.upsertRow(updated);
        return memoryRowToItem(updated);
      } finally {
        wipeBytes(bytes);
      }
    },
    async applyMetadataScan(id, scan) {
      const row = memoryMediaStore.getRow(id);
      if (!row) {
        return null;
      }
      const updated = {
        ...row,
        metadataResidueCount: scan.residueCount,
        metadataFlags: scan.flags,
        scannedAt: scan.scannedAt,
      };
      memoryMediaStore.upsertRow(updated);
      return memoryRowToItem(updated);
    },
    async stats() {
      return computeStats(memoryMediaStore.listRows());
    },
    async listFolders() {
      return memoryMediaStore.listFolders();
    },
    async createFolder(name, parentId) {
      const trimmed = normalizeFolderName(name);
      if (!trimmed) {
        throw new Error('Nom de dossier invalide.');
      }
      if (parentId && !memoryMediaStore.getFolder(parentId)) {
        throw new Error('Dossier parent introuvable.');
      }
      const siblingClash = memoryMediaStore
        .listFolders()
        .some(
          (f) =>
            f.parentId === parentId &&
            f.name.localeCompare(trimmed, 'fr', { sensitivity: 'base' }) === 0,
        );
      if (siblingClash) {
        throw new Error('Un dossier porte déjà ce nom ici.');
      }
      const folder: VaultFolder = {
        id: bytesToHex(await Crypto.getRandomBytesAsync(16)),
        name: trimmed,
        parentId,
        createdAt: Date.now(),
      };
      memoryMediaStore.upsertFolder(folder);
      return folder;
    },
  };
}

function createSqlRepo(db: SQLite.SQLiteDatabase): MediaVaultRepository {
  return {
    backend: 'sqlcipher',
    async listItems() {
      const rows = await db.getAllAsync<SqlVaultRow>(
        `SELECT ${SELECT_META_COLS}
         FROM ox_media_vault
         ORDER BY created_at DESC`,
      );
      return rows.map(rowToItem);
    },
    async getItem(id) {
      const row = await db.getFirstAsync<SqlVaultRow>(
        `SELECT ${SELECT_META_COLS}
         FROM ox_media_vault WHERE id = ?`,
        [id],
      );
      return row ? rowToItem(row) : null;
    },
    async addItem(input) {
      const id = bytesToHex(await Crypto.getRandomBytesAsync(16));
      const sealed = await sealStrippedMedia(input);
      const createdAt = Date.now();
      const folderId = input.folderId ?? null;
      await db.runAsync(
        `INSERT INTO ox_media_vault
         (id, kind, mime_type, filename, created_at, size_bytes, ciphertext, nonce,
          metadata_residue_count, metadata_flags, scanned_at, folder_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          sealed.kind,
          sealed.mimeType,
          sealed.filename,
          createdAt,
          sealed.sizeBytes,
          sealed.ciphertext,
          sealed.nonceHex,
          sealed.metadataResidueCount,
          JSON.stringify(sealed.metadataFlags),
          sealed.scannedAt,
          folderId,
        ],
      );
      evictPreviewUri(id);
      return {
        item: {
          id,
          kind: sealed.kind,
          mimeType: sealed.mimeType,
          filename: sealed.filename,
          createdAt,
          sizeBytes: sealed.sizeBytes,
          metadataResidueCount: sealed.metadataResidueCount,
          metadataFlags: sealed.metadataFlags,
          scannedAt: sealed.scannedAt,
          folderId,
        },
        notesFr: sealed.notesFr,
      };
    },
    async replaceItem(id, input) {
      const existing = await db.getFirstAsync<SqlVaultRow>(
        `SELECT ${SELECT_META_COLS} FROM ox_media_vault WHERE id = ?`,
        [id],
      );
      if (!existing) {
        wipeBytes(input.bytes);
        return null;
      }
      const sealed = await sealStrippedMedia(input);
      const folderId =
        input.folderId !== undefined ? input.folderId : (existing.folder_id ?? null);
      await db.runAsync(
        `UPDATE ox_media_vault
         SET kind = ?, mime_type = ?, filename = ?, size_bytes = ?,
             ciphertext = ?, nonce = ?,
             metadata_residue_count = ?, metadata_flags = ?, scanned_at = ?,
             folder_id = ?
         WHERE id = ?`,
        [
          sealed.kind,
          sealed.mimeType,
          sealed.filename,
          sealed.sizeBytes,
          sealed.ciphertext,
          sealed.nonceHex,
          sealed.metadataResidueCount,
          JSON.stringify(sealed.metadataFlags),
          sealed.scannedAt,
          folderId,
          id,
        ],
      );
      evictPreviewUri(id);
      return {
        item: {
          id,
          kind: sealed.kind,
          mimeType: sealed.mimeType,
          filename: sealed.filename,
          createdAt: existing.created_at,
          sizeBytes: sealed.sizeBytes,
          metadataResidueCount: sealed.metadataResidueCount,
          metadataFlags: sealed.metadataFlags,
          scannedAt: sealed.scannedAt,
          folderId,
        },
        notesFr: sealed.notesFr,
      };
    },
    async deleteItem(id) {
      await db.runAsync('DELETE FROM ox_media_vault WHERE id = ?', [id]);
      evictPreviewUri(id);
    },
    async decryptItem(id) {
      const row = await db.getFirstAsync<
        SqlVaultRow & { ciphertext: Uint8Array; nonce: string }
      >(
        `SELECT ${SELECT_META_COLS}, ciphertext, nonce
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
    async rescanItemMetadata(id) {
      const row = await db.getFirstAsync<{
        ciphertext: Uint8Array;
        nonce: string;
      }>('SELECT ciphertext, nonce FROM ox_media_vault WHERE id = ?', [id]);
      if (!row) {
        return null;
      }
      const ciphertext =
        row.ciphertext instanceof Uint8Array
          ? row.ciphertext
          : new Uint8Array(row.ciphertext as ArrayLike<number>);
      const bytes = await decryptMediaBytes(ciphertext, row.nonce);
      try {
        const scan = scanMediaMetadata(bytes);
        await db.runAsync(
          `UPDATE ox_media_vault
           SET metadata_residue_count = ?, metadata_flags = ?, scanned_at = ?
           WHERE id = ?`,
          [scan.residueCount, JSON.stringify(scan.flags), scan.scannedAt, id],
        );
        const updated = await db.getFirstAsync<SqlVaultRow>(
          `SELECT ${SELECT_META_COLS} FROM ox_media_vault WHERE id = ?`,
          [id],
        );
        return updated ? rowToItem(updated) : null;
      } finally {
        wipeBytes(bytes);
      }
    },
    async applyMetadataScan(id, scan) {
      const existing = await db.getFirstAsync<SqlVaultRow>(
        `SELECT ${SELECT_META_COLS} FROM ox_media_vault WHERE id = ?`,
        [id],
      );
      if (!existing) {
        return null;
      }
      await db.runAsync(
        `UPDATE ox_media_vault
         SET metadata_residue_count = ?, metadata_flags = ?, scanned_at = ?
         WHERE id = ?`,
        [scan.residueCount, JSON.stringify(scan.flags), scan.scannedAt, id],
      );
      const updated = await db.getFirstAsync<SqlVaultRow>(
        `SELECT ${SELECT_META_COLS} FROM ox_media_vault WHERE id = ?`,
        [id],
      );
      return updated ? rowToItem(updated) : null;
    },
    async stats() {
      const rows = await db.getAllAsync<{
        size_bytes: number;
        metadata_residue_count: number | null;
      }>('SELECT size_bytes, metadata_residue_count FROM ox_media_vault');
      return computeStats(
        rows.map((r) => ({
          sizeBytes: r.size_bytes,
          metadataResidueCount: r.metadata_residue_count ?? 0,
        })),
      );
    },
    async listFolders() {
      const rows = await db.getAllAsync<SqlFolderRow>(
        `SELECT id, name, parent_id, created_at
         FROM ox_media_folders
         ORDER BY name COLLATE NOCASE ASC`,
      );
      return rows.map(folderRowToFolder);
    },
    async createFolder(name, parentId) {
      const trimmed = normalizeFolderName(name);
      if (!trimmed) {
        throw new Error('Nom de dossier invalide.');
      }
      if (parentId) {
        const parent = await db.getFirstAsync<{ id: string }>(
          'SELECT id FROM ox_media_folders WHERE id = ?',
          [parentId],
        );
        if (!parent) {
          throw new Error('Dossier parent introuvable.');
        }
      }
      const clash = await db.getFirstAsync<{ id: string }>(
        parentId
          ? `SELECT id FROM ox_media_folders
             WHERE parent_id = ? AND name = ? COLLATE NOCASE`
          : `SELECT id FROM ox_media_folders
             WHERE parent_id IS NULL AND name = ? COLLATE NOCASE`,
        parentId ? [parentId, trimmed] : [trimmed],
      );
      if (clash) {
        throw new Error('Un dossier porte déjà ce nom ici.');
      }
      const id = bytesToHex(await Crypto.getRandomBytesAsync(16));
      const createdAt = Date.now();
      await db.runAsync(
        `INSERT INTO ox_media_folders (id, name, parent_id, created_at)
         VALUES (?, ?, ?, ?)`,
        [id, trimmed, parentId, createdAt],
      );
      return { id, name: trimmed, parentId, createdAt };
    },
  };
}

export function cachePreviewUri(id: string, uri: string): void {
  previewUriCache.set(id, uri);
}

export function getCachedPreviewUri(id: string): string | undefined {
  return previewUriCache.get(id);
}
