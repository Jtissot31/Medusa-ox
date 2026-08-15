/**
 * Word-guard commitment helpers (pure — no SecureStore).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  canonicalizeWordIds,
  computeWordGuardHash,
  sameWordSet,
  verifyWordGuardHash,
  WORD_GUARD_BANK,
  WORD_GUARD_BANK_SIZE,
  WORD_GUARD_PICK_COUNT,
} from '../src/services/security/wordGuardCrypto';

describe('wordGuard', () => {
  it('exposes a 12-word French bank', () => {
    assert.equal(WORD_GUARD_BANK.length, WORD_GUARD_BANK_SIZE);
    assert.equal(WORD_GUARD_PICK_COUNT, 3);
  });

  it('canonicalizes selection as an unordered set', () => {
    assert.deepEqual(canonicalizeWordIds([5, 1, 5, 3]), [1, 3, 5]);
  });

  it('sameWordSet matches setup confirm (order-independent)', () => {
    assert.equal(sameWordSet([2, 7, 11], [11, 2, 7]), true);
    assert.equal(sameWordSet([2, 7, 11], [2, 7, 10]), false);
    assert.equal(sameWordSet([2, 7], [2, 7, 11]), false);
  });

  it('hash matches regardless of pick order', () => {
    const salt = 'aabbccddeeff00112233445566778899';
    const a = computeWordGuardHash(salt, [2, 7, 11]);
    const b = computeWordGuardHash(salt, [11, 2, 7]);
    assert.equal(a, b);
    assert.equal(a.length, 64);
  });

  it('verify accepts enrolled set and rejects wrong set', () => {
    const salt = '00112233445566778899aabbccddeeff';
    const enrolled = computeWordGuardHash(salt, [0, 4, 9]);
    assert.equal(verifyWordGuardHash(salt, enrolled, [9, 0, 4]), true);
    assert.equal(verifyWordGuardHash(salt, enrolled, [0, 4, 8]), false);
    assert.equal(verifyWordGuardHash(salt, enrolled, [0, 4]), false);
    assert.equal(verifyWordGuardHash(salt, enrolled, [0, 4, 9, 1]), false);
  });
});
