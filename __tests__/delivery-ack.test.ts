/**
 * delivery_ack send/decrypt path — PQ preferred when ratchet session exists.
 * Mirrors messaging.ts sendDeliveryAck / ingestDeliveryAck crypto shape
 * without SQLite, onion, or WebSocket.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { x25519 } from '@noble/curves/ed25519.js';

import '../src/crypto/polyfill';

import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../src/crypto/bytes';
import { deterministicDmConversationId } from '../src/crypto/fingerprint';
import {
  deriveIdentityFromMnemonic,
  wipeIdentitySecrets,
  type IdentityKeypair,
} from '../src/crypto/keygen';
import { createRecoveryPhrase } from '../src/crypto/mnemonic';
import { isPqRatchetEnvelope } from '../src/crypto/pq-double-ratchet/DoubleRatchetEngine';
import { wipeHybridKeyPair } from '../src/crypto/pq-double-ratchet/PQCryptoPrimitives';
import { decryptDmPayload, encryptDmPayload } from '../src/network/dmCrypto';
import {
  deletePendingHybridPair,
  ensurePendingHybridForRequest,
  establishPqRatchetAsInitiator,
  establishPqRatchetAsResponder,
  envelopeHasPqRatchet,
  loadPendingHybridPair,
  prepareOutboundDmCrypto,
  tryDecryptInboundPqDm,
  PQ_RATCHET_PLACEHOLDER_CIPHER,
  PQ_RATCHET_PLACEHOLDER_NONCE,
} from '../src/network/pqDmSession';
import type { SealedMessageEnvelope } from '../src/network/types';
import {
  installFallbackSecretStore,
  resetFallbackSecretStore,
} from '../src/storage/fallbackSecrets';

function dmRoot(
  myX25519SecretKey: Uint8Array,
  peerX25519PublicKeyHex: string,
  conversationId: string,
): Uint8Array {
  const shared = x25519.getSharedSecret(
    myX25519SecretKey,
    hexToBytes(peerX25519PublicKeyHex),
  );
  try {
    return hkdf(
      sha256,
      shared,
      utf8(conversationId),
      utf8('MEDUSA-OX-DM-ROOT-v1'),
      32,
    );
  } finally {
    wipeBytes(shared);
  }
}

async function asDevice<T>(
  vault: Map<string, string>,
  fn: () => Promise<T>,
): Promise<T> {
  installFallbackSecretStore(vault);
  try {
    return await fn();
  } finally {
    installFallbackSecretStore(null);
  }
}

/** Same envelope construction as messaging.sendDeliveryAck for DMs. */
function deliveryAckEnvelope(params: {
  conversationId: string;
  senderFingerprint: string;
  ackMessageId: string;
  pqPrepared: Awaited<ReturnType<typeof prepareOutboundDmCrypto>>;
  classic?: { ciphertextHex: string; nonceHex: string };
}): SealedMessageEnvelope {
  const now = Date.now();
  if (params.pqPrepared.mode === 'pq-ratchet' && params.pqPrepared.pqRatchet) {
    return {
      v: 1,
      conversationId: params.conversationId,
      senderFingerprint: params.senderFingerprint,
      kind: 'delivery_ack',
      messageId: params.ackMessageId,
      createdAt: now,
      ciphertextHex: PQ_RATCHET_PLACEHOLDER_CIPHER,
      nonceHex: PQ_RATCHET_PLACEHOLDER_NONCE,
      pqRatchet: params.pqPrepared.pqRatchet,
      pqSessionInit: params.pqPrepared.pqSessionInit,
    };
  }
  assert.ok(params.classic, 'classic ciphertext required for migrate ack');
  return {
    v: 1,
    conversationId: params.conversationId,
    senderFingerprint: params.senderFingerprint,
    kind: 'delivery_ack',
    messageId: params.ackMessageId,
    createdAt: now,
    ciphertextHex: params.classic.ciphertextHex,
    nonceHex: params.classic.nonceHex,
    pqSessionInit: params.pqPrepared.pqSessionInit,
  };
}

afterEach(() => {
  resetFallbackSecretStore();
});

describe('delivery_ack PQ preferred', () => {
  it('outbound ack uses pq-ratchet when session exists; peer decrypts body', async () => {
    const requester = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const accepter = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const requesterVault = new Map<string, string>();
    const accepterVault = new Map<string, string>();
    const requestId = 'req_delivery_ack_pq';

    try {
      const conversationId = deterministicDmConversationId(
        requester.fingerprint,
        accepter.fingerprint,
      );

      const requesterHybrid = await asDevice(requesterVault, () =>
        ensurePendingHybridForRequest(requestId),
      );

      const pqSessionInit = await asDevice(accepterVault, () =>
        establishPqRatchetAsInitiator({
          conversationId,
          remoteX25519PublicHex: requesterHybrid.x25519PublicKeyHex,
          remoteMlKemPublicHex: requesterHybrid.mlKemPublicKeyHex,
        }),
      );

      await asDevice(requesterVault, async () => {
        const localPair = await loadPendingHybridPair(requestId);
        assert.ok(localPair);
        try {
          await establishPqRatchetAsResponder(pqSessionInit, localPair);
          await deletePendingHybridPair(requestId);
        } finally {
          wipeHybridKeyPair(localPair);
        }
      });

      const ackMessageId = 'msg_ack_pq_1';
      const ackText = JSON.stringify({
        t: 'delivery_ack',
        messageId: ackMessageId,
      });

      // Accepter sends delivery_ack (same prepareOutboundDmCrypto as messaging.ts).
      const pqPrepared = await asDevice(accepterVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: accepter.fingerprint,
          peerFingerprint: requester.fingerprint,
          text: ackText,
        }),
      );
      assert.equal(pqPrepared.mode, 'pq-ratchet');
      assert.ok(pqPrepared.pqRatchet);
      assert.ok(isPqRatchetEnvelope(pqPrepared.pqRatchet));

      const envelope = deliveryAckEnvelope({
        conversationId,
        senderFingerprint: accepter.fingerprint,
        ackMessageId,
        pqPrepared,
      });
      assert.equal(envelope.kind, 'delivery_ack');
      assert.equal(envelope.messageId, ackMessageId);
      assert.equal(envelope.ciphertextHex, PQ_RATCHET_PLACEHOLDER_CIPHER);
      assert.equal(envelopeHasPqRatchet(envelope), true);

      // ingestDeliveryAck PQ branch: tryDecryptInboundPqDm then JSON body check.
      const plain = await asDevice(requesterVault, () =>
        tryDecryptInboundPqDm({
          conversationId,
          localFingerprint: requester.fingerprint,
          peerFingerprint: accepter.fingerprint,
          pqRatchet: envelope.pqRatchet,
          pqSessionInit: envelope.pqSessionInit,
        }),
      );
      assert.equal(plain, ackText);
      const parsed = JSON.parse(plain!) as { t: string; messageId: string };
      assert.equal(parsed.t, 'delivery_ack');
      assert.equal(parsed.messageId, ackMessageId);
    } finally {
      wipeIdentitySecrets(requester);
      wipeIdentitySecrets(accepter);
    }
  });

  it('migrate fallback seals delivery_ack with classic dmCrypto', async () => {
    const alice: IdentityKeypair = await deriveIdentityFromMnemonic(
      createRecoveryPhrase(),
    );
    const bob: IdentityKeypair = await deriveIdentityFromMnemonic(
      createRecoveryPhrase(),
    );
    const aliceVault = new Map<string, string>();
    const conversationId = deterministicDmConversationId(
      alice.fingerprint,
      bob.fingerprint,
    );
    const ackMessageId = 'msg_ack_classic_1';
    const ackText = JSON.stringify({
      t: 'delivery_ack',
      messageId: ackMessageId,
    });
    const ackPayload = utf8(ackText);

    try {
      const pqPrepared = await asDevice(aliceVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: alice.fingerprint,
          peerFingerprint: bob.fingerprint,
          text: ackText,
        }),
      );
      assert.equal(pqPrepared.mode, 'dm-crypto-migrate');
      assert.equal(pqPrepared.pqRatchet, undefined);

      const root = dmRoot(
        alice.x25519SecretKey,
        bytesToHex(bob.x25519PublicKey),
        conversationId,
      );
      try {
        const sealed = await encryptDmPayload(root, ackPayload);
        const envelope = deliveryAckEnvelope({
          conversationId,
          senderFingerprint: alice.fingerprint,
          ackMessageId,
          pqPrepared,
          classic: sealed,
        });
        assert.equal(envelope.kind, 'delivery_ack');
        assert.equal(envelopeHasPqRatchet(envelope), false);

        const peerRoot = dmRoot(
          bob.x25519SecretKey,
          bytesToHex(alice.x25519PublicKey),
          conversationId,
        );
        try {
          const pt = decryptDmPayload(
            peerRoot,
            envelope.ciphertextHex,
            envelope.nonceHex,
          );
          try {
            assert.equal(new TextDecoder().decode(pt), ackText);
          } finally {
            wipeBytes(pt);
          }
        } finally {
          wipeBytes(peerRoot);
        }
      } finally {
        wipeBytes(root);
      }
    } finally {
      wipeBytes(ackPayload);
      wipeIdentitySecrets(alice);
      wipeIdentitySecrets(bob);
    }
  });
});
