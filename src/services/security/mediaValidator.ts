/**
 * Zero-trust inbound media gates: magic-bytes, hard size caps, kind inference.
 * Never trust extension / Content-Type from the peer.
 */

import type { MediaKind } from '../../vault/mediaTypes';

/** Images — decode/re-encode path; keep RAM bounded. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** Videos — no full re-encode in Expo Go; still cap download/decrypt. */
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
/** Documents / generic files. */
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
/** Absolute ceiling for any single media object. */
export const MAX_MEDIA_BYTES = MAX_VIDEO_BYTES;

export type DetectedMediaFormat =
  | 'jpeg'
  | 'png'
  | 'gif'
  | 'webp'
  | 'mp4'
  | 'pdf'
  | 'docx'
  | 'txt'
  | 'unknown';

export type MediaValidationOk = {
  ok: true;
  format: DetectedMediaFormat;
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
};

export type MediaValidationErr = {
  ok: false;
  reason: string;
};

export type MediaValidationResult = MediaValidationOk | MediaValidationErr;

function startsWith(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.byteLength < offset + sig.length) {
    return false;
  }
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[offset + i] !== sig[i]) {
      return false;
    }
  }
  return true;
}

/** Detect container from leading magic bytes (not MIME / filename). */
export function detectMediaFormat(bytes: Uint8Array): DetectedMediaFormat {
  if (bytes.byteLength < 4) {
    return 'unknown';
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return 'jpeg';
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'png';
  }
  if (
    startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return 'gif';
  }
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes.byteLength >= 12 &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'webp';
  }
  if (bytes.byteLength >= 12) {
    // ISO BMFF: size(4) + 'ftyp'
    const brand = String.fromCharCode(
      bytes[4]!,
      bytes[5]!,
      bytes[6]!,
      bytes[7]!,
    );
    if (brand === 'ftyp') {
      return 'mp4';
    }
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) {
    return 'pdf';
  }
  // DOCX / OOXML is a ZIP (PK..) — we only accept as docx after ZIP magic;
  // macros cannot be neutralized without a full ZIP/OOXML stack (see safeMediaDecoder).
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return 'docx';
  }
  // Printable UTF-8 / ASCII text heuristic (no NUL in first 512 bytes).
  const probe = Math.min(bytes.byteLength, 512);
  let printable = 0;
  for (let i = 0; i < probe; i += 1) {
    const b = bytes[i]!;
    if (b === 0) {
      return 'unknown';
    }
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 0xc0) {
      printable += 1;
    }
  }
  if (probe > 0 && printable / probe >= 0.9) {
    return 'txt';
  }
  return 'unknown';
}

export function formatToKind(format: DetectedMediaFormat): MediaKind | null {
  switch (format) {
    case 'jpeg':
    case 'png':
    case 'gif':
    case 'webp':
      return 'image';
    case 'mp4':
      return 'video';
    case 'pdf':
    case 'docx':
    case 'txt':
      return 'file';
    default:
      return null;
  }
}

export function formatToMime(format: DetectedMediaFormat): string {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'mp4':
      return 'video/mp4';
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'txt':
      return 'text/plain';
    default:
      return 'application/octet-stream';
  }
}

function maxBytesForKind(kind: MediaKind): number {
  if (kind === 'image') {
    return MAX_IMAGE_BYTES;
  }
  if (kind === 'video') {
    return MAX_VIDEO_BYTES;
  }
  return MAX_FILE_BYTES;
}

/**
 * Validate ciphertext-decrypted bytes before any decode / display.
 * Rejects unknown magic, oversized payloads, and kind mismatches vs claim.
 */
export function validateMediaBytes(
  bytes: Uint8Array,
  claimedKind?: MediaKind | null,
): MediaValidationResult {
  const sizeBytes = bytes.byteLength;
  if (sizeBytes <= 0) {
    return { ok: false, reason: 'Fichier média vide.' };
  }
  if (sizeBytes > MAX_MEDIA_BYTES) {
    return {
      ok: false,
      reason: `Fichier trop volumineux (max ${Math.floor(MAX_MEDIA_BYTES / (1024 * 1024))} Mo).`,
    };
  }

  const format = detectMediaFormat(bytes);
  if (format === 'unknown') {
    return {
      ok: false,
      reason: 'Type de fichier non reconnu (signature magique invalide).',
    };
  }

  const kind = formatToKind(format);
  if (!kind) {
    return { ok: false, reason: 'Type de média non supporté.' };
  }

  const limit = maxBytesForKind(kind);
  if (sizeBytes > limit) {
    return {
      ok: false,
      reason: `Limite ${kind} dépassée (max ${Math.floor(limit / (1024 * 1024))} Mo).`,
    };
  }

  if (claimedKind && claimedKind !== kind) {
    return {
      ok: false,
      reason: 'Incohérence entre le type déclaré et les octets reçus.',
    };
  }

  // Soft zip-bomb guard: DOCX/ZIP with absurd uncompressed claim isn't parsed here;
  // we only accept the compressed size under MAX_FILE_BYTES (no inflate in this gate).
  return {
    ok: true,
    format,
    kind,
    mimeType: formatToMime(format),
    sizeBytes,
  };
}
