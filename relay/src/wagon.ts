/**
 * Shared wagon crypto for the Node relay (mirrors client ObfuscatedTransport).
 * Dummy wagons are discarded in RAM — never enqueued to mailbox/disk.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const WAGON_SIZE = 2048;
const NONCE_SIZE = 12;
const GCM_TAG_SIZE = 16;
const WAGON_PLAIN_SIZE = WAGON_SIZE - NONCE_SIZE - GCM_TAG_SIZE;
const HEADER_SIZE = 3;
const WAGON_MAX_PAYLOAD = WAGON_PLAIN_SIZE - HEADER_SIZE;

const WAGON_KEY = createHash('sha256')
  .update('MEDUSA-OX-TRAIN-WAGON-v1')
  .digest();

export type UnpackedWagon =
  | { type: 'real'; payload: Buffer }
  | { type: 'dummy' };

function wipe(buf: Buffer | Uint8Array): void {
  buf.fill(0);
}

export function unpackWagonHex(wagonHex: string): UnpackedWagon {
  if (!/^[0-9a-fA-F]+$/.test(wagonHex) || wagonHex.length !== WAGON_SIZE * 2) {
    throw new Error(`Wagon: taille hex invalide (${wagonHex.length / 2}).`);
  }
  const wagon = Buffer.from(wagonHex, 'hex');
  try {
    return unpackWagon(wagon);
  } finally {
    wipe(wagon);
  }
}

export function unpackWagon(wagon: Buffer): UnpackedWagon {
  if (wagon.length !== WAGON_SIZE) {
    throw new Error(`Wagon: taille ${wagon.length} ≠ ${WAGON_SIZE}.`);
  }
  const nonce = wagon.subarray(0, NONCE_SIZE);
  const sealed = wagon.subarray(NONCE_SIZE);
  const ciphertext = sealed.subarray(0, sealed.length - GCM_TAG_SIZE);
  const tag = sealed.subarray(sealed.length - GCM_TAG_SIZE);
  const decipher = createDecipheriv('aes-256-gcm', WAGON_KEY, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  try {
    const kind = plain[0];
    const len = plain.readUInt16BE(1);
    if (kind === 0x00) {
      return { type: 'dummy' };
    }
    if (kind !== 0x01) {
      throw new Error('En-tête wagon inconnu.');
    }
    if (len > WAGON_MAX_PAYLOAD || HEADER_SIZE + len > plain.length) {
      throw new Error('Longueur payload wagon invalide.');
    }
    const payload = Buffer.from(plain.subarray(HEADER_SIZE, HEADER_SIZE + len));
    return { type: 'real', payload };
  } finally {
    wipe(plain);
  }
}

/** Test helper — pack a wagon (not used on hot path). */
export function packWagon(
  type: 'real' | 'dummy',
  payload: Buffer | null,
): Buffer {
  const plain = Buffer.alloc(WAGON_PLAIN_SIZE);
  if (type === 'real') {
    if (!payload) {
      throw new Error('Wagon réel sans payload.');
    }
    if (payload.length > WAGON_MAX_PAYLOAD) {
      throw new Error('Payload wagon trop long.');
    }
    plain[0] = 0x01;
    plain.writeUInt16BE(payload.length, 1);
    payload.copy(plain, HEADER_SIZE);
    randomBytes(WAGON_PLAIN_SIZE - HEADER_SIZE - payload.length).copy(
      plain,
      HEADER_SIZE + payload.length,
    );
  } else {
    plain[0] = 0x00;
    plain.writeUInt16BE(0, 1);
    randomBytes(WAGON_PLAIN_SIZE - HEADER_SIZE).copy(plain, HEADER_SIZE);
  }
  const nonce = randomBytes(NONCE_SIZE);
  const cipher = createCipheriv('aes-256-gcm', WAGON_KEY, nonce);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  wipe(plain);
  return Buffer.concat([nonce, ciphertext, tag]);
}
