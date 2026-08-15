/** Médias locaux chiffrés — zéro upload serveur. */

export type MediaKind = 'image' | 'video' | 'audio' | 'file';

/** Residual metadata markers detectable after strip (stored on vault item meta). */
export type MetadataFlag =
  | 'exif_app1'
  | 'gps_ifd'
  | 'xmp'
  | 'iptc'
  | 'png_exif'
  | 'mp4_udta'
  | 'mp4_meta'
  | 'mp4_xyz'
  | 'mp4_gps'
  | 'pdf_info'
  | 'audio_id3'
  | 'audio_tags';

/**
 * Folder metadata only (not encrypted). Membership of sealed media is via
 * `MediaVaultItem.folderId` — ciphertext blobs stay untouched.
 */
export type VaultFolder = {
  id: string;
  name: string;
  /** null = root of the Fichiers library. */
  parentId: string | null;
  createdAt: number;
};

export type MediaVaultItem = {
  id: string;
  kind: MediaKind;
  mimeType: string;
  filename: string | null;
  createdAt: number;
  sizeBytes: number;
  /** Distinct residual metadata marker types still present after strip. */
  metadataResidueCount: number;
  metadataFlags: MetadataFlag[];
  /** Epoch ms of last in-memory scan; null if never scanned (legacy rows). */
  scannedAt: number | null;
  /** Folder membership for Fichiers browser; null = root. */
  folderId: string | null;
};

export type AddMediaInput = {
  kind: MediaKind;
  mimeType: string;
  filename: string | null;
  /** Raw picker/camera bytes — wiped after sanitize+encrypt inside addItem. */
  bytes: Uint8Array;
  /** Picker/camera cache URIs to secureWipe after ingest (best-effort mobile FS). */
  sourceUris?: string[];
  /** Place new item in this folder (Fichiers library); null/omit = root. */
  folderId?: string | null;
};

/** Result of vault import: ciphertext row + French strip notes (limits / what was purged). */
export type AddMediaResult = {
  item: MediaVaultItem;
  notesFr: string[];
};

export type DecryptedMedia = {
  item: MediaVaultItem;
  bytes: Uint8Array;
};

export type MediaVaultStats = {
  count: number;
  totalBytes: number;
  /** Sum of per-item residue marker counts. */
  metadataResidueTotal: number;
  /** Items with residueCount > 0. */
  itemsWithResidue: number;
};

export type EncryptedBlob = {
  ciphertext: Uint8Array;
  nonceHex: string;
};
