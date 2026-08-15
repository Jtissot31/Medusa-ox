/**
 * Technical / Office document sanitization.
 * STL / G-code / STEP: purge comments & identity; preserve geometry.
 * OOXML ZIP: drop docProps/* entries. PDF: scrub Info dictionaries.
 */

import { scrubPdfInfoDict } from '../../services/security/safeMediaDecoder';
import { wipeBytes } from '../../crypto/bytes';
import type { VaultDetectedFormat } from '../import/detectMediaKind';
import { assertDocumentIdentityClean, FORENSIC_DOCUMENT_FAIL } from './assertClean';
import {
  dropOfficeMetaEntry,
  purgeGcodeIdentity,
  purgeStepIdentity,
  purgeStlIdentity,
  rebuildZipWithoutEntries,
} from './documentPurge';

export type SanitizeDocumentResult = {
  bytes: Uint8Array;
  format: VaultDetectedFormat;
  mimeType: string;
  notesFr: string[];
};

export {
  purgeGcodeIdentity,
  purgeStepIdentity,
  purgeStlIdentity,
  parseZipLocalEntries,
  rebuildZipWithoutEntries,
} from './documentPurge';

function mimeFor(format: VaultDetectedFormat): string {
  switch (format) {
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

function stripTxtBom(bytes: Uint8Array): Uint8Array {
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

export async function sanitizeDocument(
  input: Uint8Array,
  format: VaultDetectedFormat,
): Promise<SanitizeDocumentResult> {
  let cleaned: Uint8Array;
  const notesFr: string[] = [];

  switch (format) {
    case 'pdf':
      cleaned = scrubPdfInfoDict(input);
      notesFr.push('PDF: dictionnaire Info scrubbé.');
      break;
    case 'docx':
    case 'xlsx':
    case 'pptx':
    case 'zip':
      cleaned = rebuildZipWithoutEntries(input, dropOfficeMetaEntry);
      notesFr.push('Office ZIP: docProps/ et macros VBA retirés.');
      break;
    case 'stl':
      cleaned = purgeStlIdentity(input);
      notesFr.push('STL: en-tête / commentaires d’identité purgés — géométrie conservée.');
      break;
    case 'gcode':
      cleaned = purgeGcodeIdentity(input);
      notesFr.push('G-code: commentaires et traces de chemins/utilisateurs purgés.');
      break;
    case 'step':
      cleaned = purgeStepIdentity(input);
      notesFr.push('STEP: FILE_NAME / commentaires d’identité purgés — géométrie conservée.');
      break;
    case 'txt':
      cleaned = stripTxtBom(input);
      notesFr.push('TXT: BOM UTF-8 retiré si présent.');
      break;
    default:
      throw new Error(FORENSIC_DOCUMENT_FAIL);
  }

  try {
    assertDocumentIdentityClean(cleaned, format);
  } catch {
    wipeBytes(cleaned);
    throw new Error(FORENSIC_DOCUMENT_FAIL);
  }

  return {
    bytes: cleaned,
    format,
    mimeType: mimeFor(format),
    notesFr,
  };
}
