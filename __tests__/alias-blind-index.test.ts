/**
 * OX- alias blind-index + ownership signature tests.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import '../src/crypto/polyfill';

import {
  computeBlindIndex,
  DEFAULT_ALIAS_SERVER_SALT,
  normalizeOxAlias,
  generateRandomAlias,
  signAliasOwnership,
  signAliasRegeneration,
  buildOwnershipMessage,
  buildRegenMessage,
} from '../src/crypto/alias/AliasManager';
import { verifyEd25519Hex } from '../src/crypto/sign';
import { deriveIdentityFromMnemonic, wipeIdentitySecrets } from '../src/crypto/keygen';
import { createRecoveryPhrase } from '../src/crypto/mnemonic';
import { bytesToHex } from '../src/crypto/bytes';

describe('ox-alias', () => {
  it('normalizes OX- prefix and numeric format', () => {
    assert.equal(normalizeOxAlias('ox-849-204'), 'OX-849-204');
    assert.equal(normalizeOxAlias('849-204'), 'OX-849-204');
    assert.equal(normalizeOxAlias('OX-VIP-99'), 'OX-VIP-99');
    assert.equal(normalizeOxAlias('@VIP-99'), 'OX-VIP-99');
    assert.equal(normalizeOxAlias('OX\u2011849\u2011204'), 'OX-849-204');
    assert.equal(normalizeOxAlias('OX- 849- 204'), 'OX-849-204');
    assert.equal(normalizeOxAlias(''), null);
    assert.equal(normalizeOxAlias('OX-'), null);
    // Incomplete numpad drafts must not send to a wrong mailbox.
    assert.equal(normalizeOxAlias('OX-849'), null);
    assert.equal(normalizeOxAlias('OX-849-20'), null);
    assert.equal(normalizeOxAlias('OX-849-2040'), null);
  });

  it('computeBlindIndex is deterministic HMAC-SHA256', () => {
    const a = computeBlindIndex('OX-849-204', DEFAULT_ALIAS_SERVER_SALT);
    const b = computeBlindIndex('ox-849-204', DEFAULT_ALIAS_SERVER_SALT);
    assert.equal(a, b);
    assert.match(a, /^[0-9a-f]{64}$/);
  });

  it('different salts produce different blind indexes', () => {
    const a = computeBlindIndex('OX-849-204', 'salt-a');
    const b = computeBlindIndex('OX-849-204', 'salt-b');
    assert.notEqual(a, b);
  });

  it('client HMAC matches relay HMAC for the same salt', async () => {
    const { computeBlindIndexForAlias, ALIAS_SERVER_SALT } = await import(
      '../relay/src/aliasRegistry.ts'
    );
    const alias = 'OX-849-204';
    assert.equal(
      computeBlindIndex(alias, ALIAS_SERVER_SALT),
      computeBlindIndexForAlias(alias.toLowerCase(), ALIAS_SERVER_SALT),
    );
  });

  it('generateRandomAlias matches OX-XXX-XXX', () => {
    const alias = generateRandomAlias();
    assert.match(alias, /^OX-\d{3}-\d{3}$/);
  });

  it('signAliasOwnership verifies against master identity key', async () => {
    const mnemonic = createRecoveryPhrase();
    const identity = await deriveIdentityFromMnemonic(mnemonic);
    try {
      const alias = 'OX-123-456';
      const blindIndex = computeBlindIndex(alias, DEFAULT_ALIAS_SERVER_SALT);
      const sig = signAliasOwnership(
        alias,
        identity.ed25519SecretKey,
        DEFAULT_ALIAS_SERVER_SALT,
        'ACTIVE',
      );
      const ok = verifyEd25519Hex(
        bytesToHex(identity.ed25519PublicKey),
        buildOwnershipMessage(blindIndex, 'ACTIVE'),
        sig,
      );
      assert.equal(ok, true);
    } finally {
      wipeIdentitySecrets(identity);
    }
  });

  it('signAliasRegeneration binds old and new blind indexes', async () => {
    const mnemonic = createRecoveryPhrase();
    const identity = await deriveIdentityFromMnemonic(mnemonic);
    try {
      const oldAlias = 'OX-111-111';
      const newAlias = 'OX-222-222';
      const sig = signAliasRegeneration(
        oldAlias,
        newAlias,
        identity.ed25519SecretKey,
        DEFAULT_ALIAS_SERVER_SALT,
      );
      const ok = verifyEd25519Hex(
        bytesToHex(identity.ed25519PublicKey),
        buildRegenMessage(
          computeBlindIndex(oldAlias, DEFAULT_ALIAS_SERVER_SALT),
          computeBlindIndex(newAlias, DEFAULT_ALIAS_SERVER_SALT),
        ),
        sig,
      );
      assert.equal(ok, true);
    } finally {
      wipeIdentitySecrets(identity);
    }
  });
});
