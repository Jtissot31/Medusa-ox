/**
 * Sender Keys (Signal-style) — Phase 3 local architecture.
 *
 * Each participant encrypts once with their own group chain key.
 * Only members holding a distribution copy can decrypt that sender's messages.
 * Delivery uses Phase 4 onion relays; this module seals group payloads.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { x25519 } from '@noble/curves/ed25519.js';
import * as Crypto from 'expo-crypto';

import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../crypto/bytes';
import type { SenderKeyRecord } from '../conversations/types';

const CHAIN_INFO = utf8('MEDUSA-OX-SENDER-CHAIN-v1');
const MSG_INFO = utf8('MEDUSA-OX-SENDER-MSG-v1');
const SEAL_INFO = utf8('MEDUSA-OX-SENDER-SEAL-v1');
const INVITE_SEAL_INFO = utf8('MEDUSA-OX-INVITE-SEAL-v1');

export type SenderKeyDistribution = {
  ownerFingerprint: string;
  chainKeyHex: string;
  messageNumber: number;
};

export type SealedSenderKey = {
  /** Ephemeral X25519 public key (hex) for ECDH unwrap, or omit when token-sealed. */
  ephX25519PublicKeyHex?: string;
  ciphertextHex: string;
  nonceHex: string;
};

export async function createSenderChainKey(): Promise<Uint8Array> {
  return Crypto.getRandomBytesAsync(32);
}

export function ratchetChainKey(chainKey: Uint8Array): {
  nextChainKey: Uint8Array;
  messageKey: Uint8Array;
} {
  const messageKey = hmac(sha256, chainKey, MSG_INFO);
  const nextChainKey = hmac(sha256, chainKey, CHAIN_INFO);
  return { nextChainKey, messageKey };
}

/**
 * Encrypt plaintext once with the current chain key, then ratchet.
 * Returns ciphertext + updated record fields (caller persists).
 */
export function encryptWithSenderKey(
  record: SenderKeyRecord,
  plaintext: Uint8Array,
): {
  ciphertextHex: string;
  nonceHex: string;
  messageNumber: number;
  nextRecord: SenderKeyRecord;
} {
  const chainKey = hexToBytes(record.chainKeyHex);
  try {
    const { nextChainKey, messageKey } = ratchetChainKey(chainKey);
    const nonce = sha256(utf8(`ox-sk-nonce:${record.conversationId}:${record.messageNumber}`)).slice(
      0,
      12,
    );
    const aes = gcm(messageKey, nonce);
    const ciphertext = aes.encrypt(plaintext);
    wipeBytes(messageKey);
    const nextRecord: SenderKeyRecord = {
      ...record,
      chainKeyHex: bytesToHex(nextChainKey),
      messageNumber: record.messageNumber + 1,
      updatedAt: Date.now(),
    };
    wipeBytes(nextChainKey);
    return {
      ciphertextHex: bytesToHex(ciphertext),
      nonceHex: bytesToHex(nonce),
      messageNumber: record.messageNumber,
      nextRecord,
    };
  } finally {
    wipeBytes(chainKey);
  }
}

export function decryptWithSenderKey(
  record: SenderKeyRecord,
  ciphertextHex: string,
  nonceHex: string,
  expectedMessageNumber: number,
): { plaintext: Uint8Array; nextRecord: SenderKeyRecord } {
  if (expectedMessageNumber !== record.messageNumber) {
    throw new Error('Numéro de message Sender Key hors séquence (Phase 3: pas de catch-up).');
  }
  const chainKey = hexToBytes(record.chainKeyHex);
  try {
    const { nextChainKey, messageKey } = ratchetChainKey(chainKey);
    const nonce = hexToBytes(nonceHex);
    const aes = gcm(messageKey, nonce);
    const plaintext = aes.decrypt(hexToBytes(ciphertextHex));
    wipeBytes(messageKey);
    const nextRecord: SenderKeyRecord = {
      ...record,
      chainKeyHex: bytesToHex(nextChainKey),
      messageNumber: record.messageNumber + 1,
      updatedAt: Date.now(),
    };
    wipeBytes(nextChainKey);
    return { plaintext, nextRecord };
  } finally {
    wipeBytes(chainKey);
  }
}

/** Seal a distribution to a peer via ephemeral X25519 ECDH + HKDF + AES-GCM. */
export async function sealSenderKeyForPeer(
  distribution: SenderKeyDistribution,
  peerX25519PublicKeyHex: string,
): Promise<SealedSenderKey> {
  const ephSecret = await Crypto.getRandomBytesAsync(32);
  const ephPublic = x25519.getPublicKey(ephSecret);
  const peerPk = hexToBytes(peerX25519PublicKeyHex);
  const shared = x25519.getSharedSecret(ephSecret, peerPk);
  wipeBytes(ephSecret);
  try {
    const key = hkdf(sha256, shared, undefined, SEAL_INFO, 32);
    const nonce = await Crypto.getRandomBytesAsync(12);
    const aes = gcm(key, nonce);
    const plaintext = utf8(JSON.stringify(distribution));
    const ciphertext = aes.encrypt(plaintext);
    wipeBytes(key);
    return {
      ephX25519PublicKeyHex: bytesToHex(ephPublic),
      ciphertextHex: bytesToHex(ciphertext),
      nonceHex: bytesToHex(nonce),
    };
  } finally {
    wipeBytes(shared);
  }
}

export function openSenderKeyFromPeer(
  sealed: SealedSenderKey,
  myX25519SecretKey: Uint8Array,
): SenderKeyDistribution {
  if (!sealed.ephX25519PublicKeyHex) {
    throw new Error('Sceau ECDH incomplet.');
  }
  const ephPk = hexToBytes(sealed.ephX25519PublicKeyHex);
  const shared = x25519.getSharedSecret(myX25519SecretKey, ephPk);
  try {
    const key = hkdf(sha256, shared, undefined, SEAL_INFO, 32);
    const aes = gcm(key, hexToBytes(sealed.nonceHex));
    const plaintext = aes.decrypt(hexToBytes(sealed.ciphertextHex));
    wipeBytes(key);
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as SenderKeyDistribution;
    if (!parsed.ownerFingerprint || !parsed.chainKeyHex) {
      throw new Error('Distribution Sender Key invalide.');
    }
    return parsed;
  } finally {
    wipeBytes(shared);
  }
}

/**
 * Capability-URL seal: anyone holding the invite token can unwrap the creator's
 * initial Sender Key distribution (offline group invite QR).
 */
export async function sealSenderKeyWithInviteToken(
  distribution: SenderKeyDistribution,
  token: string,
): Promise<SealedSenderKey> {
  const key = hkdf(sha256, utf8(token), undefined, INVITE_SEAL_INFO, 32);
  const nonce = await Crypto.getRandomBytesAsync(12);
  try {
    const aes = gcm(key, nonce);
    const ciphertext = aes.encrypt(utf8(JSON.stringify(distribution)));
    return {
      ciphertextHex: bytesToHex(ciphertext),
      nonceHex: bytesToHex(nonce),
    };
  } finally {
    wipeBytes(key);
  }
}

export function openSenderKeyWithInviteToken(
  sealed: SealedSenderKey,
  token: string,
): SenderKeyDistribution {
  const key = hkdf(sha256, utf8(token), undefined, INVITE_SEAL_INFO, 32);
  try {
    const aes = gcm(key, hexToBytes(sealed.nonceHex));
    const plaintext = aes.decrypt(hexToBytes(sealed.ciphertextHex));
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as SenderKeyDistribution;
    if (!parsed.ownerFingerprint || !parsed.chainKeyHex) {
      throw new Error('Distribution Sender Key (jeton) invalide.');
    }
    return parsed;
  } finally {
    wipeBytes(key);
  }
}

/** Derive a DM root secret (stored for Phase 4 messaging — not used for relay yet). */
export function deriveDmRootKey(
  myX25519SecretKey: Uint8Array,
  peerX25519PublicKeyHex: string,
  conversationId: string,
): Uint8Array {
  const shared = x25519.getSharedSecret(
    myX25519SecretKey,
    hexToBytes(peerX25519PublicKeyHex),
  );
  try {
    return hkdf(
      sha256,
      shared,
      utf8(conversationId),
      utf8('MEDUSA-OX-DM-ROOT-v1'),
      32,
    );
  } finally {
    wipeBytes(shared);
  }
}

/**
 * Derive a session-epoch key from the shared DM root.
 * Epoch 0 is the legacy/base root (copy) — keeps older envelopes decryptable.
 * Higher epochs are HKDF-separated so rotation does not wipe history or contacts.
 */
export function deriveDmEpochKey(
  rootKey: Uint8Array,
  epoch: number,
): Uint8Array {
  if (!Number.isFinite(epoch) || epoch <= 0) {
    return new Uint8Array(rootKey);
  }
  return hkdf(
    sha256,
    rootKey,
    utf8(`epoch:${Math.floor(epoch)}`),
    utf8('MEDUSA-OX-DM-EPOCH-v1'),
    32,
  );
}

export function distributionFromRecord(record: SenderKeyRecord): SenderKeyDistribution {
  return {
    ownerFingerprint: record.ownerFingerprint,
    chainKeyHex: record.chainKeyHex,
    messageNumber: record.messageNumber,
  };
}

export function recordFromDistribution(
  conversationId: string,
  distribution: SenderKeyDistribution,
): SenderKeyRecord {
  return {
    conversationId,
    ownerFingerprint: distribution.ownerFingerprint,
    chainKeyHex: distribution.chainKeyHex,
    messageNumber: distribution.messageNumber,
    updatedAt: Date.now(),
  };
}
