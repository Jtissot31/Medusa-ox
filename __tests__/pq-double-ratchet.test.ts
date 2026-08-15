/**
 * PQ double-ratchet integration tests (Node + tsx).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import '../src/crypto/polyfill';

import { bytesToHex, utf8, wipeBytes } from '../src/crypto/bytes';
import {
  createInitiatorSession,
  createResponderSession,
  decryptMessage,
  encryptMessage,
} from '../src/crypto/pq-double-ratchet/DoubleRatchetEngine';
import { wipeState } from '../src/crypto/pq-double-ratchet/RatchetState';
import {
  encodeHybridPublicKeys,
  generateHybridKeyPair,
  hybridPublicKeysFromPair,
} from '../src/crypto/pq-double-ratchet/PQCryptoPrimitives';
import { serializeWirePayload } from '../src/crypto/pq-double-ratchet/PayloadSchema';
import type { RatchetMessageWirePayload } from '../src/crypto/pq-double-ratchet/PayloadSchema';

describe('pq-double-ratchet', () => {
  it('Alice/Bob two-way messaging', () => {
    const conversationId = 'conv_pq_test_alice_bob';

    const bobPair = generateHybridKeyPair();
    const bobPub = encodeHybridPublicKeys(hybridPublicKeysFromPair(bobPair));

    const { state: alice, initPayload: aliceInit } = createInitiatorSession({
      conversationId,
      remoteX25519PublicHex: bobPub.x25519PublicKeyHex,
      remoteMlKemPublicHex: bobPub.mlKemPublicKeyHex,
    });

    const bob = createResponderSession(aliceInit, bobPair);

    const msg1 = utf8('Hello Bob from PQ ratchet');
    const wire1 = encryptMessage(alice, msg1);
    const pt1 = decryptMessage(bob, wire1);
    assert.equal(new TextDecoder().decode(pt1), 'Hello Bob from PQ ratchet');
    wipeBytes(pt1);

    const msg2 = utf8('Hello Alice from Bob');
    const wire2 = encryptMessage(bob, msg2);
    const pt2 = decryptMessage(alice, wire2);
    assert.equal(new TextDecoder().decode(pt2), 'Hello Alice from Bob');
    wipeBytes(pt2);
  });

  it('delivers out-of-order messages with skipped keys', () => {
    const conversationId = 'conv_pq_test_oood';

    const bobPair = generateHybridKeyPair();
    const bobPub = encodeHybridPublicKeys(hybridPublicKeysFromPair(bobPair));

    const { state: alice, initPayload: aliceInit } = createInitiatorSession({
      conversationId,
      remoteX25519PublicHex: bobPub.x25519PublicKeyHex,
      remoteMlKemPublicHex: bobPub.mlKemPublicKeyHex,
    });

    const bob = createResponderSession(aliceInit, bobPair);

    const w0 = encryptMessage(alice, utf8('m0'));
    const w1 = encryptMessage(alice, utf8('m1'));
    const w2 = encryptMessage(alice, utf8('m2'));

    const pt2 = decryptMessage(bob, w2);
    assert.equal(new TextDecoder().decode(pt2), 'm2');
    wipeBytes(pt2);

    const pt0 = decryptMessage(bob, w0);
    assert.equal(new TextDecoder().decode(pt0), 'm0');
    wipeBytes(pt0);

    const pt1 = decryptMessage(bob, w1);
    assert.equal(new TextDecoder().decode(pt1), 'm1');
    wipeBytes(pt1);
  });

  it('rejects tampered ciphertext', () => {
    const conversationId = 'conv_pq_test_tamper';

    const bobPair = generateHybridKeyPair();
    const bobPub = encodeHybridPublicKeys(hybridPublicKeysFromPair(bobPair));

    const { state: alice, initPayload: aliceInit } = createInitiatorSession({
      conversationId,
      remoteX25519PublicHex: bobPub.x25519PublicKeyHex,
      remoteMlKemPublicHex: bobPub.mlKemPublicKeyHex,
    });

    const bob = createResponderSession(aliceInit, bobPair);

    const wire = encryptMessage(alice, utf8('tamper me'));
    const parsed = JSON.parse(serializeWirePayload(wire)) as RatchetMessageWirePayload;
    parsed.body.ciphertextHex = `${parsed.body.ciphertextHex.slice(0, -2)}ff`;

    assert.throws(() => decryptMessage(bob, parsed), /invalid tag|déchiffrer|invalid/i);
  });

  it('wipeState zeroizes secrets', () => {
    const conversationId = 'conv_pq_test_wipe';
    const bobPair = generateHybridKeyPair();
    const bobPub = encodeHybridPublicKeys(hybridPublicKeysFromPair(bobPair));

    const { state } = createInitiatorSession({
      conversationId,
      remoteX25519PublicHex: bobPub.x25519PublicKeyHex,
      remoteMlKemPublicHex: bobPub.mlKemPublicKeyHex,
    });

    const skBefore = state.localX25519SecretHex;
    assert.notEqual(skBefore, bytesToHex(new Uint8Array(32)));

    wipeState(state);

    assert.equal(state.skippedKeys.length, 0);
    assert.equal(state.sendChainKeyHex, null);
    assert.equal(state.recvChainKeyHex, null);
    assert.notEqual(state.localX25519SecretHex, skBefore);
  });
});
