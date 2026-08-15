/**
 * End-to-end protocol path: friend-accept ratchet + migrate-then-ratchet.
 *
 * Exercises pqDmSession (prepareOutboundDmCrypto / tryDecryptInboundPqDm)
 * with isolated in-memory vaults — no relay, onion, SQLite, or device SecureStore.
 *
 * Not covered here (needs two devices + relay):
 * - wrapOnionPacket / Train & Wagons / WebSocket mailbox
 * - messaging.ts SQLite persist + delivery acks
 * - establishAcceptedDmSession conversation repo / friend store
 * - Tor SOCKS / native SecureStore durability across app restarts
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
  publicKeysHex,
  wipeIdentitySecrets,
  type IdentityKeypair,
} from '../src/crypto/keygen';
import { createRecoveryPhrase } from '../src/crypto/mnemonic';
import { encryptDmPayload, decryptDmPayload } from '../src/network/dmCrypto';
import {
  bindPendingHybridToConversation,
  establishPqRatchetAsInitiator,
  establishPqRatchetAsResponder,
  ensurePendingHybridForRequest,
  isUsableSessionInit,
  loadPendingHybridPair,
  deletePendingHybridPair,
  pqRatchetRole,
  prepareOutboundDmCrypto,
  tryDecryptInboundPqDm,
  PQ_RATCHET_PLACEHOLDER_CIPHER,
  PQ_RATCHET_PLACEHOLDER_NONCE,
} from '../src/network/pqDmSession';
import {
  installFallbackSecretStore,
  resetFallbackSecretStore,
} from '../src/storage/fallbackSecrets';
import type { SealedMessageEnvelope } from '../src/network/types';
import { isPqRatchetEnvelope } from '../src/crypto/pq-double-ratchet/DoubleRatchetEngine';

/** Same HKDF as `deriveDmRootKey` — avoid importing groups/ (expo-crypto → RN). */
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

function messagingEnvelope(params: {
  conversationId: string;
  senderFingerprint: string;
  textMode: 'pq-ratchet' | 'dm-crypto-migrate';
  pqPrepared: Awaited<ReturnType<typeof prepareOutboundDmCrypto>>;
  classic?: { ciphertextHex: string; nonceHex: string };
}): SealedMessageEnvelope {
  const senderPublicKeys = {
    ed25519PublicKeyHex: '33'.repeat(32),
    x25519PublicKeyHex: '44'.repeat(32),
    pqX25519PublicKeyHex: params.pqPrepared.pqSessionInit.x25519PublicKeyHex,
    mlKemPublicKeyHex: params.pqPrepared.pqSessionInit.mlKemPublicKeyHex,
  };
  if (params.textMode === 'pq-ratchet' && params.pqPrepared.pqRatchet) {
    return {
      v: 1,
      conversationId: params.conversationId,
      senderFingerprint: params.senderFingerprint,
      kind: 'dm',
      messageId: `msg_${Math.random().toString(36).slice(2, 10)}`,
      createdAt: Date.now(),
      ciphertextHex: PQ_RATCHET_PLACEHOLDER_CIPHER,
      nonceHex: PQ_RATCHET_PLACEHOLDER_NONCE,
      pqRatchet: params.pqPrepared.pqRatchet,
      pqSessionInit: params.pqPrepared.pqSessionInit,
      senderPublicKeys,
    };
  }
  assert.ok(params.classic, 'classic ciphertext required for migrate mode');
  return {
    v: 1,
    conversationId: params.conversationId,
    senderFingerprint: params.senderFingerprint,
    kind: 'dm',
    messageId: `msg_${Math.random().toString(36).slice(2, 10)}`,
    createdAt: Date.now(),
    ciphertextHex: params.classic.ciphertextHex,
    nonceHex: params.classic.nonceHex,
    pqSessionInit: params.pqPrepared.pqSessionInit,
    senderPublicKeys,
  };
}

afterEach(() => {
  resetFallbackSecretStore();
});

describe('pqRatchetRole', () => {
  it('strips ox: and picks a deterministic initiator', () => {
    const low = 'aa'.repeat(32);
    const high = 'ff'.repeat(32);
    assert.equal(pqRatchetRole(low, high), 'initiator');
    assert.equal(pqRatchetRole(`ox:${low}`, high), 'initiator');
    assert.equal(pqRatchetRole(high, `ox:${low}`), 'responder');
  });
});

describe('friend-accept PQ path (accepter sends immediately)', () => {
  it('initiator + responder: encrypt A→B and B→A via prepareOutbound/tryDecrypt', async () => {
    const requester = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const accepter = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const requesterVault = new Map<string, string>();
    const accepterVault = new Map<string, string>();
    const requestId = 'req_pq_e2e_accept';

    try {
      const conversationId = deterministicDmConversationId(
        requester.fingerprint,
        accepter.fingerprint,
      );
      assert.equal(
        deterministicDmConversationId(accepter.fingerprint, requester.fingerprint),
        conversationId,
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
      assert.equal(isUsableSessionInit(pqSessionInit), true);

      await asDevice(requesterVault, async () => {
        const localPair = await loadPendingHybridPair(requestId);
        assert.ok(localPair);
        try {
          await establishPqRatchetAsResponder(pqSessionInit, localPair);
          await deletePendingHybridPair(requestId);
        } finally {
          const { wipeHybridKeyPair } = await import(
            '../src/crypto/pq-double-ratchet/PQCryptoPrimitives'
          );
          wipeHybridKeyPair(localPair);
        }
      });

      const outAb = await asDevice(accepterVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: accepter.fingerprint,
          peerFingerprint: requester.fingerprint,
          text: 'hello from accepter',
        }),
      );
      assert.equal(outAb.mode, 'pq-ratchet');
      assert.ok(outAb.pqRatchet);
      assert.equal(outAb.pqRatchet.protocol, 'pq-double-ratchet-v1');

      const envAb = messagingEnvelope({
        conversationId,
        senderFingerprint: accepter.fingerprint,
        textMode: 'pq-ratchet',
        pqPrepared: outAb,
      });
      assert.equal(isPqRatchetEnvelope(envAb.pqRatchet), true);

      const plainAb = await asDevice(requesterVault, () =>
        tryDecryptInboundPqDm({
          conversationId,
          localFingerprint: requester.fingerprint,
          peerFingerprint: accepter.fingerprint,
          pqRatchet: envAb.pqRatchet,
          pqSessionInit: envAb.pqSessionInit,
        }),
      );
      assert.equal(plainAb, 'hello from accepter');

      const outBa = await asDevice(requesterVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: requester.fingerprint,
          peerFingerprint: accepter.fingerprint,
          text: 'hello from requester',
        }),
      );
      assert.equal(outBa.mode, 'pq-ratchet');
      const envBa = messagingEnvelope({
        conversationId,
        senderFingerprint: requester.fingerprint,
        textMode: 'pq-ratchet',
        pqPrepared: outBa,
      });

      const plainBa = await asDevice(accepterVault, () =>
        tryDecryptInboundPqDm({
          conversationId,
          localFingerprint: accepter.fingerprint,
          peerFingerprint: requester.fingerprint,
          pqRatchet: envBa.pqRatchet,
          pqSessionInit: envBa.pqSessionInit,
        }),
      );
      assert.equal(plainBa, 'hello from requester');
    } finally {
      wipeIdentitySecrets(requester);
      wipeIdentitySecrets(accepter);
    }
  });

  it('late responder recovery: bind pending + decrypt first PQ without prior establish', async () => {
    const requester = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const accepter = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const requesterVault = new Map<string, string>();
    const accepterVault = new Map<string, string>();
    const requestId = 'req_pq_e2e_late_responder';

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

      // Simulate accept that bound pending but never persisted responder state
      // (e.g. SecureStore race) — only requestId → conversationId bind.
      await asDevice(requesterVault, () =>
        bindPendingHybridToConversation(requestId, conversationId),
      );

      const out = await asDevice(accepterVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: accepter.fingerprint,
          peerFingerprint: requester.fingerprint,
          text: 'Oh',
        }),
      );
      assert.equal(out.mode, 'pq-ratchet');
      const env = messagingEnvelope({
        conversationId,
        senderFingerprint: accepter.fingerprint,
        textMode: 'pq-ratchet',
        pqPrepared: out,
      });

      const plain = await asDevice(requesterVault, () =>
        tryDecryptInboundPqDm({
          conversationId,
          localFingerprint: requester.fingerprint,
          peerFingerprint: accepter.fingerprint,
          pqRatchet: env.pqRatchet,
          pqSessionInit: env.pqSessionInit,
        }),
      );
      assert.equal(plain, 'Oh');
    } finally {
      wipeIdentitySecrets(requester);
      wipeIdentitySecrets(accepter);
    }
  });
});

describe('legacy dmCrypto → PQ ratchet migration', () => {
  it('classic inbound still decrypts; later outbound uses pq-double-ratchet-v1', async () => {
    const alice: IdentityKeypair = await deriveIdentityFromMnemonic(
      createRecoveryPhrase(),
    );
    const bob: IdentityKeypair = await deriveIdentityFromMnemonic(
      createRecoveryPhrase(),
    );
    const aliceVault = new Map<string, string>();
    const bobVault = new Map<string, string>();

    try {
      const conversationId = deterministicDmConversationId(
        alice.fingerprint,
        bob.fingerprint,
      );
      const aliceKeys = publicKeysHex(alice);
      const bobKeys = publicKeysHex(bob);

      const aliceRoot = dmRoot(
        alice.x25519SecretKey,
        bobKeys.x25519PublicKeyHex,
        conversationId,
      );
      const bobRoot = dmRoot(
        bob.x25519SecretKey,
        aliceKeys.x25519PublicKeyHex,
        conversationId,
      );
      assert.equal(bytesToHex(aliceRoot), bytesToHex(bobRoot));

      // 1. Alice has no peer session_init yet → advertise + classic seal.
      const out1 = await asDevice(aliceVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: alice.fingerprint,
          peerFingerprint: bob.fingerprint,
          text: 'legacy ping',
        }),
      );
      assert.equal(out1.mode, 'dm-crypto-migrate');
      assert.equal(out1.pqRatchet, undefined);
      assert.equal(isUsableSessionInit(out1.pqSessionInit), true);

      const sealed1 = await encryptDmPayload(aliceRoot, utf8('legacy ping'));
      const env1 = messagingEnvelope({
        conversationId,
        senderFingerprint: alice.fingerprint,
        textMode: 'dm-crypto-migrate',
        pqPrepared: out1,
        classic: sealed1,
      });
      assert.equal(env1.pqRatchet, undefined);

      // 2. Bob: PQ decrypt returns null; classic AES-GCM still opens; session_init is noted.
      const pqMiss = await asDevice(bobVault, () =>
        tryDecryptInboundPqDm({
          conversationId,
          localFingerprint: bob.fingerprint,
          peerFingerprint: alice.fingerprint,
          pqRatchet: env1.pqRatchet,
          pqSessionInit: env1.pqSessionInit,
        }),
      );
      assert.equal(pqMiss, null);
      const classicPt = new TextDecoder().decode(
        decryptDmPayload(bobRoot, env1.ciphertextHex, env1.nonceHex),
      );
      assert.equal(classicPt, 'legacy ping');

      // 3. Bob now has peer init → outbound uses live ratchet.
      const out2 = await asDevice(bobVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: bob.fingerprint,
          peerFingerprint: alice.fingerprint,
          text: 'ratchet pong',
        }),
      );
      assert.equal(out2.mode, 'pq-ratchet');
      assert.ok(out2.pqRatchet);
      assert.equal(out2.pqRatchet.protocol, 'pq-double-ratchet-v1');

      const env2 = messagingEnvelope({
        conversationId,
        senderFingerprint: bob.fingerprint,
        textMode: 'pq-ratchet',
        pqPrepared: out2,
      });

      const plain2 = await asDevice(aliceVault, () =>
        tryDecryptInboundPqDm({
          conversationId,
          localFingerprint: alice.fingerprint,
          peerFingerprint: bob.fingerprint,
          pqRatchet: env2.pqRatchet,
          pqSessionInit: env2.pqSessionInit,
        }),
      );
      assert.equal(plain2, 'ratchet pong');

      // 4. Alice subsequent send is ratchet too (both sides have session_init).
      const out3 = await asDevice(aliceVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: alice.fingerprint,
          peerFingerprint: bob.fingerprint,
          text: 'ratchet now both ways',
        }),
      );
      assert.equal(out3.mode, 'pq-ratchet');
      const env3 = messagingEnvelope({
        conversationId,
        senderFingerprint: alice.fingerprint,
        textMode: 'pq-ratchet',
        pqPrepared: out3,
      });
      const plain3 = await asDevice(bobVault, () =>
        tryDecryptInboundPqDm({
          conversationId,
          localFingerprint: bob.fingerprint,
          peerFingerprint: alice.fingerprint,
          pqRatchet: env3.pqRatchet,
          pqSessionInit: env3.pqSessionInit,
        }),
      );
      assert.equal(plain3, 'ratchet now both ways');
      wipeBytes(aliceRoot);
      wipeBytes(bobRoot);
    } finally {
      wipeIdentitySecrets(alice);
      wipeIdentitySecrets(bob);
    }
  });
});

describe('inbound PQ tamper', () => {
  it('rejects a flipped ciphertext through tryDecryptInboundPqDm', async () => {
    const alice = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const bob = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const aliceVault = new Map<string, string>();
    const bobVault = new Map<string, string>();
    const requestId = 'req_pq_e2e_tamper';

    try {
      const conversationId = deterministicDmConversationId(
        alice.fingerprint,
        bob.fingerprint,
      );
      const bobHybrid = await asDevice(bobVault, () =>
        ensurePendingHybridForRequest(requestId),
      );
      const init = await asDevice(aliceVault, () =>
        establishPqRatchetAsInitiator({
          conversationId,
          remoteX25519PublicHex: bobHybrid.x25519PublicKeyHex,
          remoteMlKemPublicHex: bobHybrid.mlKemPublicKeyHex,
        }),
      );
      await asDevice(bobVault, async () => {
        const pair = await loadPendingHybridPair(requestId);
        assert.ok(pair);
        await establishPqRatchetAsResponder(init, pair);
      });

      const out = await asDevice(aliceVault, () =>
        prepareOutboundDmCrypto({
          conversationId,
          localFingerprint: alice.fingerprint,
          peerFingerprint: bob.fingerprint,
          text: 'do not tamper',
        }),
      );
      assert.ok(out.pqRatchet);
      const parsed = JSON.parse(out.pqRatchet.wireJson) as {
        body: { ciphertextHex: string };
      };
      parsed.body.ciphertextHex = `${parsed.body.ciphertextHex.slice(0, -2)}ff`;
      const tampered = {
        protocol: 'pq-double-ratchet-v1' as const,
        wireJson: JSON.stringify(parsed),
      };

      await assert.rejects(
        () =>
          asDevice(bobVault, () =>
            tryDecryptInboundPqDm({
              conversationId,
              localFingerprint: bob.fingerprint,
              peerFingerprint: alice.fingerprint,
              pqRatchet: tampered,
              pqSessionInit: out.pqSessionInit,
            }),
          ),
        /invalid tag|déchiffrer|invalid/i,
      );
    } finally {
      wipeIdentitySecrets(alice);
      wipeIdentitySecrets(bob);
    }
  });
});

describe('classic AES-GCM tag check (epoch-0 dmCrypto)', () => {
  it('decryptDmPayload rejects tampered classic ciphertext', async () => {
    const key = new Uint8Array(32);
    key[0] = 7;
    const sealed = await encryptDmPayload(key, utf8('classic body'));
    const badCt = `${sealed.ciphertextHex.slice(0, -2)}aa`;
    assert.throws(() => decryptDmPayload(key, badCt, sealed.nonceHex));
    const pt = decryptDmPayload(key, sealed.ciphertextHex, sealed.nonceHex);
    assert.equal(new TextDecoder().decode(pt), 'classic body');
  });
});
