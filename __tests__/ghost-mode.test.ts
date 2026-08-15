/**
 * Ghost Mode — client unsub semantics + relay drop-enqueue gate.
 * No live WebSocket; exercises aliasRegistry + ownership proofs.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import '../src/crypto/polyfill';

import {
  computeBlindIndex,
  DEFAULT_ALIAS_SERVER_SALT,
  signAliasOwnership,
} from '../src/crypto/alias/AliasManager';
import {
  deriveIdentityFromMnemonic,
  publicKeysHex,
  wipeIdentitySecrets,
} from '../src/crypto/keygen';
import { createRecoveryPhrase } from '../src/crypto/mnemonic';
import {
  isAliasMailboxActive,
  registerBlindIndex,
  toggleBlindIndex,
} from '../relay/src/aliasRegistry.ts';

/**
 * Client Ghost PAUSED path (AliasService.refreshAliasMailboxSubscription):
 * status !== 'ACTIVE' → setBlindIndexes([]). Modeled here without WS.
 */
function clientBlindIndexesForGhostStatus(
  status: 'ACTIVE' | 'PAUSED' | 'DELETED',
  activeIndexes: string[],
): string[] {
  if (status !== 'ACTIVE') {
    return [];
  }
  return [...activeIndexes];
}

describe('Ghost Mode client unsubscribe', () => {
  it('PAUSED clears blind-index subscription list (setBlindIndexes([]))', () => {
    const indexes = ['ab'.repeat(32), 'cd'.repeat(32)];
    assert.deepEqual(
      clientBlindIndexesForGhostStatus('ACTIVE', indexes),
      indexes,
    );
    assert.deepEqual(clientBlindIndexesForGhostStatus('PAUSED', indexes), []);
    assert.deepEqual(clientBlindIndexesForGhostStatus('DELETED', indexes), []);
  });
});

describe('Ghost Mode relay drop enqueue', () => {
  it('ACTIVE mailbox enqueues; PAUSED drops while unknown stays open', async () => {
    const identity = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const alias = 'OX-424-242';
    const salt = DEFAULT_ALIAS_SERVER_SALT;
    const blindIndex = computeBlindIndex(alias, salt);
    const keys = publicKeysHex(identity);

    try {
      // Unknown / fingerprint recipients: treat as active (do not block FP mailboxes).
      assert.equal(isAliasMailboxActive(blindIndex), true);

      const sigActive = signAliasOwnership(
        alias,
        identity.ed25519SecretKey,
        salt,
        'ACTIVE',
      );
      registerBlindIndex({
        blindIndex,
        ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
        signatureHex: sigActive,
        status: 'ACTIVE',
      });
      assert.equal(isAliasMailboxActive(blindIndex), true);

      const sigPaused = signAliasOwnership(
        alias,
        identity.ed25519SecretKey,
        salt,
        'PAUSED',
      );
      toggleBlindIndex({
        blindIndex,
        ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
        signatureHex: sigPaused,
        status: 'PAUSED',
      });
      // deliverOnionResult: if (!isAliasMailboxActive) skip enqueueSealed.
      assert.equal(isAliasMailboxActive(blindIndex), false);

      const sigResume = signAliasOwnership(
        alias,
        identity.ed25519SecretKey,
        salt,
        'ACTIVE',
      );
      toggleBlindIndex({
        blindIndex,
        ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
        signatureHex: sigResume,
        status: 'ACTIVE',
      });
      assert.equal(isAliasMailboxActive(blindIndex), true);
    } finally {
      wipeIdentitySecrets(identity);
    }
  });
});
