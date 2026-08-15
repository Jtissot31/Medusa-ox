/**
 * Forced re-render sanitize for inbound media display.
 *
 * Honest RN/Expo limits:
 * - Images: re-encode via expo-image-manipulator (decode→pixels→JPEG/PNG) strips
 *   most EXIF and polyglot payloads that rely on trailing garbage after EOI.
 * - Videos: no safe full re-encode in Expo Go; we validate magic + size only.
 * - PDF: strip Info dict strings best-effort; no full PDF renderer sandbox.
 * - DOCX: macros live in ZIP parts — without a ZIP/OOXML engine we cannot remove
 *   vbaProject.bin; we refuse to auto-open and only expose validated bytes.
 * - Memory wipe: wipeBytes() zeros JS ArrayBuffers we own. React Native / Hermes
 *   does not give NX / mlock / secure enclave RAM — GC copies and native image
 *   caches may retain pixels until process pressure. Best-effort only.
 */

import { File as ExpoFile, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { Platform } from 'react-native';

import { base64ToBytes, wipeBytes } from '../../crypto/bytes';
import type { MediaKind } from '../../vault/mediaTypes';

import {
  validateMediaBytes,
  type DetectedMediaFormat,
} from './mediaValidator';

export type SafeDecodedMedia = {
  kind: MediaKind;
  mimeType: string;
  format: DetectedMediaFormat;
  /** Display bytes (sanitized when possible). Caller must wipe. */
  bytes: Uint8Array;
  /** Temporary file URI for Image/Video components (cache). */
  displayUri: string | null;
  /** True when we could not fully neutralize the format (show warning). */
  limitedSanitization: boolean;
  limitationNoteFr: string | null;
};

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function writeTempBytes(
  bytes: Uint8Array,
  ext: string,
): Promise<string> {
  const name = `ox-safe-${Date.now().toString(36)}.${ext}`;
  if (Platform.OS === 'web') {
    const mime =
      ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'png'
          ? 'image/png'
          : ext === 'mp4'
            ? 'video/mp4'
            : 'application/octet-stream';
    const copy = bytes.slice();
    const blob = new Blob(
      [copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer],
      { type: mime },
    );
    return URL.createObjectURL(blob);
  }
  const file = new ExpoFile(Paths.cache, name);
  if (!file.exists) {
    file.create();
  }
  file.write(bytes);
  return file.uri;
}

async function sanitizeImage(
  bytes: Uint8Array,
  format: DetectedMediaFormat,
): Promise<{ bytes: Uint8Array; uri: string }> {
  await yieldToUi();
  const srcExt =
    format === 'png' ? 'png' : format === 'webp' ? 'webp' : 'jpg';
  const srcUri = await writeTempBytes(bytes, srcExt);

  // Re-encode through native decode path — strips EXIF / container metadata.
  const result = await ImageManipulator.manipulateAsync(
    srcUri,
    [],
    {
      compress: 0.92,
      format:
        format === 'png'
          ? ImageManipulator.SaveFormat.PNG
          : ImageManipulator.SaveFormat.JPEG,
      base64: true,
    },
  );

  if (!result.base64) {
    throw new Error('Ré-encodage image impossible.');
  }
  const out = base64ToBytes(result.base64);
  return { bytes: out, uri: result.uri || srcUri };
}

/** Best-effort PDF Info dictionary scrub (not a full PDF parser). */
export function scrubPdfInfoDict(bytes: Uint8Array): Uint8Array {
  let text: string;
  try {
    text = new TextDecoder('latin1').decode(bytes);
  } catch {
    return bytes;
  }
  const keys = [
    '/Author',
    '/Creator',
    '/Producer',
    '/CreationDate',
    '/ModDate',
    '/Title',
    '/Subject',
    '/Keywords',
  ];
  let next = text;
  for (const key of keys) {
    // Match /Author (....) or /Author <hex>
    const re = new RegExp(
      `${key.replace('/', '\\/')}\\s*(\\([^)]*\\)|<[^>]*>)`,
      'g',
    );
    next = next.replace(re, `${key}()`);
  }
  if (next === text) {
    return bytes;
  }
  const out = new TextEncoder().encode(next);
  // TextEncoder is UTF-8; for binary PDF prefer latin1 round-trip:
  const latin = new Uint8Array(next.length);
  for (let i = 0; i < next.length; i += 1) {
    latin[i] = next.charCodeAt(i) & 0xff;
  }
  wipeBytes(out);
  return latin;
}

/**
 * Decode + sanitize inbound plaintext media for display.
 * Always validates magic bytes first.
 */
export async function decodeMediaSafely(
  bytes: Uint8Array,
  claimedKind?: MediaKind | null,
): Promise<SafeDecodedMedia> {
  const gate = validateMediaBytes(bytes, claimedKind);
  if (!gate.ok) {
    throw new Error(gate.reason);
  }

  if (gate.kind === 'image') {
    const sanitized = await sanitizeImage(bytes, gate.format);
    return {
      kind: 'image',
      mimeType: gate.mimeType,
      format: gate.format,
      bytes: sanitized.bytes,
      displayUri: sanitized.uri,
      limitedSanitization: false,
      limitationNoteFr: null,
    };
  }

  if (gate.format === 'pdf') {
    const scrubbed = scrubPdfInfoDict(bytes);
    const uri = await writeTempBytes(scrubbed, 'pdf');
    return {
      kind: 'file',
      mimeType: 'application/pdf',
      format: 'pdf',
      bytes: scrubbed,
      displayUri: uri,
      limitedSanitization: true,
      limitationNoteFr:
        'PDF : métadonnées Info purgées au mieux ; pas de sandbox native contre JS/actions PDF.',
    };
  }

  if (gate.format === 'docx') {
    // Do not inflate / execute — expose bytes only with strong warning.
    return {
      kind: 'file',
      mimeType: gate.mimeType,
      format: 'docx',
      bytes: bytes.slice(),
      displayUri: null,
      limitedSanitization: true,
      limitationNoteFr:
        'DOCX : macros (vbaProject) non neutralisables sans moteur ZIP/OOXML — ouverture refusée dans l’app.',
    };
  }

  if (gate.format === 'txt') {
    const uri = await writeTempBytes(bytes, 'txt');
    return {
      kind: 'file',
      mimeType: 'text/plain',
      format: 'txt',
      bytes: bytes.slice(),
      displayUri: uri,
      limitedSanitization: false,
      limitationNoteFr: null,
    };
  }

  // Video / audio / other: validate only — no atom rewrite on receive (done on send).
  const ext =
    gate.format === 'mp4'
      ? 'mp4'
      : gate.format === 'm4a'
        ? 'm4a'
        : gate.format === 'wav'
          ? 'wav'
          : gate.format === 'mp3'
            ? 'mp3'
            : gate.format === 'ogg'
              ? 'ogg'
              : 'bin';
  const uri = await writeTempBytes(bytes, ext);
  return {
    kind: gate.kind,
    mimeType: gate.mimeType,
    format: gate.format,
    bytes: bytes.slice(),
    displayUri: uri,
    limitedSanitization: gate.kind === 'video' || gate.kind === 'audio',
    limitationNoteFr:
      gate.kind === 'video'
        ? 'Vidéo : pas de ré-encodage forcé à la réception (limitation Expo/JS).'
        : gate.kind === 'audio'
          ? 'Audio : validation magique uniquement — métadonnées conteneur non purgées à la réception.'
          : null,
  };
}

/** Wipe decoded buffers + revoke blob URLs when the viewer dismisses. */
export function disposeSafeMedia(media: SafeDecodedMedia | null): void {
  if (!media) {
    return;
  }
  wipeBytes(media.bytes);
  if (media.displayUri?.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(media.displayUri);
    } catch {
      /* ignore */
    }
  }
}
