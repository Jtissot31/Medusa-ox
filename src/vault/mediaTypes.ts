/** Médias locaux chiffrés — zéro upload serveur. */

export type MediaKind = 'image' | 'video' | 'file';

export type MediaVaultItem = {
  id: string;
  kind: MediaKind;
  mimeType: string;
  filename: string | null;
  createdAt: number;
  sizeBytes: number;
};

export type AddMediaInput = {
  kind: MediaKind;
  mimeType: string;
  filename: string | null;
  bytes: Uint8Array;
};

export type DecryptedMedia = {
  item: MediaVaultItem;
  bytes: Uint8Array;
};

export type MediaVaultStats = {
  count: number;
  totalBytes: number;
};

export type EncryptedBlob = {
  ciphertext: Uint8Array;
  nonceHex: string;
};
