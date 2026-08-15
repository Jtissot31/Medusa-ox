/**
 * Word guard — second unlock factor: choose 3 of 12 words (unordered set).
 *
 * Bank is public (shown on setup + every unlock). The enrolled set is stored as a
 * salted SHA-256 commitment in SecureStore — not plaintext word IDs.
 * Records are cached in RAM after first read during an unlock session.
 */
import * as Crypto from 'expo-crypto';

import { bytesToHex, wipeBytes } from '../../crypto/bytes';
import {
  deleteSecretQuiet,
  getSecretQuiet,
  setSecret,
} from '../../storage/secureStore';
import {
  assertValidWordSelection,
  computeWordGuardHash,
  WORD_GUARD_BANK,
  WORD_GUARD_BANK_SIZE,
  wordGuardTimingSafeEqualHex,
} from './wordGuardCrypto';

export {
  assertValidWordSelection,
  canonicalizeWordIds,
  computeWordGuardHash,
  getWordGuardBankItems,
  sameWordSet,
  shuffleWordGuardItems,
  verifyWordGuardHash,
  WORD_GUARD_BANK,
  WORD_GUARD_BANK_SIZE,
  WORD_GUARD_PICK_COUNT,
  type WordGuardBankItem,
} from './wordGuardCrypto';

export const WORD_GUARD_KEY = 'ox.vault.wordguard.v1';

type WordGuardRecord = {
  v: 1;
  bank: string[];
  saltHex: string;
  /** sha256(saltHex || sorted ids). */
  hashHex: string;
};

let recordCache: WordGuardRecord | null | undefined;

function parseRecord(raw: string | null): WordGuardRecord | null {
  if (!raw) {
    return null;
  }
  try {
    const p = JSON.parse(raw) as Partial<WordGuardRecord>;
    if (
      p.v !== 1 ||
      !Array.isArray(p.bank) ||
      p.bank.length !== WORD_GUARD_BANK_SIZE ||
      typeof p.saltHex !== 'string' ||
      typeof p.hashHex !== 'string' ||
      !/^[0-9a-f]+$/i.test(p.saltHex) ||
      !/^[0-9a-f]{64}$/i.test(p.hashHex)
    ) {
      return null;
    }
    if (!p.bank.every((w) => typeof w === 'string' && w.length > 0)) {
      return null;
    }
    return {
      v: 1,
      bank: p.bank,
      saltHex: p.saltHex.toLowerCase(),
      hashHex: p.hashHex.toLowerCase(),
    };
  } catch {
    return null;
  }
}

export function clearWordGuardCache(): void {
  recordCache = undefined;
}

async function loadRecord(
  options?: { bypassCache?: boolean },
): Promise<WordGuardRecord | null> {
  if (!options?.bypassCache && recordCache !== undefined) {
    return recordCache;
  }
  const rec = parseRecord(await getSecretQuiet(WORD_GUARD_KEY));
  recordCache = rec;
  return rec;
}

export async function isWordGuardConfigured(): Promise<boolean> {
  return (await loadRecord()) != null;
}

export async function loadWordGuardBank(): Promise<
  import('./wordGuardCrypto').WordGuardBankItem[] | null
> {
  const rec = await loadRecord();
  if (!rec) {
    return null;
  }
  return rec.bank.map((word, id) => ({ id, word }));
}

/**
 * Persist enrollment: salted hash of the 3 word IDs (unordered set).
 * Bank copy is stored for display consistency across app versions.
 */
export async function enrollWordGuard(
  selectedIds: readonly number[],
): Promise<void> {
  const canonical = assertValidWordSelection(selectedIds);
  const salt = await Crypto.getRandomBytesAsync(16);
  const saltHex = bytesToHex(salt);
  wipeBytes(salt);
  const hashHex = computeWordGuardHash(saltHex, canonical);
  const record: WordGuardRecord = {
    v: 1,
    bank: [...WORD_GUARD_BANK],
    saltHex,
    hashHex,
  };
  await setSecret(WORD_GUARD_KEY, JSON.stringify(record));
  recordCache = record;
}

/** Verify selected IDs against the SecureStore commitment (RAM-cached). */
export async function verifyWordGuard(
  selectedIds: readonly number[],
): Promise<boolean> {
  const rec = await loadRecord();
  if (!rec) {
    return false;
  }
  let canonical: number[];
  try {
    canonical = assertValidWordSelection(selectedIds);
  } catch {
    return false;
  }
  const hashHex = computeWordGuardHash(rec.saltHex, canonical);
  return wordGuardTimingSafeEqualHex(hashHex, rec.hashHex);
}

export async function wipeWordGuard(): Promise<void> {
  recordCache = null;
  await deleteSecretQuiet(WORD_GUARD_KEY);
}
