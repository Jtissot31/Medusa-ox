/**
 * Out-of-band AES-256-GCM for media blobs.
 *
 * Ephemeral MediaKey + IV live in RAM only; ciphertext may leave the device.
 * Chunked pipeline (default 1 MiB): encrypt chunk N+1 while uploading chunk N
 * via overlapping promises — JS remains cooperative with yield points
 * (InteractionManager / setTimeout). Not a native JSI worker thread.
 *
 * Chunk wire format (concatenated):
 *   [u32be index][u32be cipherLen][ciphertext||tag]
 * Final envelope also stores chunkCount in clear header metadata (E2EE message).
 */

import { gcm } from '@noble/ciphers/aes.js';
import * as Crypto from 'expo-crypto';
import { InteractionManager } from 'react-native';

import { bytesToHex, hexToBytes, wipeBytes } from '../../crypto/bytes';

/** Default chunk plaintext size (~1 MiB). */
export const MEDIA_CHUNK_BYTES = 1 * 1024 * 1024;

export type MediaEphemeralKey = {
  key: Uint8Array;
  /** 12-byte base IV; per-chunk IV = base[0..7] || u32be(chunkIndex). */
  iv: Uint8Array;
};

export type EncryptedChunk = {
  index: number;
  ciphertext: Uint8Array;
};

export type StreamingEncryptResult = {
  /** Full concatenated chunk frames (for staging upload). */
  blob: Uint8Array;
  chunkCount: number;
  keyHex: string;
  ivHex: string;
};

export type ProgressFn = (ratio: number) => void;

function afterInteractions(): Promise<void> {
  return new Promise((resolve) => {
    InteractionManager.runAfterInteractions(() => resolve());
  });
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function createEphemeralMediaKey(): Promise<MediaEphemeralKey> {
  const key = await Crypto.getRandomBytesAsync(32);
  const iv = await Crypto.getRandomBytesAsync(12);
  return { key, iv };
}

/** Derive per-chunk 12-byte IV from base IV + chunk index (unique under one key). */
export function chunkIv(baseIv: Uint8Array, chunkIndex: number): Uint8Array {
  if (baseIv.byteLength !== 12) {
    throw new Error('IV média invalide (12 octets requis).');
  }
  const out = new Uint8Array(12);
  out.set(baseIv.subarray(0, 8), 0);
  out[8] = (chunkIndex >>> 24) & 0xff;
  out[9] = (chunkIndex >>> 16) & 0xff;
  out[10] = (chunkIndex >>> 8) & 0xff;
  out[11] = chunkIndex & 0xff;
  return out;
}

export function encryptChunk(
  key: Uint8Array,
  baseIv: Uint8Array,
  index: number,
  plain: Uint8Array,
): Uint8Array {
  const iv = chunkIv(baseIv, index);
  try {
    const aes = gcm(key, iv);
    return aes.encrypt(plain);
  } finally {
    wipeBytes(iv);
  }
}

export function decryptChunk(
  key: Uint8Array,
  baseIv: Uint8Array,
  index: number,
  ciphertext: Uint8Array,
): Uint8Array {
  const iv = chunkIv(baseIv, index);
  try {
    const aes = gcm(key, iv);
    return aes.decrypt(ciphertext);
  } finally {
    wipeBytes(iv);
  }
}

function frameChunk(index: number, ciphertext: Uint8Array): Uint8Array {
  const frame = new Uint8Array(8 + ciphertext.byteLength);
  frame[0] = (index >>> 24) & 0xff;
  frame[1] = (index >>> 16) & 0xff;
  frame[2] = (index >>> 8) & 0xff;
  frame[3] = index & 0xff;
  const len = ciphertext.byteLength;
  frame[4] = (len >>> 24) & 0xff;
  frame[5] = (len >>> 16) & 0xff;
  frame[6] = (len >>> 8) & 0xff;
  frame[7] = len & 0xff;
  frame.set(ciphertext, 8);
  return frame;
}

/**
 * Encrypt plaintext in chunks. Overlaps encrypt(next) with an optional
 * `onChunkReady` upload of the previous chunk (pipelined).
 */
export async function encryptMediaStreaming(
  plaintext: Uint8Array,
  options?: {
    chunkSize?: number;
    onProgress?: ProgressFn;
    /** Called when a framed chunk is ready — may return a promise (upload). */
    onChunkReady?: (chunk: EncryptedChunk, frame: Uint8Array) => void | Promise<void>;
  },
): Promise<StreamingEncryptResult> {
  await afterInteractions();
  const chunkSize = options?.chunkSize ?? MEDIA_CHUNK_BYTES;
  const ephemeral = await createEphemeralMediaKey();
  const frames: Uint8Array[] = [];
  const total = plaintext.byteLength;
  const chunkCount = Math.max(1, Math.ceil(total / chunkSize) || 1);

  let uploadPrev: Promise<void> = Promise.resolve();

  try {
    for (let index = 0; index < chunkCount; index += 1) {
      const start = index * chunkSize;
      const end = Math.min(total, start + chunkSize);
      const slice =
        total === 0 && index === 0
          ? new Uint8Array(0)
          : plaintext.subarray(start, end);

      await yieldToEventLoop();
      const ciphertext = encryptChunk(ephemeral.key, ephemeral.iv, index, slice);
      const frame = frameChunk(index, ciphertext);
      frames.push(frame);

      const chunk: EncryptedChunk = { index, ciphertext };
      if (options?.onChunkReady) {
        // Pipeline: kick off upload without awaiting previous until next encrypt done.
        const job = Promise.resolve(options.onChunkReady(chunk, frame));
        uploadPrev = uploadPrev.then(() => job);
      }

      options?.onProgress?.((index + 1) / chunkCount);
    }

    await uploadPrev;

    const blobLen = frames.reduce((n, f) => n + f.byteLength, 0);
    const blob = new Uint8Array(blobLen);
    let o = 0;
    for (const f of frames) {
      blob.set(f, o);
      o += f.byteLength;
    }

    return {
      blob,
      chunkCount,
      keyHex: bytesToHex(ephemeral.key),
      ivHex: bytesToHex(ephemeral.iv),
    };
  } finally {
    wipeBytes(ephemeral.key);
    wipeBytes(ephemeral.iv);
  }
}

/** Decrypt a framed streaming blob back to plaintext (RAM). */
export async function decryptMediaStreaming(
  blob: Uint8Array,
  keyHex: string,
  ivHex: string,
  options?: { onProgress?: ProgressFn },
): Promise<Uint8Array> {
  await afterInteractions();
  const key = hexToBytes(keyHex);
  const iv = hexToBytes(ivHex);
  if (key.byteLength !== 32 || iv.byteLength !== 12) {
    wipeBytes(key);
    wipeBytes(iv);
    throw new Error('Clé / IV média invalides.');
  }

  const plains: Uint8Array[] = [];
  let offset = 0;
  let index = 0;
  try {
    while (offset < blob.byteLength) {
      if (offset + 8 > blob.byteLength) {
        throw new Error('Blob média tronqué.');
      }
      const idx =
        ((blob[offset]! << 24) |
          (blob[offset + 1]! << 16) |
          (blob[offset + 2]! << 8) |
          blob[offset + 3]!) >>>
        0;
      const len =
        ((blob[offset + 4]! << 24) |
          (blob[offset + 5]! << 16) |
          (blob[offset + 6]! << 8) |
          blob[offset + 7]!) >>>
        0;
      offset += 8;
      if (len <= 0 || offset + len > blob.byteLength) {
        throw new Error('Chunk média malformé.');
      }
      if (idx !== index) {
        throw new Error('Index de chunk média incohérent.');
      }
      const cipher = blob.subarray(offset, offset + len);
      offset += len;
      await yieldToEventLoop();
      plains.push(decryptChunk(key, iv, idx, cipher));
      index += 1;
      options?.onProgress?.(offset / blob.byteLength);
    }

    const total = plains.reduce((n, p) => n + p.byteLength, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of plains) {
      out.set(p, o);
      o += p.byteLength;
      wipeBytes(p);
    }
    return out;
  } finally {
    wipeBytes(key);
    wipeBytes(iv);
  }
}
