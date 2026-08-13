import { generateMnemonic, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

/** BIP-39 strength for a 12-word phrase (128-bit entropy). */
export const MNEMONIC_STRENGTH_BITS = 128;
export const MNEMONIC_WORD_COUNT = 12;

export function createRecoveryPhrase(): string {
  return generateMnemonic(wordlist, MNEMONIC_STRENGTH_BITS);
}

export function normalizeMnemonic(phrase: string): string {
  return phrase.trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

export function isValidRecoveryPhrase(phrase: string): boolean {
  const normalized = normalizeMnemonic(phrase);
  const words = normalized.split(' ');
  if (words.length !== MNEMONIC_WORD_COUNT) {
    return false;
  }
  return validateMnemonic(normalized, wordlist);
}

export function splitMnemonicWords(phrase: string): string[] {
  return normalizeMnemonic(phrase).split(' ');
}

/**
 * Build confirmation challenges: random word positions the user must pick.
 * Positions are 1-based for UI copy.
 */
export function buildMnemonicChallenges(
  phrase: string,
  challengeCount = 3,
): Array<{ position: number; answer: string }> {
  const words = splitMnemonicWords(phrase);
  if (words.length !== MNEMONIC_WORD_COUNT) {
    throw new Error('Phrase de récupération invalide.');
  }

  const indices = [...Array(MNEMONIC_WORD_COUNT).keys()];
  for (let i = indices.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = indices[i]!;
    indices[i] = indices[j]!;
    indices[j] = a;
  }

  return indices.slice(0, challengeCount).map((index) => ({
    position: index + 1,
    answer: words[index]!,
  }));
}

/** Distractors from BIP-39 English list, excluding the correct answer. */
export function mnemonicChoices(answer: string, choiceCount = 3): string[] {
  const pool = wordlist.filter((word) => word !== answer);
  const picks: string[] = [answer];
  while (picks.length < choiceCount && pool.length > 0) {
    const idx = Math.floor(Math.random() * pool.length);
    const [word] = pool.splice(idx, 1);
    if (word) {
      picks.push(word);
    }
  }
  for (let i = picks.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = picks[i]!;
    picks[i] = picks[j]!;
    picks[j] = a;
  }
  return picks;
}
