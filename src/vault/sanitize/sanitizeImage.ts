/**
 * Image sanitization: decode → re-encode fresh container (ImageManipulator).
 * Eradicates EXIF / ICC / MakerNotes / embedded thumbnails carried in APP segments.
 */

import { File as ExpoFile, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { Platform } from 'react-native';

import { base64ToBytes, wipeBytes } from '../../crypto/bytes';
import type { VaultDetectedFormat } from '../import/detectMediaKind';
import { assertMediaForensicallyClean, FORENSIC_MEDIA_FAIL } from './assertClean';
import { secureWipePath } from './secureWipe';

export type SanitizeImageResult = {
  bytes: Uint8Array;
  format: 'jpeg' | 'png';
  mimeType: string;
  notesFr: string[];
};

async function writeTemp(
  bytes: Uint8Array,
  ext: string,
): Promise<{ uri: string; owned: boolean }> {
  if (Platform.OS === 'web') {
    const copy = bytes.slice();
    const blob = new Blob([
      copy.buffer.slice(
        copy.byteOffset,
        copy.byteOffset + copy.byteLength,
      ) as ArrayBuffer,
    ]);
    return { uri: URL.createObjectURL(blob), owned: true };
  }
  const file = new ExpoFile(Paths.cache, `ox-vault-img-${Date.now().toString(36)}.${ext}`);
  if (!file.exists) {
    file.create();
  }
  file.write(bytes);
  return { uri: file.uri, owned: true };
}

export async function sanitizeImage(
  input: Uint8Array,
  format: VaultDetectedFormat,
): Promise<SanitizeImageResult> {
  if (format !== 'jpeg' && format !== 'png' && format !== 'webp' && format !== 'gif') {
    throw new Error(FORENSIC_MEDIA_FAIL);
  }

  const srcExt =
    format === 'png' ? 'png' : format === 'webp' ? 'webp' : format === 'gif' ? 'gif' : 'jpg';
  const temp = await writeTemp(input, srcExt);
  let manipulatorUri: string | undefined;

  try {
    // GIF/WebP → JPEG re-encode (ImageManipulator has no GIF out; strips animation + meta).
    const saveFormat =
      format === 'png'
        ? ImageManipulator.SaveFormat.PNG
        : ImageManipulator.SaveFormat.JPEG;

    const result = await ImageManipulator.manipulateAsync(temp.uri, [], {
      compress: 0.92,
      format: saveFormat,
      base64: true,
    });
    manipulatorUri = result.uri;

    if (!result.base64) {
      throw new Error('Échec du ré-encodage image — bibliothèque ImageManipulator.');
    }

    const cleaned = base64ToBytes(result.base64);
    try {
      assertMediaForensicallyClean(cleaned);
    } catch {
      wipeBytes(cleaned);
      throw new Error(FORENSIC_MEDIA_FAIL);
    }

    const outFormat = saveFormat === ImageManipulator.SaveFormat.PNG ? 'png' : 'jpeg';
    return {
      bytes: cleaned,
      format: outFormat,
      mimeType: outFormat === 'png' ? 'image/png' : 'image/jpeg',
      notesFr: [
        'Image: décodage pixels + ré-encodage conteneur neuf (EXIF/ICC/MakerNotes purgés).',
      ],
    };
  } finally {
    if (temp.owned) {
      await secureWipePath(temp.uri).catch(() => {
        /* best-effort temp purge — do not leak path */
      });
    }
    if (
      manipulatorUri &&
      !manipulatorUri.startsWith('blob:') &&
      !manipulatorUri.startsWith('data:')
    ) {
      await secureWipePath(manipulatorUri).catch(() => {
        /* ignore */
      });
    } else if (manipulatorUri?.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(manipulatorUri);
      } catch {
        /* ignore */
      }
    }
  }
}
