/**
 * Coffre (Vault) media import pipeline — universal entry.
 *
 * Steps (VaultImportDispatcher — sanitize always ON, fail-closed on residue):
 * 1. Magic-byte route → IMAGE | VIDEO | AUDIO | DOCUMENT_OR_TECH
 * 2. Type sanitization + forensic assert
 * 3. scanMediaMetadata — residual markers on plaintext (in RAM)
 * 4. AES-256-GCM encrypt at rest (mediaVault.addItem / mediaCrypto)
 * 5. secureWipe source temp paths + wipe plaintext buffers
 *
 * Limits (honest — see sanitize/*):
 * - Images: ImageManipulator re-encode (pixels → fresh container).
 * - Videos: ISO BMFF atom remux only; residual atoms → Forensic failure (no ffmpeg).
 * - Audio: WAV RIFF rebuild + MP3 ID3 strip + M4A atom remux; Ogg refuse (no demuxer).
 * - Documents: PDF Info scrub, OOXML docProps drop, STL/G-code/STEP identity purge.
 * - Secure wipe: random+zeros overwrite then unlink — not true flash sector erase.
 */

import { getMediaVault } from './mediaVault';
import type { AddMediaInput, MediaVaultItem } from './mediaTypes';

export type VaultImportProgress = {
  phase: 'strip' | 'encrypt' | 'done';
  ratio: number;
};

export type VaultImportResult = {
  item: MediaVaultItem;
  notesFr: string[];
};

/**
 * Import raw picker/camera bytes into the vault via VaultImportDispatcher.
 * Prefer this over calling addItem directly from UI.
 * Metadata strip is always applied (no opt-out).
 */
export async function importMediaToVault(
  input: AddMediaInput,
  onProgress?: (p: VaultImportProgress) => void,
): Promise<VaultImportResult> {
  onProgress?.({ phase: 'strip', ratio: 0.1 });
  const result = await getMediaVault().addItem(input);
  onProgress?.({ phase: 'done', ratio: 1 });
  return result;
}
