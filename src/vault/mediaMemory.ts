/**
 * Coffre médias en mémoire / localStorage (Expo Go, web).
 * Blobs chiffrés — jamais en clair sur disque.
 */
import type { MediaKind, MediaVaultItem } from './mediaTypes';

export type MemoryMediaRow = {
  id: string;
  kind: MediaKind;
  mimeType: string;
  filename: string | null;
  createdAt: number;
  sizeBytes: number;
  ciphertextHex: string;
  nonceHex: string;
};

const STORAGE_KEY = 'ox.media.vault.v1';

const rows = new Map<string, MemoryMediaRow>();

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

function hydrateWeb(): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as MemoryMediaRow[];
    rows.clear();
    for (const row of parsed) {
      rows.set(row.id, row);
    }
  } catch {
    // Corrompu — repartir vide.
  }
}

let hydrated = false;

function ensureHydrated(): void {
  if (!hydrated) {
    hydrateWeb();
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

  clearAll(): void {
    rows.clear();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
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
  };
}
