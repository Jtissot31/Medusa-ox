/**
 * OXMEDIA:2 — hermetic out-of-band media envelope.
 * MediaKey + IV travel only on the existing E2EE text channel.
 * Ciphertext lives on relay blob store or inline (fallback).
 *
 * Does not import vault/mediaMessage (avoid cycles with vault send path).
 */

import { bytesToHex } from '../../crypto/bytes';
import * as Crypto from 'expo-crypto';
import type { MediaKind } from '../../vault/mediaTypes';

export const HERMETIC_MEDIA_PREFIX = 'OXMEDIA:2:';
export const LEGACY_VAULT_MEDIA_PREFIX = 'OXMEDIA:1:';

export type HermeticStoreRef =
  | { mode: 'relay'; blobId: string; url: string }
  | { mode: 'inline'; blobId: string; ciphertextBase64: string };

export type HermeticMediaPayload = {
  v: 2;
  kind: MediaKind;
  mimeType: string;
  /** Random UUID filename — never the original name. */
  filename: string;
  keyHex: string;
  ivHex: string;
  sizeBytes: number;
  chunkCount: number;
  store: HermeticStoreRef;
  /** Optional lightweight placeholder (color hex or blurhash string). */
  placeholder?: string | null;
};

export function encodeHermeticMediaMessage(payload: HermeticMediaPayload): string {
  return `${HERMETIC_MEDIA_PREFIX}${JSON.stringify(payload)}`;
}

export function parseHermeticMediaMessage(body: string): HermeticMediaPayload | null {
  if (!body.startsWith(HERMETIC_MEDIA_PREFIX)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      body.slice(HERMETIC_MEDIA_PREFIX.length),
    ) as Partial<HermeticMediaPayload>;
    if (
      !parsed ||
      parsed.v !== 2 ||
      (parsed.kind !== 'image' &&
        parsed.kind !== 'video' &&
        parsed.kind !== 'audio' &&
        parsed.kind !== 'file') ||
      typeof parsed.mimeType !== 'string' ||
      typeof parsed.filename !== 'string' ||
      typeof parsed.keyHex !== 'string' ||
      typeof parsed.ivHex !== 'string' ||
      typeof parsed.sizeBytes !== 'number' ||
      typeof parsed.chunkCount !== 'number' ||
      !parsed.store ||
      (parsed.store.mode !== 'relay' && parsed.store.mode !== 'inline')
    ) {
      return null;
    }
    if (parsed.store.mode === 'relay') {
      if (
        typeof parsed.store.blobId !== 'string' ||
        typeof parsed.store.url !== 'string'
      ) {
        return null;
      }
    } else if (
      typeof parsed.store.blobId !== 'string' ||
      typeof parsed.store.ciphertextBase64 !== 'string'
    ) {
      return null;
    }
    return {
      v: 2,
      kind: parsed.kind,
      mimeType: parsed.mimeType,
      filename: parsed.filename,
      keyHex: parsed.keyHex,
      ivHex: parsed.ivHex,
      sizeBytes: parsed.sizeBytes,
      chunkCount: parsed.chunkCount,
      store: parsed.store as HermeticStoreRef,
      placeholder:
        typeof parsed.placeholder === 'string' ? parsed.placeholder : null,
    };
  } catch {
    return null;
  }
}

export function hermeticMediaDisplayLabel(payload: HermeticMediaPayload): string {
  if (payload.kind === 'image') {
    return 'Photo sécurisée';
  }
  if (payload.kind === 'video') {
    return 'Vidéo sécurisée';
  }
  if (payload.kind === 'audio') {
    return 'Audio sécurisé';
  }
  return 'Fichier sécurisé';
}

export function isAnyMediaMessage(body: string): boolean {
  return (
    body.startsWith(HERMETIC_MEDIA_PREFIX) ||
    body.startsWith(LEGACY_VAULT_MEDIA_PREFIX)
  );
}

export function mediaMessageLabelFr(body: string): string | null {
  const h = parseHermeticMediaMessage(body);
  if (h) {
    return hermeticMediaDisplayLabel(h);
  }
  if (body.startsWith(LEGACY_VAULT_MEDIA_PREFIX)) {
    try {
      const parsed = JSON.parse(
        body.slice(LEGACY_VAULT_MEDIA_PREFIX.length),
      ) as { kind?: string; filename?: string | null };
      const name =
        typeof parsed.filename === 'string' ? parsed.filename.trim() : '';
      if (parsed.kind === 'image') {
        return name ? `Photo · ${name}` : 'Photo';
      }
      if (parsed.kind === 'video') {
        return name ? `Vidéo · ${name}` : 'Vidéo';
      }
      if (parsed.kind === 'audio') {
        return name ? `Audio · ${name}` : 'Audio';
      }
      if (parsed.kind === 'file') {
        return name ? `Fichier · ${name}` : 'Fichier';
      }
    } catch {
      /* fall through */
    }
    return 'Média';
  }
  return null;
}

export async function newBlobId(): Promise<string> {
  if (typeof Crypto.randomUUID === 'function') {
    return Crypto.randomUUID();
  }
  const bytes = await Crypto.getRandomBytesAsync(16);
  return bytesToHex(bytes);
}
