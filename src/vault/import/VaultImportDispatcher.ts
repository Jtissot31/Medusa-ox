/**
 * Universal vault import entry — magic-byte route → sanitize → assert → ready for AES seal.
 * All MediaVault FABs / pickers / camera / voice / Nettoyer must go through here.
 */

import * as Crypto from 'expo-crypto';

import { wipeBytes } from '../../crypto/bytes';
import type { MediaKind } from '../mediaTypes';
import {
  detectVaultImportKind,
  type VaultDetectedFormat,
  type VaultImportRoute,
} from './detectMediaKind';
import { assertCleanForRoute } from '../sanitize/assertClean';
import { sanitizeAudio } from '../sanitize/sanitizeAudio';
import { sanitizeDocument } from '../sanitize/sanitizeDocument';
import { sanitizeImage } from '../sanitize/sanitizeImage';
import { sanitizeVideo } from '../sanitize/sanitizeVideo';
import { secureWipePaths } from '../sanitize/secureWipe';

export type VaultImportDispatchInput = {
  bytes: Uint8Array;
  /** Optional claimed kind — only used to disambiguate M4A vs MP4. */
  claimedKind?: MediaKind | null;
  /** Temp / picker cache paths to overwrite+unlink after ingest (best-effort). */
  sourceUris?: Array<string | null | undefined>;
};

export type VaultImportDispatchResult = {
  bytes: Uint8Array;
  kind: MediaKind;
  mimeType: string;
  filename: string;
  format: VaultDetectedFormat;
  route: VaultImportRoute;
  notesFr: string[];
};

function extensionFor(format: VaultDetectedFormat): string {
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
    case 'xlsx':
      return 'xlsx';
    case 'pptx':
      return 'pptx';
    case 'zip':
      return 'zip';
    case 'txt':
      return 'txt';
    case 'stl':
      return 'stl';
    case 'gcode':
      return 'gcode';
    case 'step':
      return 'step';
    default:
      return 'bin';
  }
}

async function randomUuidV4(): Promise<string> {
  if (typeof Crypto.randomUUID === 'function') {
    return Crypto.randomUUID();
  }
  const bytes = await Crypto.getRandomBytesAsync(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class VaultImportDispatcher {
  /**
   * Single entry for ALL vault imports.
   * Does not encrypt — caller (mediaVault.seal) AES-GCM seals after this returns.
   * Wipes input.bytes when sanitization produces a replacement buffer.
   */
  static async dispatch(
    input: VaultImportDispatchInput,
  ): Promise<VaultImportDispatchResult> {
    const detection = detectVaultImportKind(input.bytes, input.claimedKind ?? null);
    const notesFr: string[] = [];

    let outBytes: Uint8Array;
    let outFormat = detection.format;
    let outMime = detection.mimeType;
    let outKind = detection.kind;
    let failure: unknown = null;

    try {
      // Sanitize always ON — fail-closed via assertCleanForRoute on residue.
      switch (detection.route) {
        case 'IMAGE': {
          const r = await sanitizeImage(input.bytes, detection.format);
          outBytes = r.bytes;
          outFormat = r.format;
          outMime = r.mimeType;
          notesFr.push(...r.notesFr);
          break;
        }
        case 'VIDEO': {
          const r = await sanitizeVideo(input.bytes);
          outBytes = r.bytes;
          outFormat = r.format;
          outMime = r.mimeType;
          notesFr.push(...r.notesFr);
          break;
        }
        case 'AUDIO': {
          const r = await sanitizeAudio(input.bytes, detection.format);
          outBytes = r.bytes;
          outFormat = r.format;
          outMime = r.mimeType;
          notesFr.push(...r.notesFr);
          break;
        }
        case 'DOCUMENT_OR_TECH': {
          const r = await sanitizeDocument(input.bytes, detection.format);
          outBytes = r.bytes;
          outFormat = r.format;
          outMime = r.mimeType;
          notesFr.push(...r.notesFr);
          break;
        }
      }

      // Final self-check before vault encrypt (closed RAM pipeline).
      assertCleanForRoute(outBytes, detection.route, outFormat);
    } catch (err) {
      failure = err;
      outBytes = new Uint8Array(0);
    }

    wipeBytes(input.bytes);
    if (input.sourceUris && input.sourceUris.length > 0) {
      try {
        await secureWipePaths(input.sourceUris);
      } catch (wipeErr) {
        // Prefer forensic/sanitize failure; escalate wipe verify only on success path.
        if (!failure) {
          failure = wipeErr;
        }
      }
    }

    if (failure) {
      wipeBytes(outBytes);
      throw failure;
    }

    const filename = `${await randomUuidV4()}.${extensionFor(outFormat)}`;
    return {
      bytes: outBytes,
      kind: outKind,
      mimeType: outMime,
      filename,
      format: outFormat,
      route: detection.route,
      notesFr,
    };
  }
}
