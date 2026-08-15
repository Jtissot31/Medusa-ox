/**
 * Magic-byte / header routing for vault imports.
 * Never trust picker MIME or filename — bytes decide the pipeline route.
 */

import type { MediaKind } from '../mediaTypes';

export type VaultImportRoute = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT_OR_TECH';

export type VaultDetectedFormat =
  | 'jpeg'
  | 'png'
  | 'gif'
  | 'webp'
  | 'mp4'
  | 'm4a'
  | 'wav'
  | 'mp3'
  | 'ogg'
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'zip'
  | 'txt'
  | 'stl'
  | 'gcode'
  | 'step'
  | 'unknown';

export type VaultKindDetection = {
  route: VaultImportRoute;
  format: VaultDetectedFormat;
  kind: MediaKind;
  mimeType: string;
};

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

function asciiAt(buf: Uint8Array, offset: number, ascii: string): boolean {
  if (offset + ascii.length > buf.byteLength) {
    return false;
  }
  for (let i = 0; i < ascii.length; i += 1) {
    if (buf[offset + i] !== ascii.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function decodeAsciiWindow(bytes: Uint8Array, max = 512): string {
  const n = Math.min(bytes.byteLength, max);
  let out = '';
  for (let i = 0; i < n; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

/** Collect uncompressed local-entry names from a ZIP (store or deflate — names only). */
export function listZipEntryNames(bytes: Uint8Array, maxEntries = 64): string[] {
  const names: string[] = [];
  let pos = 0;
  while (pos + 30 <= bytes.byteLength && names.length < maxEntries) {
    if (!startsWith(bytes, [0x50, 0x4b, 0x03, 0x04], pos)) {
      break;
    }
    const nameLen = bytes[pos + 26]! | (bytes[pos + 27]! << 8);
    const extraLen = bytes[pos + 28]! | (bytes[pos + 29]! << 8);
    const compSize =
      (bytes[pos + 18]! |
        (bytes[pos + 19]! << 8) |
        (bytes[pos + 20]! << 16) |
        (bytes[pos + 21]! << 24)) >>>
      0;
    const nameStart = pos + 30;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > bytes.byteLength) {
      break;
    }
    let name = '';
    for (let i = nameStart; i < nameEnd; i += 1) {
      name += String.fromCharCode(bytes[i]!);
    }
    names.push(name);
    pos = nameEnd + extraLen + compSize;
  }
  return names;
}

function classifyZip(bytes: Uint8Array): VaultDetectedFormat {
  const names = listZipEntryNames(bytes);
  const joined = names.join('\n').toLowerCase();
  if (joined.includes('word/') || names.some((n) => n === '[Content_Types].xml' && joined.includes('word'))) {
    if (names.some((n) => n.toLowerCase().startsWith('word/'))) {
      return 'docx';
    }
  }
  if (names.some((n) => n.toLowerCase().startsWith('word/'))) {
    return 'docx';
  }
  if (names.some((n) => n.toLowerCase().startsWith('xl/'))) {
    return 'xlsx';
  }
  if (names.some((n) => n.toLowerCase().startsWith('ppt/'))) {
    return 'pptx';
  }
  return 'zip';
}

function looksLikeAsciiStl(bytes: Uint8Array): boolean {
  const head = decodeAsciiWindow(bytes, 80).toLowerCase();
  return head.startsWith('solid');
}

function looksLikeBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 84) {
    return false;
  }
  // Binary STL: 80-byte header + uint32 LE triangle count + 50 bytes per facet.
  const tri =
    (bytes[80]! |
      (bytes[81]! << 8) |
      (bytes[82]! << 16) |
      (bytes[83]! << 24)) >>>
    0;
  if (tri === 0 || tri > 20_000_000) {
    return false;
  }
  return bytes.byteLength === 84 + tri * 50;
}

function looksLikeStep(bytes: Uint8Array): boolean {
  const head = decodeAsciiWindow(bytes, 256).toUpperCase();
  return (
    head.includes('ISO-10303') ||
    head.startsWith('STEP;') ||
    head.includes('HEADER;')
  );
}

function looksLikeGcode(bytes: Uint8Array): boolean {
  const probe = Math.min(bytes.byteLength, 2048);
  let printable = 0;
  let gCommands = 0;
  let lines = 0;
  let lineStart = 0;
  for (let i = 0; i < probe; i += 1) {
    const b = bytes[i]!;
    if (b === 0) {
      return false;
    }
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 0xc0) {
      printable += 1;
    }
    if (b === 10 || b === 13) {
      lines += 1;
      const line = decodeAsciiWindow(bytes.subarray(lineStart, i), 120).trim();
      lineStart = i + 1;
      if (/^[GM]\d/i.test(line) || /^;[^\n]*$/i.test(line)) {
        gCommands += 1;
      }
    }
  }
  if (probe === 0 || printable / probe < 0.92) {
    return false;
  }
  return gCommands >= 2 || (lines >= 3 && /[GM]\d/i.test(decodeAsciiWindow(bytes, probe)));
}

function looksLikePlainText(bytes: Uint8Array): boolean {
  const probe = Math.min(bytes.byteLength, 512);
  let printable = 0;
  for (let i = 0; i < probe; i += 1) {
    const b = bytes[i]!;
    if (b === 0) {
      return false;
    }
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 0xc0) {
      printable += 1;
    }
  }
  return probe > 0 && printable / probe >= 0.9;
}

function formatToMime(format: VaultDetectedFormat): string {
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
    case 'm4a':
      return 'audio/mp4';
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'ogg':
      return 'audio/ogg';
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'zip':
      return 'application/zip';
    case 'txt':
      return 'text/plain';
    case 'stl':
      return 'model/stl';
    case 'gcode':
      return 'text/x.gcode';
    case 'step':
      return 'model/step';
    default:
      return 'application/octet-stream';
  }
}

function toRoute(format: VaultDetectedFormat): VaultImportRoute | null {
  switch (format) {
    case 'jpeg':
    case 'png':
    case 'gif':
    case 'webp':
      return 'IMAGE';
    case 'mp4':
      return 'VIDEO';
    case 'm4a':
    case 'wav':
    case 'mp3':
    case 'ogg':
      return 'AUDIO';
    case 'pdf':
    case 'docx':
    case 'xlsx':
    case 'pptx':
    case 'zip':
    case 'txt':
    case 'stl':
    case 'gcode':
    case 'step':
      return 'DOCUMENT_OR_TECH';
    default:
      return null;
  }
}

function toKind(route: VaultImportRoute): MediaKind {
  switch (route) {
    case 'IMAGE':
      return 'image';
    case 'VIDEO':
      return 'video';
    case 'AUDIO':
      return 'audio';
    case 'DOCUMENT_OR_TECH':
      return 'file';
  }
}

/**
 * Detect vault import route from magic bytes / structural headers.
 * Optional claimedKind only disambiguates ISO-BMFF audio vs video (M4A voice notes).
 */
export function detectVaultImportKind(
  bytes: Uint8Array,
  claimedKind?: MediaKind | null,
): VaultKindDetection {
  if (bytes.byteLength < 4) {
    throw new Error('Fichier média vide ou trop court.');
  }

  let format: VaultDetectedFormat = 'unknown';

  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    format = 'jpeg';
  } else if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    format = 'png';
  } else if (
    startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    format = 'gif';
  } else if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes.byteLength >= 12 &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    format = 'webp';
  } else if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes.byteLength >= 12 &&
    startsWith(bytes, [0x57, 0x41, 0x56, 0x45], 8)
  ) {
    format = 'wav';
  } else if (startsWith(bytes, [0x4f, 0x67, 0x67, 0x53])) {
    format = 'ogg';
  } else if (startsWith(bytes, [0x49, 0x44, 0x33])) {
    format = 'mp3';
  } else if (bytes.byteLength >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) {
    format = 'mp3';
  } else if (bytes.byteLength >= 12 && asciiAt(bytes, 4, 'ftyp')) {
    const major = String.fromCharCode(
      bytes[8]!,
      bytes[9]!,
      bytes[10]!,
      bytes[11]!,
    );
    const compat = decodeAsciiWindow(bytes.subarray(16, Math.min(bytes.byteLength, 64)));
    if (
      major === 'M4A ' ||
      major === 'M4B ' ||
      major === 'mp4a' ||
      compat.includes('M4A ') ||
      compat.includes('mp4a') ||
      claimedKind === 'audio'
    ) {
      format = 'm4a';
    } else {
      format = 'mp4';
    }
  } else if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) {
    format = 'pdf';
  } else if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    format = classifyZip(bytes);
  } else if (looksLikeAsciiStl(bytes) || looksLikeBinaryStl(bytes)) {
    format = 'stl';
  } else if (looksLikeStep(bytes)) {
    format = 'step';
  } else if (looksLikeGcode(bytes)) {
    format = 'gcode';
  } else if (looksLikePlainText(bytes)) {
    format = 'txt';
  }

  const route = toRoute(format);
  if (!route || format === 'unknown') {
    throw new Error('Type de fichier non reconnu (signature magique invalide).');
  }

  return {
    route,
    format,
    kind: toKind(route),
    mimeType: formatToMime(format),
  };
}
