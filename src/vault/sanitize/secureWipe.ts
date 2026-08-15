/**
 * Best-effort secure wipe for mobile sandboxed FS.
 * Not a true flash sector erase — overwrite with random + zeros, then unlink,
 * then verify the path is no longer readable.
 */

import * as Crypto from 'expo-crypto';
import { File as ExpoFile } from 'expo-file-system';
import { Platform } from 'react-native';

export const SECURE_WIPE_VERIFY_FAIL = 'Critical: Secure Wipe Verification Failed';

function isEphemeralUri(uri: string): boolean {
  return (
    uri.startsWith('blob:') ||
    uri.startsWith('data:') ||
    uri.startsWith('http://') ||
    uri.startsWith('https://') ||
    uri.startsWith('ph://') ||
    uri.startsWith('assets-library://') ||
    uri.startsWith('content://')
  );
}

async function overwriteFile(file: ExpoFile, size: number): Promise<void> {
  const len = Math.max(0, Math.min(size, 64 * 1024 * 1024));
  if (len <= 0) {
    return;
  }
  // Chunked overwrite to bound peak RAM.
  const chunk = 256 * 1024;
  const random = new Uint8Array(Math.min(chunk, len));
  const zeros = new Uint8Array(Math.min(chunk, len));
  let written = 0;
  const parts: Uint8Array[] = [];
  while (written < len) {
    const n = Math.min(chunk, len - written);
    const slice = random.subarray(0, n);
    const rnd = await Crypto.getRandomBytesAsync(n);
    slice.set(rnd);
    parts.push(slice.slice());
    written += n;
  }
  const randomPayload = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    randomPayload.set(p, o);
    o += p.byteLength;
  }
  file.write(randomPayload);
  // Second pass: zeros.
  written = 0;
  const zeroPayload = new Uint8Array(len);
  while (written < len) {
    const n = Math.min(chunk, len - written);
    zeroPayload.set(zeros.subarray(0, n), written);
    written += n;
  }
  file.write(zeroPayload);
}

function pathStillReadable(uri: string): boolean {
  try {
    const file = new ExpoFile(uri);
    if (!file.exists) {
      return false;
    }
    // Any successful size/bytes probe counts as readable residue.
    const size = typeof file.size === 'number' ? file.size : 0;
    if (size > 0) {
      return true;
    }
    // Empty but existing file — still a readable path.
    return file.exists;
  } catch {
    return false;
  }
}

/**
 * Overwrite (random + zeros) then delete. Verifies original is not readable.
 * Web / content URIs: best-effort revoke only (no sector wipe available).
 */
export async function secureWipePath(uri: string | null | undefined): Promise<void> {
  if (!uri || typeof uri !== 'string' || uri.length === 0) {
    return;
  }

  if (Platform.OS === 'web' || isEphemeralUri(uri)) {
    if (uri.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(uri);
      } catch {
        /* ignore */
      }
    }
    // Cannot prove flash wipe for content:// / gallery URIs — fail open on wipe,
    // fail closed only when we own a cache path we claimed to erase.
    return;
  }

  let size = 0;
  try {
    const file = new ExpoFile(uri);
    if (!file.exists) {
      return;
    }
    size = typeof file.size === 'number' ? file.size : 0;
    try {
      await overwriteFile(file, size > 0 ? size : 4096);
    } catch {
      // If overwrite fails, still attempt unlink — verification below is authoritative.
    }
    try {
      if (file.exists) {
        file.delete();
      }
    } catch {
      /* fall through to verify */
    }
  } catch {
    /* fall through to verify */
  }

  if (pathStillReadable(uri)) {
    throw new Error(SECURE_WIPE_VERIFY_FAIL);
  }
}

/** Wipe a list of temp/cache paths; stops on first verification failure. */
export async function secureWipePaths(uris: Array<string | null | undefined>): Promise<void> {
  for (const uri of uris) {
    await secureWipePath(uri);
  }
}
