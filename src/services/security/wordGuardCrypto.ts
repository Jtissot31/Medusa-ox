/**
 * Pure word-guard helpers (no Expo / SecureStore) — safe for unit tests.
 */
import { sha256 } from '@noble/hashes/sha2.js';

import { bytesToHex, utf8 } from '../../crypto/bytes';

export const WORD_GUARD_BANK_SIZE = 12;
export const WORD_GUARD_PICK_COUNT = 3;

/** Fixed French bank — public UI labels; enrollment commits to indices. */
export const WORD_GUARD_BANK: readonly string[] = [
  'soleil',
  'rivière',
  'montagne',
  'nuage',
  'forêt',
  'pierre',
  'océan',
  'étoile',
  'chemin',
  'fenêtre',
  'miroir',
  'lanterne',
] as const;

export type WordGuardBankItem = {
  id: number;
  word: string;
};

function timingSafeEqualHex(a: string, b: string): boolean {
  const aa = a.toLowerCase();
  const bb = b.toLowerCase();
  const len = Math.max(aa.length, bb.length);
  let diff = aa.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (aa.charCodeAt(i) || 0) ^ (bb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/** Deduplicate + sort word indices (order of picking does not matter). */
export function canonicalizeWordIds(ids: readonly number[]): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** True when both selections are the same unordered 3-word set (setup confirm). */
export function sameWordSet(
  a: readonly number[],
  b: readonly number[],
): boolean {
  const ca = canonicalizeWordIds(a);
  const cb = canonicalizeWordIds(b);
  if (ca.length !== cb.length) return false;
  return ca.every((id, i) => id === cb[i]);
}

export function computeWordGuardHash(
  saltHex: string,
  ids: readonly number[],
): string {
  const canonical = canonicalizeWordIds(ids);
  return bytesToHex(
    sha256(utf8(`${saltHex.toLowerCase()}\0${canonical.join(',')}`)),
  );
}

export function assertValidWordSelection(ids: readonly number[]): number[] {
  const canonical = canonicalizeWordIds(ids);
  if (canonical.length !== WORD_GUARD_PICK_COUNT) {
    throw new Error(`Choisissez exactement ${WORD_GUARD_PICK_COUNT} mots.`);
  }
  if (canonical.some((id) => id < 0 || id >= WORD_GUARD_BANK_SIZE)) {
    throw new Error('Sélection invalide.');
  }
  return canonical;
}

export function getWordGuardBankItems(
  bank: readonly string[] = WORD_GUARD_BANK,
): WordGuardBankItem[] {
  return bank.map((word, id) => ({ id, word }));
}

/** Fisher–Yates shuffle (new array). */
export function shuffleWordGuardItems(
  items: readonly WordGuardBankItem[],
): WordGuardBankItem[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = out[i]!;
    out[i] = out[j]!;
    out[j] = a;
  }
  return out;
}

/** Pure check used by unit tests (no I/O). */
export function verifyWordGuardHash(
  saltHex: string,
  enrolledHashHex: string,
  selectedIds: readonly number[],
): boolean {
  try {
    const canonical = assertValidWordSelection(selectedIds);
    const hashHex = computeWordGuardHash(saltHex, canonical);
    return timingSafeEqualHex(hashHex, enrolledHashHex);
  } catch {
    return false;
  }
}

export { timingSafeEqualHex as wordGuardTimingSafeEqualHex };
