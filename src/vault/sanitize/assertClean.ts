/**
 * Self-check cleanliness before ciphertext enters the vault.
 * Fail-closed: any residual identity / metadata marker → throw.
 */

import { scanMediaMetadata } from '../../services/media/metadataStripper';
import type { VaultDetectedFormat, VaultImportRoute } from '../import/detectMediaKind';
import { hasTechIdentityTraces } from './documentPurge';

export const FORENSIC_MEDIA_FAIL = 'Error: Forensic Media Sanitization Failed';
export const FORENSIC_AUDIO_FAIL = 'Error: Forensic Media Sanitization Failed';
export const FORENSIC_DOCUMENT_FAIL = 'Error: Forensic Media Sanitization Failed';

const HARDWARE_IDENTITY_RE =
  /\b(iPhone|iPad|iPod|Pixel\s?\d|SM-[A-Z0-9]+|Galaxy|Huawei|Xiaomi|OnePlus|Motorola|Sony\s?Xperia|BlackBerry|Windows\s?Phone|Android|Build\/[A-Z0-9]+|Lavf\d|HandBrake|QuickTime|Canon|Nikon|GoPro|DJI)\b/i;

const DOC_IDENTITY_RE =
  /<(dc:creator|cp:lastModifiedBy|dc:title|Application-Name|Producer|Author|Company|Manager)[\s>]/i;

const PATH_TRACE_RE =
  /(?:[A-Za-z]:\\|\\\\[^\\\s]+\\|\/(?:Users|home|Documents|Desktop)\/|file:\/\/)/i;

function indexOfAscii(buf: Uint8Array, ascii: string, from = 0): number {
  const end = buf.byteLength - ascii.length;
  for (let i = from; i <= end; i += 1) {
    let ok = true;
    for (let j = 0; j < ascii.length; j += 1) {
      if (buf[i + j] !== ascii.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return i;
    }
  }
  return -1;
}

function decodeLatin1(bytes: Uint8Array, max = bytes.byteLength): string {
  const n = Math.min(bytes.byteLength, max);
  let out = '';
  for (let i = 0; i < n; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

/** Header / footer windows where container tags live — avoid scanning compressed payloads. */
function headerFooterWindows(bytes: Uint8Array): string {
  const head = decodeLatin1(bytes, Math.min(bytes.byteLength, 64 * 1024));
  if (bytes.byteLength <= 128 * 1024) {
    return head;
  }
  const tail = decodeLatin1(bytes.subarray(bytes.byteLength - 64 * 1024));
  return `${head}\n${tail}`;
}

export function assertMediaForensicallyClean(bytes: Uint8Array): void {
  const scan = scanMediaMetadata(bytes);
  if (scan.residueCount > 0) {
    throw new Error(FORENSIC_MEDIA_FAIL);
  }
}

export function assertAudioHeadersClean(bytes: Uint8Array): void {
  // Defense in depth: Ogg cannot be proven clean without a demuxer/re-encoder.
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    throw new Error(FORENSIC_AUDIO_FAIL);
  }
  if (indexOfAscii(bytes, 'ID3') === 0) {
    throw new Error(FORENSIC_AUDIO_FAIL);
  }
  if (
    bytes.byteLength >= 128 &&
    indexOfAscii(bytes, 'TAG', bytes.byteLength - 128) === bytes.byteLength - 128
  ) {
    throw new Error(FORENSIC_AUDIO_FAIL);
  }
  const window = headerFooterWindows(bytes);
  if (HARDWARE_IDENTITY_RE.test(window)) {
    throw new Error(FORENSIC_AUDIO_FAIL);
  }
  // ISO BMFF audio must not retain udta/meta GPS atoms after sanitize.
  const scan = scanMediaMetadata(bytes);
  if (scan.residueCount > 0) {
    throw new Error(FORENSIC_AUDIO_FAIL);
  }
}

export function assertDocumentIdentityClean(
  bytes: Uint8Array,
  format: VaultDetectedFormat,
): void {
  const text = headerFooterWindows(bytes);
  if (DOC_IDENTITY_RE.test(text) || PATH_TRACE_RE.test(text)) {
    throw new Error(FORENSIC_DOCUMENT_FAIL);
  }

  if (format === 'pdf') {
    const scan = scanMediaMetadata(bytes);
    if (scan.flags.includes('pdf_info')) {
      throw new Error(FORENSIC_DOCUMENT_FAIL);
    }
  }

  if (format === 'docx' || format === 'xlsx' || format === 'pptx' || format === 'zip') {
    // docProps must be gone after OOXML scrub.
    if (
      indexOfAscii(bytes, 'docProps/') >= 0 ||
      indexOfAscii(bytes, 'docProps\\') >= 0
    ) {
      throw new Error(FORENSIC_DOCUMENT_FAIL);
    }
  }

  if (format === 'stl' || format === 'gcode' || format === 'step') {
    if (hasTechIdentityTraces(bytes)) {
      throw new Error(FORENSIC_DOCUMENT_FAIL);
    }
  }
}

export function assertCleanForRoute(
  bytes: Uint8Array,
  route: VaultImportRoute,
  format: VaultDetectedFormat,
): void {
  switch (route) {
    case 'IMAGE':
    case 'VIDEO':
      assertMediaForensicallyClean(bytes);
      break;
    case 'AUDIO':
      assertAudioHeadersClean(bytes);
      break;
    case 'DOCUMENT_OR_TECH':
      assertDocumentIdentityClean(bytes, format);
      break;
  }
}
