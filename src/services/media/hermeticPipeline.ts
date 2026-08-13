/**
 * End-to-end hermetic outbound pipeline:
 * strip metadata → AES-GCM chunk encrypt → ciphertext staging → OXMEDIA:2 body.
 */

import type { IdentityKeypair } from '../../crypto';
import { wipeBytes } from '../../crypto/bytes';
import { sendConversationMessage } from '../../network/messaging';

import { hermeticBlobStore } from './ciphertextBlobStore';
import {
  encodeHermeticMediaMessage,
  newBlobId,
  type HermeticMediaPayload,
} from './hermeticMediaMessage';
import { stripMediaMetadata } from './metadataStripper';
import { encryptMediaStreaming } from './streamingMediaCipher';
import type { MediaKind } from '../../vault/mediaTypes';

export type HermeticSendProgress = {
  phase: 'strip' | 'encrypt' | 'upload' | 'send' | 'done';
  ratio: number;
};

export type HermeticPipelineInput = {
  bytes: Uint8Array;
  kind?: MediaKind | null;
  /** Instant UI placeholder (hex color or blurhash) — never secrets. */
  placeholder?: string | null;
};

/**
 * Build OXMEDIA:2 payload without sending (for optimistic UI / tests).
 */
export async function prepareHermeticMediaPayload(
  input: HermeticPipelineInput,
  onProgress?: (p: HermeticSendProgress) => void,
): Promise<{ payload: HermeticMediaPayload; notesFr: string[] }> {
  onProgress?.({ phase: 'strip', ratio: 0.05 });
  const stripped = await stripMediaMetadata(input.bytes, input.kind ?? null);
  onProgress?.({ phase: 'encrypt', ratio: 0.15 });

  const encrypted = await encryptMediaStreaming(stripped.bytes, {
    onProgress: (r) => onProgress?.({ phase: 'encrypt', ratio: 0.15 + r * 0.45 }),
  });
  wipeBytes(stripped.bytes);

  onProgress?.({ phase: 'upload', ratio: 0.65 });
  const blobId = await newBlobId();
  const store = await hermeticBlobStore.put(blobId, encrypted.blob);
  wipeBytes(encrypted.blob);

  const payload: HermeticMediaPayload = {
    v: 2,
    kind: stripped.kind,
    mimeType: stripped.mimeType,
    filename: stripped.filename,
    keyHex: encrypted.keyHex,
    ivHex: encrypted.ivHex,
    sizeBytes: input.bytes.byteLength,
    chunkCount: encrypted.chunkCount,
    store,
    placeholder: input.placeholder ?? null,
  };

  onProgress?.({ phase: 'send', ratio: 0.9 });
  return { payload, notesFr: stripped.notesFr };
}

export async function sendHermeticMediaMessage(
  identity: IdentityKeypair,
  conversationId: string,
  input: HermeticPipelineInput,
  onProgress?: (p: HermeticSendProgress) => void,
): Promise<HermeticMediaPayload> {
  const { payload } = await prepareHermeticMediaPayload(input, onProgress);
  const body = encodeHermeticMediaMessage(payload);
  await sendConversationMessage(identity, conversationId, body);
  onProgress?.({ phase: 'done', ratio: 1 });
  return payload;
}

/** Fetch ciphertext + decrypt to RAM for inbound display. */
export async function materializeHermeticPlaintext(
  payload: HermeticMediaPayload,
  onProgress?: (ratio: number) => void,
): Promise<Uint8Array> {
  const { decryptMediaStreaming } = await import('./streamingMediaCipher');
  onProgress?.(0.1);
  const cipher = await hermeticBlobStore.get(payload.store);
  onProgress?.(0.4);
  const plain = await decryptMediaStreaming(
    cipher,
    payload.keyHex,
    payload.ivHex,
    { onProgress: (r) => onProgress?.(0.4 + r * 0.6) },
  );
  wipeBytes(cipher);
  return plain;
}
