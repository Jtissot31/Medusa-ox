/**
 * Client-side onion wrap (3 hops). Relays unwrap one layer each; content stays sealed.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../crypto/bytes';
import { relayFingerprintHex } from '../crypto/fingerprint';

import type {
  Circuit,
  OnionPlain,
  SealedMessageEnvelope,
  SealedOnionCell,
} from './types';

const ONION_INFO = utf8('MEDUSA-OX-ONION-v1');

async function sealLayer(
  plain: OnionPlain,
  hopX25519PublicKeyHex: string,
): Promise<SealedOnionCell> {
  const ephSecret = await Crypto.getRandomBytesAsync(32);
  const ephPublic = x25519.getPublicKey(ephSecret);
  const shared = x25519.getSharedSecret(
    ephSecret,
    hexToBytes(hopX25519PublicKeyHex),
  );
  wipeBytes(ephSecret);
  try {
    const key = hkdf(sha256, shared, undefined, ONION_INFO, 32);
    const nonce = await Crypto.getRandomBytesAsync(12);
    try {
      const aes = gcm(key, nonce);
      const ciphertext = aes.encrypt(utf8(JSON.stringify(plain)));
      return {
        ephX25519PublicKeyHex: bytesToHex(ephPublic),
        nonceHex: bytesToHex(nonce),
        ciphertextHex: bytesToHex(ciphertext),
      };
    } finally {
      wipeBytes(key);
    }
  } finally {
    wipeBytes(shared);
  }
}

/**
 * Wrap an opaque JSON-serializable payload for entry → middle → exit delivery.
 * Relays never inspect the payload — only the recipient fingerprint at exit.
 */
export async function wrapOnionPayload(
  circuit: Circuit,
  recipientFingerprint: string,
  payload: unknown,
): Promise<SealedOnionCell> {
  const sealedJson = JSON.stringify(payload);

  const exitCell = await sealLayer(
    {
      v: 1,
      nextNodeId: null,
      recipientFingerprint: relayFingerprintHex(recipientFingerprint),
      payload: sealedJson,
    },
    circuit.exit.x25519PublicKeyHex,
  );

  const middleCell = await sealLayer(
    {
      v: 1,
      nextNodeId: circuit.exit.id,
      recipientFingerprint: null,
      payload: JSON.stringify(exitCell),
    },
    circuit.middle.x25519PublicKeyHex,
  );

  return sealLayer(
    {
      v: 1,
      nextNodeId: circuit.middle.id,
      recipientFingerprint: null,
      payload: JSON.stringify(middleCell),
    },
    circuit.entry.x25519PublicKeyHex,
  );
}

/**
 * Wrap a sealed end-to-end envelope for entry → middle → exit delivery.
 */
export async function wrapOnionPacket(
  circuit: Circuit,
  recipientFingerprint: string,
  envelope: SealedMessageEnvelope,
): Promise<SealedOnionCell> {
  return wrapOnionPayload(circuit, recipientFingerprint, envelope);
}

export function parseSealedEnvelope(json: string): SealedMessageEnvelope {
  const parsed = JSON.parse(json) as SealedMessageEnvelope;
  if (parsed.v !== 1 || typeof parsed.conversationId !== 'string') {
    throw new Error('Enveloppe scellée invalide.');
  }
  if (parsed.kind === 'delivery_ack') {
    if (typeof parsed.messageId !== 'string') {
      throw new Error('Accusé de livraison invalide.');
    }
    return parsed;
  }
  const hasPq =
    parsed.pqRatchet != null &&
    typeof parsed.pqRatchet === 'object' &&
    parsed.pqRatchet.protocol === 'pq-double-ratchet-v1' &&
    typeof parsed.pqRatchet.wireJson === 'string';
  if (
    !hasPq &&
    (typeof parsed.ciphertextHex !== 'string' ||
      typeof parsed.nonceHex !== 'string')
  ) {
    throw new Error('Enveloppe scellée invalide.');
  }
  if (hasPq) {
    if (typeof parsed.ciphertextHex !== 'string') {
      parsed.ciphertextHex = '00';
    }
    if (typeof parsed.nonceHex !== 'string') {
      parsed.nonceHex = '00';
    }
  }
  return parsed;
}
