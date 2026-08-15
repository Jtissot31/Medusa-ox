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
import type { MediaKind, MetadataFlag } from '../../vault/mediaTypes';
import { scrubPdfInfoDict } from '../security/safeMediaDecoder';
import {
  detectMediaFormat,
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

export type { MetadataFlag };

export type MetadataScanFinding = {
  flag: MetadataFlag;
  labelFr: string;
};

export type MetadataScanResult = {
  /** Number of distinct residual marker types found. */
  residueCount: number;
  flags: MetadataFlag[];
  findings: MetadataScanFinding[];
  scannedAt: number;
};

export const METADATA_FLAG_LABELS_FR: Record<MetadataFlag, string> = {
  exif_app1: 'Segment EXIF (APP1)',
  gps_ifd: 'GPS (IFD EXIF)',
  xmp: 'Métadonnées XMP',
  iptc: 'IPTC (APP13 Photoshop)',
  png_exif: 'Chunk PNG eXIf',
  mp4_udta: 'Atome MP4 udta',
  mp4_meta: 'Atome MP4 meta',
  mp4_xyz: 'Atome MP4 ©xyz (localisation)',
  mp4_gps: 'Atome MP4 GPS',
  pdf_info: 'Dictionnaire Info PDF',
  audio_id3: 'Tags ID3 (MP3)',
  audio_tags: 'Tags audio (conteneur)',
};

/** Live analyser step ids (French UI). */
export type MetadataScanStepId =
  | 'exif'
  | 'gps'
  | 'xmp'
  | 'iptc'
  | 'png_exif'
  | 'mp4'
  | 'pdf'
  | 'audio';

export type MetadataScanStepVerdict =
  | 'pending'
  | 'running'
  | 'propre'
  | 'trouve'
  | 'na';

export type MetadataScanStep = {
  id: MetadataScanStepId;
  labelFr: string;
  verdict: MetadataScanStepVerdict;
  flags: MetadataFlag[];
};

export type MetadataScanProgressEvent = {
  steps: MetadataScanStep[];
  format: DetectedMediaFormat;
  done: boolean;
  result: MetadataScanResult | null;
};

function asciiAt(buf: Uint8Array, offset: number, ascii: string): boolean {
  if (offset + ascii.length > buf.byteLength) {
    return false;
  }
  for (let i = 0; i < ascii.length; i++) {
    if (buf[offset + i] !== ascii.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function indexOfAscii(buf: Uint8Array, ascii: string, from = 0, to = buf.byteLength): number {
  const end = Math.min(to, buf.byteLength) - ascii.length;
  for (let i = from; i <= end; i++) {
    if (asciiAt(buf, i, ascii)) {
      return i;
    }
  }
  return -1;
}

function pushUnique(
  findings: MetadataScanFinding[],
  seen: Set<MetadataFlag>,
  flag: MetadataFlag,
): void {
  if (seen.has(flag)) {
    return;
  }
  seen.add(flag);
  findings.push({ flag, labelFr: METADATA_FLAG_LABELS_FR[flag] });
}

/** Detect GPS IFD pointer (tag 0x8825) inside a TIFF/EXIF payload. */
function hasGpsIfdPointer(exifPayload: Uint8Array): boolean {
  // After "Exif\0\0" comes TIFF header.
  const tiffStart = asciiAt(exifPayload, 0, 'Exif\0\0') ? 6 : 0;
  if (tiffStart + 8 > exifPayload.byteLength) {
    return false;
  }
  const b0 = exifPayload[tiffStart]!;
  const b1 = exifPayload[tiffStart + 1]!;
  const le = b0 === 0x49 && b1 === 0x49;
  const be = b0 === 0x4d && b1 === 0x4d;
  if (!le && !be) {
    // Fallback: ASCII "GPS" near EXIF (honest best-effort).
    return indexOfAscii(exifPayload, 'GPS') >= 0;
  }
  const u16 = (o: number) =>
    le
      ? exifPayload[o]! | (exifPayload[o + 1]! << 8)
      : (exifPayload[o]! << 8) | exifPayload[o + 1]!;
  const u32 = (o: number) =>
    le
      ? (exifPayload[o]! |
          (exifPayload[o + 1]! << 8) |
          (exifPayload[o + 2]! << 16) |
          (exifPayload[o + 3]! << 24)) >>>
        0
      : ((exifPayload[o]! << 24) |
          (exifPayload[o + 1]! << 16) |
          (exifPayload[o + 2]! << 8) |
          exifPayload[o + 3]!) >>>
        0;

  const ifd0Off = u32(tiffStart + 4);
  const ifdAbs = tiffStart + ifd0Off;
  if (ifdAbs + 2 > exifPayload.byteLength) {
    return false;
  }
  const entryCount = u16(ifdAbs);
  for (let e = 0; e < entryCount; e++) {
    const entry = ifdAbs + 2 + e * 12;
    if (entry + 12 > exifPayload.byteLength) {
      break;
    }
    if (u16(entry) === 0x8825) {
      return true;
    }
  }
  return indexOfAscii(exifPayload, 'GPS') >= 0;
}

function scanJpegMarkers(bytes: Uint8Array): MetadataScanFinding[] {
  const findings: MetadataScanFinding[] = [];
  const seen = new Set<MetadataFlag>();
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return findings;
  }
  let i = 2;
  while (i + 3 < bytes.byteLength) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1]!;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (i + 4 > bytes.byteLength) {
      break;
    }
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (len < 2 || i + 2 + len > bytes.byteLength) {
      break;
    }
    const payloadStart = i + 4;
    const payloadEnd = i + 2 + len;
    const payload = bytes.subarray(payloadStart, payloadEnd);

    if (marker === 0xe1) {
      if (asciiAt(payload, 0, 'Exif\0\0') || asciiAt(payload, 0, 'Exif\0')) {
        pushUnique(findings, seen, 'exif_app1');
        if (hasGpsIfdPointer(payload)) {
          pushUnique(findings, seen, 'gps_ifd');
        }
      }
      if (
        indexOfAscii(payload, 'http://ns.adobe.com/xap/1.0/') >= 0 ||
        indexOfAscii(payload, '<?xpacket') >= 0
      ) {
        pushUnique(findings, seen, 'xmp');
      }
    } else if (marker === 0xed) {
      if (indexOfAscii(payload, 'Photoshop 3.0') >= 0 || indexOfAscii(payload, '8BIM') >= 0) {
        pushUnique(findings, seen, 'iptc');
      }
    } else if (marker >= 0xe0 && marker <= 0xef) {
      if (
        indexOfAscii(payload, 'http://ns.adobe.com/xap/1.0/') >= 0 ||
        indexOfAscii(payload, '<?xpacket') >= 0
      ) {
        pushUnique(findings, seen, 'xmp');
      }
    }

    i = payloadEnd;
  }
  return findings;
}

function scanPngChunks(bytes: Uint8Array): MetadataScanFinding[] {
  const findings: MetadataScanFinding[] = [];
  const seen = new Set<MetadataFlag>();
  if (
    bytes.byteLength < 8 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return findings;
  }
  let pos = 8;
  while (pos + 12 <= bytes.byteLength) {
    const len =
      ((bytes[pos]! << 24) |
        (bytes[pos + 1]! << 16) |
        (bytes[pos + 2]! << 8) |
        bytes[pos + 3]!) >>>
      0;
    const type = String.fromCharCode(
      bytes[pos + 4]!,
      bytes[pos + 5]!,
      bytes[pos + 6]!,
      bytes[pos + 7]!,
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > bytes.byteLength) {
      break;
    }
    if (type === 'eXIf') {
      pushUnique(findings, seen, 'png_exif');
      const chunk = bytes.subarray(dataStart, dataEnd);
      if (hasGpsIfdPointer(chunk) || indexOfAscii(chunk, 'GPS') >= 0) {
        pushUnique(findings, seen, 'gps_ifd');
      }
    } else if (type === 'iTXt' || type === 'tEXt' || type === 'zTXt') {
      const chunk = bytes.subarray(dataStart, Math.min(dataEnd, dataStart + 256));
      if (
        indexOfAscii(chunk, 'XML:com.adobe.xmp') >= 0 ||
        indexOfAscii(chunk, 'xmp') >= 0
      ) {
        pushUnique(findings, seen, 'xmp');
      }
    }
    if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }
  return findings;
}

function readMp4Box(
  buf: Uint8Array,
  start: number,
  end: number,
): { size: number; type: string; header: number; contentStart: number } | null {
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
}

function scanMp4Atoms(bytes: Uint8Array): MetadataScanFinding[] {
  const findings: MetadataScanFinding[] = [];
  const seen = new Set<MetadataFlag>();
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'udta', 'meta']);

  const noteType = (type: string, container: string | null) => {
    if (type === 'udta') {
      pushUnique(findings, seen, 'mp4_udta');
    } else if (type === 'meta' && (container === 'moov' || container === null || container === 'udta')) {
      pushUnique(findings, seen, 'mp4_meta');
    } else if (type === '©xyz') {
      pushUnique(findings, seen, 'mp4_xyz');
    } else if (type === 'gps ' || type === 'GPS ') {
      pushUnique(findings, seen, 'mp4_gps');
    }
  };

  const walk = (start: number, end: number, container: string | null) => {
    let pos = start;
    while (pos < end) {
      const box = readMp4Box(bytes, pos, end);
      if (!box) {
        break;
      }
      const boxEnd = pos + box.size;
      noteType(box.type, container);
      if (CONTAINERS.has(box.type)) {
        // meta has a 4-byte version/flags preamble in ISO BMFF
        const childStart =
          box.type === 'meta' ? Math.min(box.contentStart + 4, boxEnd) : box.contentStart;
        walk(childStart, boxEnd, box.type);
      }
      pos = boxEnd;
    }
  };

  walk(0, bytes.byteLength, null);
  return findings;
}

function scanWebpMarkers(bytes: Uint8Array): MetadataScanFinding[] {
  const findings: MetadataScanFinding[] = [];
  const seen = new Set<MetadataFlag>();
  // WebP EXIF/XMP chunks — ASCII marker search (best-effort).
  if (indexOfAscii(bytes, 'EXIF') >= 0 || indexOfAscii(bytes, 'Exif') >= 0) {
    pushUnique(findings, seen, 'exif_app1');
  }
  if (indexOfAscii(bytes, 'XMP ') >= 0 || indexOfAscii(bytes, '<?xpacket') >= 0) {
    pushUnique(findings, seen, 'xmp');
  }
  if (indexOfAscii(bytes, 'GPS') >= 0) {
    pushUnique(findings, seen, 'gps_ifd');
  }
  return findings;
}

/** Non-empty PDF Info dict keys (/Author, /Creator, …). */
function scanPdfInfoDict(bytes: Uint8Array): MetadataScanFinding[] {
  const findings: MetadataScanFinding[] = [];
  const seen = new Set<MetadataFlag>();
  if (bytes.byteLength < 5 || !asciiAt(bytes, 0, '%PDF')) {
    return findings;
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
  // Cap decode window — Info dicts are near the trailer for typical PDFs.
  const window = Math.min(bytes.byteLength, 512 * 1024);
  const slice =
    bytes.byteLength > window
      ? bytes.subarray(bytes.byteLength - window)
      : bytes;
  let text: string;
  try {
    text = new TextDecoder('latin1').decode(slice);
  } catch {
    return findings;
  }
  for (const key of keys) {
    const re = new RegExp(
      `${key.replace('/', '\\/')}\\s*(\\(([^)]*)\\)|<([^>]*)>)`,
      'g',
    );
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const value = (m[2] ?? m[3] ?? '').trim();
      if (value.length > 0) {
        pushUnique(findings, seen, 'pdf_info');
        return findings;
      }
    }
  }
  return findings;
}

function scanAudioTags(bytes: Uint8Array, format: DetectedMediaFormat): MetadataScanFinding[] {
  const findings: MetadataScanFinding[] = [];
  const seen = new Set<MetadataFlag>();
  if (format === 'mp3') {
    if (asciiAt(bytes, 0, 'ID3')) {
      pushUnique(findings, seen, 'audio_id3');
    }
    // ID3v1 footer
    if (
      bytes.byteLength >= 128 &&
      asciiAt(bytes, bytes.byteLength - 128, 'TAG')
    ) {
      pushUnique(findings, seen, 'audio_id3');
    }
    return findings;
  }
  if (format === 'wav') {
    // RIFF LIST/INFO metadata chunk
    if (indexOfAscii(bytes, 'LIST') >= 0 && indexOfAscii(bytes, 'INFO') >= 0) {
      pushUnique(findings, seen, 'audio_tags');
    }
    return findings;
  }
  if (format === 'ogg') {
    if (
      indexOfAscii(bytes, 'vorbis') >= 0 ||
      indexOfAscii(bytes, 'OpusTags') >= 0 ||
      indexOfAscii(bytes, 'Vorbis') >= 0
    ) {
      // Presence of comment header markers — best-effort (not full Ogg parse).
      if (
        indexOfAscii(bytes, 'TITLE=') >= 0 ||
        indexOfAscii(bytes, 'ARTIST=') >= 0 ||
        indexOfAscii(bytes, 'ALBUM=') >= 0 ||
        indexOfAscii(bytes, 'encoder=') >= 0 ||
        indexOfAscii(bytes, 'ENCODER=') >= 0
      ) {
        pushUnique(findings, seen, 'audio_tags');
      }
    }
    return findings;
  }
  if (format === 'm4a') {
    // ISO BMFF audio: udta/meta count as audio container tags + mp4 flags.
    const atoms = scanMp4Atoms(bytes);
    for (const f of atoms) {
      pushUnique(findings, seen, f.flag);
      if (
        f.flag === 'mp4_udta' ||
        f.flag === 'mp4_meta' ||
        f.flag === 'mp4_xyz' ||
        f.flag === 'mp4_gps'
      ) {
        pushUnique(findings, seen, 'audio_tags');
      }
    }
  }
  return findings;
}

function findingsToResult(findings: MetadataScanFinding[]): MetadataScanResult {
  return {
    residueCount: findings.length,
    flags: findings.map((f) => f.flag),
    findings,
    scannedAt: Date.now(),
  };
}

/**
 * Scan plaintext media bytes for residual metadata markers (in memory).
 * Does not mutate input; caller must wipe buffers after seal/decrypt.
 */
export function scanMediaMetadata(bytes: Uint8Array): MetadataScanResult {
  const format = detectMediaFormat(bytes);
  let findings: MetadataScanFinding[] = [];

  if (format === 'jpeg') {
    findings = scanJpegMarkers(bytes);
  } else if (format === 'png') {
    findings = scanPngChunks(bytes);
  } else if (format === 'mp4') {
    findings = scanMp4Atoms(bytes);
  } else if (format === 'webp') {
    findings = scanWebpMarkers(bytes);
  } else if (format === 'pdf') {
    findings = scanPdfInfoDict(bytes);
  } else if (
    format === 'mp3' ||
    format === 'wav' ||
    format === 'ogg' ||
    format === 'm4a'
  ) {
    findings = scanAudioTags(bytes, format);
  }

  return findingsToResult(findings);
}

const STEP_LABELS_FR: Record<MetadataScanStepId, string> = {
  exif: 'EXIF',
  gps: 'GPS',
  xmp: 'XMP',
  iptc: 'IPTC',
  png_exif: 'PNG eXIf',
  mp4: 'Conteneur MP4',
  pdf: 'Info PDF',
  audio: 'Tags audio',
};

function stepsForFormat(format: DetectedMediaFormat): MetadataScanStepId[] {
  switch (format) {
    case 'jpeg':
      return ['exif', 'gps', 'xmp', 'iptc'];
    case 'png':
      return ['png_exif', 'gps', 'xmp'];
    case 'webp':
      return ['exif', 'gps', 'xmp'];
    case 'mp4':
      return ['mp4', 'gps'];
    case 'm4a':
      return ['mp4', 'gps', 'audio'];
    case 'pdf':
      return ['pdf'];
    case 'mp3':
    case 'wav':
    case 'ogg':
      return ['audio'];
    default:
      // Unknown / gif / txt / docx — still run a short generic pass for honesty.
      return ['exif', 'xmp', 'audio'];
  }
}

function runScanStep(
  stepId: MetadataScanStepId,
  bytes: Uint8Array,
  format: DetectedMediaFormat,
): MetadataScanFinding[] {
  const filterFlags = (
    all: MetadataScanFinding[],
    allowed: MetadataFlag[],
  ): MetadataScanFinding[] => {
    const set = new Set(allowed);
    return all.filter((f) => set.has(f.flag));
  };

  switch (stepId) {
    case 'exif': {
      if (format === 'jpeg') {
        return filterFlags(scanJpegMarkers(bytes), ['exif_app1']);
      }
      if (format === 'webp') {
        return filterFlags(scanWebpMarkers(bytes), ['exif_app1']);
      }
      // Generic probe for unknown containers.
      const seen = new Set<MetadataFlag>();
      const findings: MetadataScanFinding[] = [];
      if (indexOfAscii(bytes, 'Exif') >= 0 || indexOfAscii(bytes, 'EXIF') >= 0) {
        pushUnique(findings, seen, 'exif_app1');
      }
      return findings;
    }
    case 'gps': {
      if (format === 'jpeg') {
        return filterFlags(scanJpegMarkers(bytes), ['gps_ifd']);
      }
      if (format === 'png') {
        return filterFlags(scanPngChunks(bytes), ['gps_ifd']);
      }
      if (format === 'webp') {
        return filterFlags(scanWebpMarkers(bytes), ['gps_ifd']);
      }
      if (format === 'mp4' || format === 'm4a') {
        return filterFlags(scanMp4Atoms(bytes), ['mp4_gps', 'mp4_xyz', 'gps_ifd']);
      }
      return [];
    }
    case 'xmp': {
      if (format === 'jpeg') {
        return filterFlags(scanJpegMarkers(bytes), ['xmp']);
      }
      if (format === 'png') {
        return filterFlags(scanPngChunks(bytes), ['xmp']);
      }
      if (format === 'webp') {
        return filterFlags(scanWebpMarkers(bytes), ['xmp']);
      }
      const seen = new Set<MetadataFlag>();
      const findings: MetadataScanFinding[] = [];
      if (
        indexOfAscii(bytes, '<?xpacket') >= 0 ||
        indexOfAscii(bytes, 'http://ns.adobe.com/xap/1.0/') >= 0
      ) {
        pushUnique(findings, seen, 'xmp');
      }
      return findings;
    }
    case 'iptc': {
      if (format === 'jpeg') {
        return filterFlags(scanJpegMarkers(bytes), ['iptc']);
      }
      return [];
    }
    case 'png_exif': {
      if (format === 'png') {
        return filterFlags(scanPngChunks(bytes), ['png_exif']);
      }
      return [];
    }
    case 'mp4': {
      if (format === 'mp4' || format === 'm4a') {
        return filterFlags(scanMp4Atoms(bytes), [
          'mp4_udta',
          'mp4_meta',
          'mp4_xyz',
          'mp4_gps',
        ]);
      }
      return [];
    }
    case 'pdf': {
      if (format === 'pdf') {
        return scanPdfInfoDict(bytes);
      }
      return [];
    }
    case 'audio': {
      if (
        format === 'mp3' ||
        format === 'wav' ||
        format === 'ogg' ||
        format === 'm4a'
      ) {
        return filterFlags(scanAudioTags(bytes, format), [
          'audio_id3',
          'audio_tags',
        ]);
      }
      const seen = new Set<MetadataFlag>();
      const findings: MetadataScanFinding[] = [];
      if (asciiAt(bytes, 0, 'ID3')) {
        pushUnique(findings, seen, 'audio_id3');
      }
      return findings;
    }
    default:
      return [];
  }
}

function yieldUiTick(): Promise<void> {
  return new Promise((resolve) => {
    // Let React commit running/propre/trouvé before the next step.
    setTimeout(resolve, 90);
  });
}

/**
 * Step-by-step metadata scan with UI yields between checks.
 * Same residue semantics as `scanMediaMetadata`; caller must wipe `bytes`.
 */
export async function scanMediaMetadataProgressive(
  bytes: Uint8Array,
  onProgress: (event: MetadataScanProgressEvent) => void,
): Promise<MetadataScanResult> {
  const format = detectMediaFormat(bytes);
  const stepIds = stepsForFormat(format);
  const steps: MetadataScanStep[] = stepIds.map((id) => ({
    id,
    labelFr: STEP_LABELS_FR[id],
    verdict: 'pending',
    flags: [],
  }));

  const emit = (done: boolean, result: MetadataScanResult | null) => {
    onProgress({
      steps: steps.map((s) => ({ ...s, flags: [...s.flags] })),
      format,
      done,
      result,
    });
  };

  emit(false, null);
  await yieldUiTick();

  const allFindings: MetadataScanFinding[] = [];
  const seen = new Set<MetadataFlag>();

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]!;
    step.verdict = 'running';
    emit(false, null);
    await yieldUiTick();

    const found = runScanStep(step.id, bytes, format);
    step.flags = found.map((f) => f.flag);
    for (const f of found) {
      pushUnique(allFindings, seen, f.flag);
    }
    step.verdict = found.length > 0 ? 'trouve' : 'propre';
    emit(false, null);
    await yieldUiTick();
  }

  const result = findingsToResult(allFindings);
  emit(true, result);
  return result;
}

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
    case 'm4a':
      return 'm4a';
    case 'wav':
      return 'wav';
    case 'mp3':
      return 'mp3';
    case 'ogg':
      return 'ogg';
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

async function writeTemp(
  bytes: Uint8Array,
  ext: string,
): Promise<{ uri: string; cleanup: () => void }> {
  if (Platform.OS === 'web') {
    const copy = bytes.slice();
    const blob = new Blob([
      copy.buffer.slice(
        copy.byteOffset,
        copy.byteOffset + copy.byteLength,
      ) as ArrayBuffer,
    ]);
    const uri = URL.createObjectURL(blob);
    return {
      uri,
      cleanup: () => {
        try {
          URL.revokeObjectURL(uri);
        } catch {
          /* ignore */
        }
      },
    };
  }
  const file = new ExpoFile(Paths.cache, `ox-strip-${Date.now().toString(36)}.${ext}`);
  if (!file.exists) {
    file.create();
  }
  file.write(bytes);
  return {
    uri: file.uri,
    cleanup: () => {
      try {
        if (file.exists) {
          file.delete();
        }
      } catch {
        /* ignore */
      }
    },
  };
}

function cleanupManipulatorOutput(uri: string | undefined): void {
  if (!uri || uri.startsWith('blob:') || uri.startsWith('data:')) {
    return;
  }
  try {
    const out = new ExpoFile(uri);
    if (out.exists) {
      out.delete();
    }
  } catch {
    /* ignore — best-effort temp purge */
  }
}

async function stripImageExif(bytes: Uint8Array, format: DetectedMediaFormat): Promise<Uint8Array> {
  await afterInteractions();
  const temp = await writeTemp(
    bytes,
    format === 'png' ? 'png' : format === 'webp' ? 'webp' : 'jpg',
  );
  try {
    const result = await ImageManipulator.manipulateAsync(temp.uri, [], {
      compress: 0.92,
      format:
        format === 'png'
          ? ImageManipulator.SaveFormat.PNG
          : ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    cleanupManipulatorOutput(result.uri);
    if (!result.base64) {
      throw new Error('Échec du nettoyage EXIF.');
    }
    return base64ToBytes(result.base64);
  } finally {
    temp.cleanup();
  }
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
    if (Platform.OS === 'web') {
      notesFr.push(
        'Web: ré-encodage navigateur — EXIF GPS/appareil généralement purgé; certains champs container peuvent rester selon le moteur.',
      );
    }
  } else if (gate.format === 'mp4' || gate.format === 'm4a') {
    await yieldChunk();
    const { bytes, removed } = stripMp4ContainerMetadata(input);
    cleaned = bytes;
    if (removed.length > 0) {
      notesFr.push(`Atomes MP4 retirés: ${[...new Set(removed)].join(', ')}.`);
    } else {
      notesFr.push('Aucun atome udta/meta/gps détecté (remux best-effort).');
    }
    notesFr.push(
      gate.format === 'm4a'
        ? 'Limitation: strip audio M4A best-effort (atomes ISO BMFF) — pas de ré-encodage.'
        : 'Limitation: pas de ré-encodage vidéo natif — certains atomes vendeur peuvent rester.',
    );
    if (Platform.OS === 'web') {
      notesFr.push(
        'Web: strip MP4/M4A best-effort (atomes ISO BMFF uniquement) — pas de ffmpeg; chiffrement at-rest toujours appliqué.',
      );
    }
  } else if (
    gate.format === 'wav' ||
    gate.format === 'mp3' ||
    gate.format === 'ogg'
  ) {
    cleaned = input.slice();
    notesFr.push(
      'Audio: renommage UUID — métadonnées conteneur non purgées sans ré-encodeur natif.',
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
  // Pass original kind so M4A voice notes aren't reclassified as video after remux.
  const again = validateMediaBytes(cleaned, gate.kind);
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
