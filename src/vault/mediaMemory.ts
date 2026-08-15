/**
 * Coffre médias en mémoire / localStorage (Expo Go, web).
 * Blobs chiffrés — jamais en clair sur disque.
 * Folders are metadata-only (not encrypted).
 */
import type { MediaKind, MediaVaultItem, MetadataFlag, VaultFolder } from './mediaTypes';

export type MemoryMediaRow = {
  id: string;
  kind: MediaKind;
  mimeType: string;
  filename: string | null;
  createdAt: number;
  sizeBytes: number;
  ciphertextHex: string;
  nonceHex: string;
  metadataResidueCount: number;
  metadataFlags: MetadataFlag[];
  scannedAt: number | null;
  folderId: string | null;
};

const STORAGE_KEY = 'ox.media.vault.v1';
const FOLDERS_STORAGE_KEY = 'ox.media.vault.folders.v1';

const rows = new Map<string, MemoryMediaRow>();
const folders = new Map<string, VaultFolder>();

function normalizeFlags(raw: unknown): MetadataFlag[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((f): f is MetadataFlag => typeof f === 'string');
}

function persistWeb(): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const payload = JSON.stringify(Array.from(rows.values()));
    localStorage.setItem(STORAGE_KEY, payload);
  } catch {
    // Quota / mode privé — mémoire seulement.
  }
}

function persistFoldersWeb(): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(
      FOLDERS_STORAGE_KEY,
      JSON.stringify(Array.from(folders.values())),
    );
  } catch {
    // ignore
  }
}

function hydrateWeb(): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as Array<Partial<MemoryMediaRow> & { id: string }>;
    rows.clear();
    for (const row of parsed) {
      rows.set(row.id, {
        id: row.id,
        kind: (row.kind as MediaKind) ?? 'file',
        mimeType: row.mimeType ?? 'application/octet-stream',
        filename: row.filename ?? null,
        createdAt: row.createdAt ?? Date.now(),
        sizeBytes: row.sizeBytes ?? 0,
        ciphertextHex: row.ciphertextHex ?? '',
        nonceHex: row.nonceHex ?? '',
        metadataResidueCount: row.metadataResidueCount ?? 0,
        metadataFlags: normalizeFlags(row.metadataFlags),
        scannedAt: row.scannedAt ?? null,
        folderId: row.folderId ?? null,
      });
    }
  } catch {
    // Corrompu — repartir vide.
  }
}

function hydrateFoldersWeb(): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as Array<Partial<VaultFolder> & { id: string }>;
    folders.clear();
    for (const folder of parsed) {
      if (!folder.id || typeof folder.name !== 'string') {
        continue;
      }
      folders.set(folder.id, {
        id: folder.id,
        name: folder.name,
        parentId: folder.parentId ?? null,
        createdAt: folder.createdAt ?? Date.now(),
      });
    }
  } catch {
    // Corrompu — dossiers vides.
  }
}

let hydrated = false;

function ensureHydrated(): void {
  if (!hydrated) {
    hydrateWeb();
    hydrateFoldersWeb();
    hydrated = true;
  }
}

export const memoryMediaStore = {
  listRows(): MemoryMediaRow[] {
    ensureHydrated();
    return Array.from(rows.values()).sort((a, b) => b.createdAt - a.createdAt);
  },

  getRow(id: string): MemoryMediaRow | null {
    ensureHydrated();
    return rows.get(id) ?? null;
  },

  upsertRow(row: MemoryMediaRow): void {
    ensureHydrated();
    rows.set(row.id, { ...row });
    persistWeb();
  },

  deleteRow(id: string): void {
    ensureHydrated();
    rows.delete(id);
    persistWeb();
  },

  listFolders(): VaultFolder[] {
    ensureHydrated();
    return Array.from(folders.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }),
    );
  },

  getFolder(id: string): VaultFolder | null {
    ensureHydrated();
    return folders.get(id) ?? null;
  },

  upsertFolder(folder: VaultFolder): void {
    ensureHydrated();
    folders.set(folder.id, { ...folder });
    persistFoldersWeb();
  },

  deleteFolder(id: string): void {
    ensureHydrated();
    folders.delete(id);
    persistFoldersWeb();
  },

  clearAll(): void {
    rows.clear();
    folders.clear();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(FOLDERS_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  },
};

export function memoryRowToItem(row: MemoryMediaRow): MediaVaultItem {
  return {
    id: row.id,
    kind: row.kind,
    mimeType: row.mimeType,
    filename: row.filename,
    createdAt: row.createdAt,
    sizeBytes: row.sizeBytes,
    metadataResidueCount: row.metadataResidueCount,
    metadataFlags: row.metadataFlags,
    scannedAt: row.scannedAt,
    folderId: row.folderId ?? null,
  };
}
