/**
 * Onion unwrap for relay hops — sealed blobs only; never decrypts end-to-end content.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

const ONION_INFO = new TextEncoder().encode('MEDUSA-OX-ONION-v1');

export type SealedOnionCell = {
  ephX25519PublicKeyHex: string;
  nonceHex: string;
  ciphertextHex: string;
};

export type OnionPlain = {
  v: 1;
  nextNodeId: string | null;
  recipientFingerprint: string | null;
  /** Nested SealedOnionCell JSON, or sealed message envelope JSON at exit. */
  payload: string;
};

function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.trim().toLowerCase();
  if (!/^[0-9a-f]*$/.test(normalized) || normalized.length % 2 !== 0) {
    throw new Error('Hex invalide.');
  }
  return Uint8Array.from(Buffer.from(normalized, 'hex'));
}

function wipe(bytes: Uint8Array): void {
  bytes.fill(0);
}

export function isSealedOnionCell(value: unknown): value is SealedOnionCell {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.ephX25519PublicKeyHex === 'string' &&
    typeof v.nonceHex === 'string' &&
    typeof v.ciphertextHex === 'string'
  );
}

export function unwrapOnionLayer(
  cell: SealedOnionCell,
  nodeSecretKey: Uint8Array,
): OnionPlain {
  const ephPk = hexToBytes(cell.ephX25519PublicKeyHex);
  const shared = x25519.getSharedSecret(nodeSecretKey, ephPk);
  try {
    const key = hkdf(sha256, shared, undefined, ONION_INFO, 32);
    try {
      const aes = gcm(key, hexToBytes(cell.nonceHex));
      const plaintext = aes.decrypt(hexToBytes(cell.ciphertextHex));
      const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as OnionPlain;
      if (parsed.v !== 1 || typeof parsed.payload !== 'string') {
        throw new Error('Couche oignon invalide.');
      }
      return parsed;
    } finally {
      wipe(key);
    }
  } finally {
    wipe(shared);
  }
}
