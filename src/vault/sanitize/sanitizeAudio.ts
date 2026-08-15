/**
 * Audio sanitization: strip ID3 / RIFF INFO / ISO BMFF udta; keep PCM/bitstream.
 * Neutral container: fresh RIFF/WAV (PCM retained) or remuxed M4A / tagless MP3 body.
 * Ogg: no demuxer/PCM re-encoder in Expo — fail-closed (see isVaultAudioFormatSanitizable).
 */

import { stripMp4ContainerMetadata } from '../../services/media/metadataStripper';
import { wipeBytes } from '../../crypto/bytes';
import type { VaultDetectedFormat } from '../import/detectMediaKind';
import { assertAudioHeadersClean, FORENSIC_AUDIO_FAIL } from './assertClean';
import {
  isVaultAudioFormatSanitizable,
  stripMp3Tags,
  stripWavInfoChunks,
} from './audioPurge';

export type SanitizeAudioResult = {
  bytes: Uint8Array;
  format: VaultDetectedFormat;
  mimeType: string;
  notesFr: string[];
};

export {
  isVaultAudioFormatSanitizable,
  stripMp3Tags,
  stripWavInfoChunks,
} from './audioPurge';

export async function sanitizeAudio(
  input: Uint8Array,
  format: VaultDetectedFormat,
): Promise<SanitizeAudioResult> {
  let cleaned: Uint8Array;
  const outFormat: VaultDetectedFormat = format;
  let mimeType: string;
  const notesFr: string[] = [];

  if (!isVaultAudioFormatSanitizable(format)) {
    // Honest fail-closed: Ogg / unknown — cannot prove comment packets are gone.
    throw new Error(FORENSIC_AUDIO_FAIL);
  }

  if (format === 'wav') {
    cleaned = stripWavInfoChunks(input);
    mimeType = 'audio/wav';
    notesFr.push(
      'Audio WAV: conteneur RIFF reconstruit (LIST/INFO retirés) — PCM conservé.',
    );
  } else if (format === 'mp3') {
    cleaned = stripMp3Tags(input);
    mimeType = 'audio/mpeg';
    notesFr.push('Audio MP3: ID3v2/v1 retirés — trames MPEG neutres.');
  } else if (format === 'm4a') {
    try {
      cleaned = stripMp4ContainerMetadata(input).bytes;
    } catch {
      throw new Error('Échec du nettoyage audio M4A (atomes ISO BMFF).');
    }
    mimeType = 'audio/mp4';
    notesFr.push('Audio M4A: atomes udta/meta/gps retirés (remux conteneur).');
  } else {
    throw new Error(FORENSIC_AUDIO_FAIL);
  }

  try {
    assertAudioHeadersClean(cleaned);
  } catch {
    wipeBytes(cleaned);
    throw new Error(FORENSIC_AUDIO_FAIL);
  }

  return { bytes: cleaned, format: outFormat, mimeType, notesFr };
}
