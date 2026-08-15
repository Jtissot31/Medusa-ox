/**
 * Vault PIN KDF constants / dual-read version markers (pure — no SecureStore).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ARGON2_VAULT_PIN,
  PBKDF2_ITERATIONS,
  PBKDF2_ITERATIONS_LEGACY,
  pbkdf2IterationsForLegacyRecord,
  VAULT_SLOT_VERSION_ARGON2,
  VAULT_SLOT_VERSION_PBKDF2,
} from '../src/services/security/vaultPinKdfParams';
import { AUTH_INVALID_FR } from '../src/services/security/pinAttemptPolicy';

describe('vaultPinKdf', () => {
  it('documents Argon2id params for ~100–300 ms mobile target', () => {
    assert.equal(ARGON2_VAULT_PIN.t, 1);
    assert.equal(ARGON2_VAULT_PIN.m, 4096);
    assert.equal(ARGON2_VAULT_PIN.p, 1);
    assert.equal(ARGON2_VAULT_PIN.dkLen, 32);
    assert.equal(ARGON2_VAULT_PIN.asyncTick, 8);
  });

  it('keeps dual-read version markers', () => {
    assert.equal(VAULT_SLOT_VERSION_PBKDF2, 1);
    assert.equal(VAULT_SLOT_VERSION_ARGON2, 2);
    assert.equal(pbkdf2IterationsForLegacyRecord(undefined), PBKDF2_ITERATIONS_LEGACY);
    assert.equal(pbkdf2IterationsForLegacyRecord(PBKDF2_ITERATIONS), PBKDF2_ITERATIONS);
  });

  it('exports generic auth error constant', () => {
    assert.equal(AUTH_INVALID_FR, 'Authentification invalide');
  });
});
