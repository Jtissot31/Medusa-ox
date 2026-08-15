/**
 * PIN anti-bruteforce helpers (pure lockout / backoff math).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  AUTH_INVALID_FR,
  backoffMsForFailCount,
  lockoutMessageFr,
  lockoutUntilForFailCount,
  PIN_FAIL_HARD_MS,
  PIN_FAIL_WIPE_AT,
} from '../src/services/security/pinAttemptPolicy';

describe('lockoutUntilForFailCount', () => {
  const now = 1_700_000_000_000;

  it('exponential backoff window before wipe', () => {
    assert.equal(lockoutUntilForFailCount(0, now), 0);
    assert.equal(lockoutUntilForFailCount(1, now), now + 1_000);
    assert.equal(lockoutUntilForFailCount(2, now), now + 2_000);
    assert.equal(lockoutUntilForFailCount(3, now), now + 4_000);
    assert.equal(lockoutUntilForFailCount(4, now), now + 8_000);
  });

  it('hard cooldown at wipe threshold (5)', () => {
    assert.equal(PIN_FAIL_WIPE_AT, 5);
    assert.equal(
      lockoutUntilForFailCount(PIN_FAIL_WIPE_AT, now),
      now + PIN_FAIL_HARD_MS,
    );
  });
});

describe('backoffMsForFailCount', () => {
  it('is 1s, 2s, 4s, 8s…', () => {
    assert.equal(backoffMsForFailCount(0), 0);
    assert.equal(backoffMsForFailCount(1), 1_000);
    assert.equal(backoffMsForFailCount(2), 2_000);
    assert.equal(backoffMsForFailCount(3), 4_000);
    assert.equal(backoffMsForFailCount(4), 8_000);
    assert.equal(backoffMsForFailCount(5), 16_000);
  });
});

describe('generic auth error', () => {
  it('lockout copy never reveals PIN vs words', () => {
    assert.equal(AUTH_INVALID_FR, 'Authentification invalide');
    assert.equal(lockoutMessageFr(Date.now() + 5000, Date.now()), AUTH_INVALID_FR);
  });
});
