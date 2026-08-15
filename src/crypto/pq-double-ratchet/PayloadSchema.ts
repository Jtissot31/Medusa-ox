/**
 * Wire JSON payload format for PQ double-ratchet messages.
 *
 * All hex fields are lowercase. `v` must be 1 for this schema.
 */
import type { CipherSuite } from './PQCryptoPrimitives';

export const PQ_RATCHET_WIRE_VERSION = 1 as const;

export type SessionInitWirePayload = {
  v: typeof PQ_RATCHET_WIRE_VERSION;
  kind: 'session_init';
  conversationId: string;
  x25519PublicKeyHex: string;
  mlKemPublicKeyHex: string;
  cipher: CipherSuite;
};

export type RatchetHeaderWire = {
  x25519EphPubHex: string;
  mlKemCtHex: string;
};

export type EncryptedBodyWire = {
  cipher: CipherSuite;
  nonceHex: string;
  ciphertextHex: string;
};

export type RatchetMessageWirePayload = {
  v: typeof PQ_RATCHET_WIRE_VERSION;
  kind: 'message';
  conversationId: string;
  /** Message number on the sending chain. */
  n: number;
  /** Previous sending chain length (Signal-style PN). */
  pn: number;
  header: RatchetHeaderWire;
  body: EncryptedBodyWire;
};

export type PqRatchetWirePayload = SessionInitWirePayload | RatchetMessageWirePayload;

export function isSessionInitPayload(
  payload: PqRatchetWirePayload,
): payload is SessionInitWirePayload {
  return payload.kind === 'session_init';
}

export function isRatchetMessagePayload(
  payload: PqRatchetWirePayload,
): payload is RatchetMessageWirePayload {
  return payload.kind === 'message';
}

export function parseWirePayload(json: string): PqRatchetWirePayload {
  const parsed = JSON.parse(json) as Partial<PqRatchetWirePayload>;
  if (parsed.v !== PQ_RATCHET_WIRE_VERSION || typeof parsed.kind !== 'string') {
    throw new Error('Charge utile PQ ratchet invalide.');
  }
  if (parsed.kind === 'session_init') {
    if (
      typeof parsed.conversationId !== 'string' ||
      typeof parsed.x25519PublicKeyHex !== 'string' ||
      typeof parsed.mlKemPublicKeyHex !== 'string' ||
      (parsed.cipher !== 'aes-gcm' && parsed.cipher !== 'xchacha20')
    ) {
      throw new Error('Session init PQ ratchet invalide.');
    }
    return parsed as SessionInitWirePayload;
  }
  if (parsed.kind === 'message') {
    const msg = parsed as Partial<RatchetMessageWirePayload>;
    if (
      typeof msg.conversationId !== 'string' ||
      typeof msg.n !== 'number' ||
      typeof msg.pn !== 'number' ||
      !msg.header ||
      typeof msg.header.x25519EphPubHex !== 'string' ||
      typeof msg.header.mlKemCtHex !== 'string' ||
      !msg.body ||
      typeof msg.body.nonceHex !== 'string' ||
      typeof msg.body.ciphertextHex !== 'string' ||
      (msg.body.cipher !== 'aes-gcm' && msg.body.cipher !== 'xchacha20')
    ) {
      throw new Error('Message PQ ratchet invalide.');
    }
    return msg as RatchetMessageWirePayload;
  }
  throw new Error('Type de charge utile PQ ratchet inconnu.');
}

export function serializeWirePayload(payload: PqRatchetWirePayload): string {
  return JSON.stringify(payload);
}
