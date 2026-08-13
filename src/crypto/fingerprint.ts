import { sha256 } from '@noble/hashes/sha2.js';

import { bytesToHex, utf8 } from './bytes';

/**
 * Network identity = SHA-256 fingerprint of the Ed25519 public key only.
 * Never derived from phone, email, or name.
 */
export function networkFingerprint(ed25519PublicKey: Uint8Array): string {
  if (ed25519PublicKey.length !== 32) {
    throw new Error('Clé publique Ed25519 invalide.');
  }
  const digest = sha256(ed25519PublicKey);
  return `ox:${bytesToHex(digest)}`;
}

export function shortFingerprint(fingerprint: string, groups = 4): string {
  const hex = fingerprint.startsWith('ox:') ? fingerprint.slice(3) : fingerprint;
  const chunk = hex.slice(0, groups * 4);
  return chunk.match(/.{1,4}/g)?.join(' ') ?? chunk;
}

function stripFingerprint(fingerprint: string): string {
  return fingerprint.trim().toLowerCase().replace(/^ox:/, '');
}

/** Compare network fingerprints regardless of optional `ox:` prefix. */
export function fingerprintsEqual(a: string, b: string): boolean {
  return stripFingerprint(a) === stripFingerprint(b);
}

/** 64-char hex for relay mailbox routing (strips optional `ox:` prefix). */
export function relayFingerprintHex(fingerprint: string): string {
  const bare = stripFingerprint(fingerprint);
  if (!/^[0-9a-f]{64}$/.test(bare)) {
    throw new Error('Empreinte réseau invalide.');
  }
  return bare;
}

/**
 * Canonical DM conversation id — identical on both devices for the same peer pair.
 * Used when starting a 1-on-1 from a public identity QR (no invite token).
 */
export function deterministicDmConversationId(
  fingerprintA: string,
  fingerprintB: string,
): string {
  const [a, b] = [stripFingerprint(fingerprintA), stripFingerprint(fingerprintB)].sort();
  const digest = sha256(utf8(`MEDUSA-OX-DM-v1:${a}:${b}`));
  return `dm_${bytesToHex(digest).slice(0, 32)}`;
}
