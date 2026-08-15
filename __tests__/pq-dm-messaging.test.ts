/**
 * PQ Double Ratchet live-DM wire tests (Node + tsx).
 * Mirrors the envelope shape messaging.ts seals when ratchet state exists.
 * Avoids importing pqDmSession (SecureStore → react-native).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import '../src/crypto/polyfill';

import {
  createInitiatorSession,
  createResponderSession,
  decryptPqRatchetDm,
  encryptPqRatchetDm,
  isPqRatchetEnvelope,
} from '../src/crypto/pq-double-ratchet/DoubleRatchetEngine';
import {
  encodeHybridPublicKeys,
  generateHybridKeyPair,
  hybridPublicKeysFromPair,
} from '../src/crypto/pq-double-ratchet/PQCryptoPrimitives';
import { PQ_RATCHET_WIRE_VERSION } from '../src/crypto/pq-double-ratchet/PayloadSchema';

describe('pq-dm messaging wire', () => {
  it('outbound DM envelope uses pq-double-ratchet-v1 (messaging shape)', async () => {
    const conversationId = 'dm_pq_messaging_wire_test';
    const bobPair = generateHybridKeyPair();
    const bobPub = encodeHybridPublicKeys(hybridPublicKeysFromPair(bobPair));

    const { state: alice, initPayload } = createInitiatorSession({
      conversationId,
      remoteX25519PublicHex: bobPub.x25519PublicKeyHex,
      remoteMlKemPublicHex: bobPub.mlKemPublicKeyHex,
    });
    const bob = createResponderSession(initPayload, bobPair);

    assert.equal(initPayload.v, PQ_RATCHET_WIRE_VERSION);
    assert.equal(initPayload.kind, 'session_init');

    const pqRatchet = await encryptPqRatchetDm(alice, 'ping ratchet live');
    assert.ok(isPqRatchetEnvelope(pqRatchet));
    assert.equal(pqRatchet.protocol, 'pq-double-ratchet-v1');
    assert.equal(typeof pqRatchet.wireJson, 'string');

    // Same fields messaging.ts puts on SealedMessageEnvelope for PQ DMs.
    const envelope = {
      v: 1 as const,
      conversationId,
      kind: 'dm' as const,
      ciphertextHex: '00',
      nonceHex: '00',
      pqRatchet,
      pqSessionInit: initPayload,
      senderPublicKeys: {
        ed25519PublicKeyHex: '33'.repeat(32),
        x25519PublicKeyHex: '44'.repeat(32),
        pqX25519PublicKeyHex: initPayload.x25519PublicKeyHex,
        mlKemPublicKeyHex: initPayload.mlKemPublicKeyHex,
      },
    };

    assert.equal(envelope.pqRatchet.protocol, 'pq-double-ratchet-v1');
    assert.ok(isPqRatchetEnvelope(envelope.pqRatchet));

    const plain = await decryptPqRatchetDm(bob, envelope.pqRatchet);
    assert.equal(plain, 'ping ratchet live');

    const reply = await encryptPqRatchetDm(bob, 'pong ratchet live');
    assert.equal(reply.protocol, 'pq-double-ratchet-v1');
    const replyPlain = await decryptPqRatchetDm(alice, reply);
    assert.equal(replyPlain, 'pong ratchet live');
  });
});
