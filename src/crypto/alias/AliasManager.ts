/**
 * OX- short alias formatting, blind-index (HMAC-SHA256), and Ed25519 ownership proofs.
 *
 * Plaintext alias never leaves the device — relay indexes only the blind index.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';

import { bytesToHex, utf8 } from '../bytes';
import { signEd25519Hex } from '../sign';

/** Default server salt — overridden by relay GET /alias/salt when reachable. */
export const DEFAULT_ALIAS_SERVER_SALT = 'MEDUSA-OX-ALIAS-SERVER-SALT-v1';

export const ALIAS_OWNERSHIP_PREFIX = 'MEDUSA-OX-ALIAS-OWNERSHIP-v1';
export const ALIAS_REGEN_PREFIX = 'MEDUSA-OX-ALIAS-REGEN-v1';

export type AliasStatus = 'ACTIVE' | 'PAUSED' | 'DELETED';

/** Enforce `OX-` prefix and uppercase canonical form. */
export function normalizeOxAlias(raw: string): string | null {
  let s = raw
    .trim()
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-')
    .replace(/\s+/g, '')
    .toUpperCase();
  if (!s) {
    return null;
  }
  if (s.startsWith('@')) {
    s = `OX-${s.slice(1)}`;
  } else if (!s.startsWith('OX-')) {
    if (s.startsWith('OX')) {
      s = `OX-${s.slice(2).replace(/^-/, '')}`;
    } else {
      s = `OX-${s}`;
    }
  }
  // Numeric: OX-XXX-XXX only (reject incomplete OX-849 / OX-849-20 from numpad).
  if (/^OX-\d{3}-\d{3}$/.test(s)) {
    return s;
  }
  if (/^OX-\d+(-\d+)*$/.test(s)) {
    return null;
  }
  // Custom alphanumeric segments: OX-VIP-99, OX-ALPHA1
  if (/^OX-[A-Z0-9]+(-[A-Z0-9]+)*$/.test(s) && s.length >= 6 && s.length <= 20) {
    return s;
  }
  return null;
}

export function formatAliasDisplay(alias: string): string {
  return normalizeOxAlias(alias) ?? alias.trim().toUpperCase();
}

/**
 * BlindIndex = HMAC-SHA256(key = Server_Salt, message = alias.toLowerCase())
 * Returns 64-char hex (SHA-256 output).
 */
export function computeBlindIndex(
  alias: string,
  salt: string = DEFAULT_ALIAS_SERVER_SALT,
): string {
  const normalized = normalizeOxAlias(alias);
  if (!normalized) {
    throw new Error('Alias OX- invalide.');
  }
  const key = utf8(salt);
  const message = utf8(normalized.toLowerCase());
  return bytesToHex(hmac(sha256, key, message));
}

/** Mint a random numeric alias: OX-XXX-XXX. */
export function generateRandomAlias(): string {
  const bytes = randomBytes(4);
  const a = ((bytes[0]! << 8) | bytes[1]!) % 1000;
  const b = ((bytes[2]! << 8) | bytes[3]!) % 1000;
  return `OX-${String(a).padStart(3, '0')}-${String(b).padStart(3, '0')}`;
}

export function buildOwnershipMessage(
  blindIndex: string,
  status: Exclude<AliasStatus, 'DELETED'>,
): Uint8Array {
  return utf8(`${ALIAS_OWNERSHIP_PREFIX}:${blindIndex}:${status}`);
}

export function buildRegenMessage(
  oldBlindIndex: string,
  newBlindIndex: string,
): Uint8Array {
  return utf8(`${ALIAS_REGEN_PREFIX}:${oldBlindIndex}:${newBlindIndex}`);
}

/**
 * Ed25519 proof of alias ownership (Master Identity Key).
 * Signs blindIndex + status so the relay can verify without plaintext alias.
 */
export function signAliasOwnership(
  alias: string,
  privateKey: Uint8Array,
  salt: string = DEFAULT_ALIAS_SERVER_SALT,
  status: Exclude<AliasStatus, 'DELETED'> = 'ACTIVE',
): string {
  const blindIndex = computeBlindIndex(alias, salt);
  return signEd25519Hex(privateKey, buildOwnershipMessage(blindIndex, status));
}

export function signAliasRegeneration(
  oldAlias: string,
  newAlias: string,
  privateKey: Uint8Array,
  salt: string = DEFAULT_ALIAS_SERVER_SALT,
): string {
  const oldBlind = computeBlindIndex(oldAlias, salt);
  const newBlind = computeBlindIndex(newAlias, salt);
  return signEd25519Hex(privateKey, buildRegenMessage(oldBlind, newBlind));
}
