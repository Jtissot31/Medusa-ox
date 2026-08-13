/**
 * Ciphertext-only media blob store.
 * Server / relay NEVER receives MediaKey — only opaque bytes.
 *
 * Backends:
 * 1. Relay HTTP `/media-blobs/:id` (preferred when reachable)
 * 2. Inline embedding in the E2EE OXMEDIA:2 payload (fallback)
 */

import { bytesToBase64, base64ToBytes } from '../../crypto/bytes';
import { getRelayHttpUrl } from '../../network/config';

export type BlobPutResult =
  | { mode: 'relay'; blobId: string; url: string }
  | { mode: 'inline'; blobId: string; ciphertextBase64: string };

export type MediaBlobStore = {
  put(blobId: string, ciphertext: Uint8Array): Promise<BlobPutResult>;
  get(ref: BlobPutResult | { mode: 'relay'; blobId: string; url: string }): Promise<Uint8Array>;
};

const memoryStage = new Map<string, Uint8Array>();

/** In-process staging (dev / same-device). Not shared with peers. */
export const localMemoryBlobStore: MediaBlobStore = {
  async put(blobId, ciphertext) {
    memoryStage.set(blobId, ciphertext.slice());
    return {
      mode: 'inline',
      blobId,
      ciphertextBase64: bytesToBase64(ciphertext),
    };
  },
  async get(ref) {
    if (ref.mode === 'inline' && 'ciphertextBase64' in ref) {
      return base64ToBytes(ref.ciphertextBase64);
    }
    const local = memoryStage.get(ref.blobId);
    if (local) {
      return local.slice();
    }
    throw new Error('Blob média introuvable en staging local.');
  },
};

async function relayPut(
  blobId: string,
  ciphertext: Uint8Array,
): Promise<BlobPutResult | null> {
  const base = getRelayHttpUrl().replace(/\/$/, '');
  const url = `${base}/media-blobs/${encodeURIComponent(blobId)}`;
  try {
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        Accept: 'application/json',
      },
      body: ciphertext.buffer.slice(
        ciphertext.byteOffset,
        ciphertext.byteOffset + ciphertext.byteLength,
      ) as ArrayBuffer,
    });
    if (!res.ok) {
      return null;
    }
    return { mode: 'relay', blobId, url };
  } catch {
    return null;
  }
}

async function relayGet(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url, { method: 'GET' });
    if (!res.ok) {
      return null;
    }
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Prefer relay opaque blob storage; fall back to inline ciphertext in E2EE body.
 * Inline still keeps MediaKey only inside the sealed chat message — storage server
 * path is what must never see the key.
 */
export const hermeticBlobStore: MediaBlobStore = {
  async put(blobId, ciphertext) {
    const relay = await relayPut(blobId, ciphertext);
    if (relay) {
      memoryStage.set(blobId, ciphertext.slice());
      return relay;
    }
    return localMemoryBlobStore.put(blobId, ciphertext);
  },

  async get(ref) {
    if (ref.mode === 'inline' && 'ciphertextBase64' in ref) {
      return base64ToBytes(ref.ciphertextBase64);
    }
    if (ref.mode === 'relay') {
      const remote = await relayGet(ref.url);
      if (remote) {
        return remote;
      }
    }
    return localMemoryBlobStore.get(ref);
  },
};
