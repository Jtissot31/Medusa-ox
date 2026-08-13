/**
 * Outbound metadata stripping before encryption.
 *
 * Platform honesty:
 * - Images: expo-image-manipulator re-encode strips EXIF (GPS, device, timestamps).
 * - Videos: best-effort ISO BMFF box filter removes udta/meta/gps-ish atoms under
 *   moov; we do NOT re-encode frames (no ffmpeg in Expo Go). Residual vendor atoms
 *   may remain — document as a native gap.
 * - PDF: Info dict key scrub (same approach as inbound).
 * - DOCX: cannot purge core.xml / macros without ZIP — rename only + note.
 * - TXT: strip UTF-8 BOM; no other props.
 * - Always rename to random UUID v4 (+ safe extension from magic bytes).
 */

import * as Crypto from 'expo-crypto';
import { File as ExpoFile, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { InteractionManager, Platform } from 'react-native';

import { base64ToBytes, wipeBytes } from '../../crypto/bytes';
import type { MediaKind } from '../../vault/mediaTypes';
import { scrubPdfInfoDict } from '../security/safeMediaDecoder';
import {
  detectMediaFormat,
  formatToKind,
  formatToMime,
  validateMediaBytes,
  type DetectedMediaFormat,
} from '../security/mediaValidator';

export type StrippedMedia = {
  bytes: Uint8Array;
  kind: MediaKind;
  mimeType: string;
  format: DetectedMediaFormat;
  /** Random UUID filename with extension derived from magic bytes. */
  filename: string;
  notesFr: string[];
};

function afterInteractions(): Promise<void> {
  return new Promise((resolve) => {
    InteractionManager.runAfterInteractions(() => resolve());
  });
}

function yieldChunk(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function randomUuidV4(): Promise<string> {
  // expo-crypto UUID is RFC4122 v4 when available.
  if (typeof Crypto.randomUUID === 'function') {
    return Crypto.randomUUID();
  }
  const bytes = await Crypto.getRandomBytesAsync(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function extensionFor(format: DetectedMediaFormat): string {
  switch (format) {
    case 'jpeg':
      return 'jpg';
    case 'png':
      return 'png';
    case 'gif':
      return 'gif';
    case 'webp':
      return 'webp';
    case 'mp4':
      return 'mp4';
    case 'pdf':
      return 'pdf';
    case 'docx':
      return 'docx';
    case 'txt':
      return 'txt';
    default:
      return 'bin';
  }
}

async function writeTemp(bytes: Uint8Array, ext: string): Promise<string> {
  if (Platform.OS === 'web') {
    const copy = bytes.slice();
    const blob = new Blob([
      copy.buffer.slice(
        copy.byteOffset,
        copy.byteOffset + copy.byteLength,
      ) as ArrayBuffer,
    ]);
    return URL.createObjectURL(blob);
  }
  const file = new ExpoFile(Paths.cache, `ox-strip-${Date.now().toString(36)}.${ext}`);
  if (!file.exists) {
    file.create();
  }
  file.write(bytes);
  return file.uri;
}

async function stripImageExif(bytes: Uint8Array, format: DetectedMediaFormat): Promise<Uint8Array> {
  await afterInteractions();
  const srcUri = await writeTemp(
    bytes,
    format === 'png' ? 'png' : format === 'webp' ? 'webp' : 'jpg',
  );
  const result = await ImageManipulator.manipulateAsync(srcUri, [], {
    compress: 0.92,
    format:
      format === 'png'
        ? ImageManipulator.SaveFormat.PNG
        : ImageManipulator.SaveFormat.JPEG,
    base64: true,
  });
  if (srcUri.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(srcUri);
    } catch {
      /* ignore */
    }
  }
  if (!result.base64) {
    throw new Error('Échec du nettoyage EXIF.');
  }
  return base64ToBytes(result.base64);
}

/**
 * Best-effort MP4/QuickTime metadata strip: drop `udta`, top-level `meta`,
 * and free-form GPS-ish boxes while copying other atoms.
 * Does not re-encode media samples — codec config / some vendor atoms may remain.
 */
export function stripMp4ContainerMetadata(input: Uint8Array): {
  bytes: Uint8Array;
  removed: string[];
} {
  const removed: string[] = [];
  const DROP = new Set(['udta', 'meta', '©xyz', 'gps ', 'GPS ', 'uuid']);

  const outParts: Uint8Array[] = [];
  let offset = 0;

  const readBox = (
    buf: Uint8Array,
    start: number,
    end: number,
  ): { size: number; type: string; header: number; contentStart: number } | null => {
    if (start + 8 > end) {
      return null;
    }
    const size32 =
      ((buf[start]! << 24) |
        (buf[start + 1]! << 16) |
        (buf[start + 2]! << 8) |
        buf[start + 3]!) >>>
      0;
    const type = String.fromCharCode(
      buf[start + 4]!,
      buf[start + 5]!,
      buf[start + 6]!,
      buf[start + 7]!,
    );
    let header = 8;
    let size = size32;
    if (size32 === 1) {
      if (start + 16 > end) {
        return null;
      }
      // 64-bit size — only support values fitting in 32-bit for safety
      const high =
        ((buf[start + 8]! << 24) |
          (buf[start + 9]! << 16) |
          (buf[start + 10]! << 8) |
          buf[start + 11]!) >>>
        0;
      const low =
        ((buf[start + 12]! << 24) |
          (buf[start + 13]! << 16) |
          (buf[start + 14]! << 8) |
          buf[start + 15]!) >>>
        0;
      if (high !== 0) {
        return null;
      }
      size = low;
      header = 16;
    } else if (size32 === 0) {
      size = end - start;
    }
    if (size < header || start + size > end) {
      return null;
    }
    return { size, type, header, contentStart: start + header };
  };

  const processContainer = (
    buf: Uint8Array,
    start: number,
    end: number,
    containerType: string | null,
  ): Uint8Array => {
    const children: Uint8Array[] = [];
    let pos = start;
    while (pos < end) {
      const box = readBox(buf, pos, end);
      if (!box) {
        children.push(buf.subarray(pos, end));
        break;
      }
      const boxEnd = pos + box.size;
      const shouldDrop =
        DROP.has(box.type) &&
        (box.type !== 'meta' || containerType === 'moov' || containerType === null);

      if (shouldDrop) {
        removed.push(box.type);
        pos = boxEnd;
        continue;
      }

      if (box.type === 'moov' || box.type === 'trak' || box.type === 'mdia' || box.type === 'minf') {
        const rebuilt = processContainer(buf, box.contentStart, boxEnd, box.type);
        const header = buf.subarray(pos, box.contentStart);
        const size = header.byteLength + rebuilt.byteLength;
        const sized = new Uint8Array(size);
        sized.set(header, 0);
        sized[0] = (size >>> 24) & 0xff;
        sized[1] = (size >>> 16) & 0xff;
        sized[2] = (size >>> 8) & 0xff;
        sized[3] = size & 0xff;
        sized.set(rebuilt, header.byteLength);
        children.push(sized);
      } else {
        children.push(buf.subarray(pos, boxEnd));
      }
      pos = boxEnd;
    }
    const total = children.reduce((n, c) => n + c.byteLength, 0);
    const merged = new Uint8Array(total);
    let o = 0;
    for (const c of children) {
      merged.set(c, o);
      o += c.byteLength;
    }
    return merged;
  };

  // Top-level walk
  while (offset < input.byteLength) {
    const box = readBox(input, offset, input.byteLength);
    if (!box) {
      outParts.push(input.subarray(offset));
      break;
    }
    const boxEnd = offset + box.size;
    if (DROP.has(box.type)) {
      removed.push(box.type);
      offset = boxEnd;
      continue;
    }
    if (box.type === 'moov') {
      const rebuilt = processContainer(input, box.contentStart, boxEnd, 'moov');
      const header = input.subarray(offset, box.contentStart);
      const size = header.byteLength + rebuilt.byteLength;
      const sized = new Uint8Array(size);
      sized.set(header, 0);
      sized[0] = (size >>> 24) & 0xff;
      sized[1] = (size >>> 16) & 0xff;
      sized[2] = (size >>> 8) & 0xff;
      sized[3] = size & 0xff;
      sized.set(rebuilt, header.byteLength);
      outParts.push(sized);
    } else {
      outParts.push(input.subarray(offset, boxEnd));
    }
    offset = boxEnd;
  }

  const total = outParts.reduce((n, c) => n + c.byteLength, 0);
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const p of outParts) {
    bytes.set(p, o);
    o += p.byteLength;
  }
  return { bytes, removed };
}

function stripTxt(bytes: Uint8Array): Uint8Array {
  // Drop UTF-8 BOM only.
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return bytes.slice(3);
  }
  return bytes.slice();
}

/**
 * Clean media bytes for outbound hermetic transfer.
 * Runs heavy work after interactions and yields between stages.
 */
export async function stripMediaMetadata(
  input: Uint8Array,
  claimedKind?: MediaKind | null,
): Promise<StrippedMedia> {
  await afterInteractions();
  const gate = validateMediaBytes(input, claimedKind ?? null);
  if (!gate.ok) {
    throw new Error(gate.reason);
  }

  const notesFr: string[] = [];
  let cleaned: Uint8Array;

  if (gate.kind === 'image') {
    cleaned = await stripImageExif(input, gate.format);
    notesFr.push('EXIF purgé via ré-encodage ImageManipulator.');
  } else if (gate.format === 'mp4') {
    await yieldChunk();
    const { bytes, removed } = stripMp4ContainerMetadata(input);
    cleaned = bytes;
    if (removed.length > 0) {
      notesFr.push(`Atomes MP4 retirés: ${[...new Set(removed)].join(', ')}.`);
    } else {
      notesFr.push('Aucun atome udta/meta/gps détecté (remux best-effort).');
    }
    notesFr.push(
      'Limitation: pas de ré-encodage vidéo natif — certains atomes vendeur peuvent rester.',
    );
  } else if (gate.format === 'pdf') {
    cleaned = scrubPdfInfoDict(input);
    notesFr.push('Dictionnaire Info PDF nettoyé (best-effort).');
  } else if (gate.format === 'docx') {
    cleaned = input.slice();
    notesFr.push(
      'DOCX: impossible de purger author/macros sans ZIP/OOXML — renommage UUID uniquement.',
    );
  } else if (gate.format === 'txt') {
    cleaned = stripTxt(input);
    notesFr.push('BOM UTF-8 retiré si présent.');
  } else {
    cleaned = input.slice();
    notesFr.push('Nettoyage limité pour ce format.');
  }

  await yieldChunk();
  const uuid = await randomUuidV4();
  const filename = `${uuid}.${extensionFor(gate.format)}`;

  // Re-validate cleaned bytes (image re-encode may change magic jpeg/png).
  const again = validateMediaBytes(cleaned, formatToKind(detectMediaFormat(cleaned)));
  if (!again.ok) {
    wipeBytes(cleaned);
    throw new Error(`Média invalide après nettoyage: ${again.reason}`);
  }

  return {
    bytes: cleaned,
    kind: again.kind,
    mimeType: formatToMime(again.format),
    format: again.format,
    filename,
    notesFr,
  };
}
