/**
 * Video sanitization: ISO BMFF remux / atom strip (no ffmpeg in Expo Go).
 * Fail-closed: residual udta/meta/GPS after strip → Forensic failure.
 */

import { stripMp4ContainerMetadata } from '../../services/media/metadataStripper';
import { wipeBytes } from '../../crypto/bytes';
import { assertMediaForensicallyClean, FORENSIC_MEDIA_FAIL } from './assertClean';

export type SanitizeVideoResult = {
  bytes: Uint8Array;
  format: 'mp4';
  mimeType: string;
  notesFr: string[];
};

export async function sanitizeVideo(input: Uint8Array): Promise<SanitizeVideoResult> {
  // No native transcoder in Expo/RN sandbox — remux by filtering dangerous atoms.
  let cleaned: Uint8Array;
  let removed: string[];
  try {
    const result = stripMp4ContainerMetadata(input);
    cleaned = result.bytes;
    removed = result.removed;
  } catch {
    throw new Error(
      'Échec du remux vidéo — strip d’atomes ISO BMFF impossible (pas de transcoder natif).',
    );
  }

  try {
    assertMediaForensicallyClean(cleaned);
  } catch {
    wipeBytes(cleaned);
    // Honest fail-closed: without full re-encode we refuse dirty video into the vault.
    throw new Error(FORENSIC_MEDIA_FAIL);
  }

  const notesFr = [
    removed.length > 0
      ? `Vidéo: atomes retirés (${[...new Set(removed)].join(', ')}).`
      : 'Vidéo: aucun atome udta/meta/gps détecté après remux.',
    'Limitation plateforme: pas de transcode ffmpeg — assert forensique fail-closed.',
  ];

  return {
    bytes: cleaned,
    format: 'mp4',
    mimeType: 'video/mp4',
    notesFr,
  };
}
