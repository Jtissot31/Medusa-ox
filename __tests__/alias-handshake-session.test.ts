/**
 * Alias handshake session: accepter can send immediately (no wait for inbound).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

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
} from '../src/crypto/keygen';
import { createRecoveryPhrase } from '../src/crypto/mnemonic';
import {
  mergeConversationMembers,
  otherMembers,
} from '../src/conversations/peers';
import type { Conversation, ConversationMember } from '../src/conversations/types';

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

function member(
  fingerprint: string,
  x25519: string,
): ConversationMember {
  return {
    fingerprint,
    ed25519PublicKeyHex: '11'.repeat(32),
    x25519PublicKeyHex: x25519,
    role: 'member',
  };
}

describe('alias handshake session (accepter can send)', () => {
  it('deterministic conversation id is identical for requester and accepter', async () => {
    const alice = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const bob = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    try {
      const fromAlice = deterministicDmConversationId(
        alice.fingerprint,
        bob.fingerprint,
      );
      const fromBob = deterministicDmConversationId(
        bob.fingerprint,
        alice.fingerprint,
      );
      assert.equal(fromAlice, fromBob);
      assert.match(fromAlice, /^dm_[0-9a-f]{32}$/);
    } finally {
      wipeIdentitySecrets(alice);
      wipeIdentitySecrets(bob);
    }
  });

  it('ECDH DM root is the same on both sides — accepter does not wait for inbound', async () => {
    const requester = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    const accepter = await deriveIdentityFromMnemonic(createRecoveryPhrase());
    try {
      const conversationId = deterministicDmConversationId(
        requester.fingerprint,
        accepter.fingerprint,
      );
      const requesterKeys = publicKeysHex(requester);
      const accepterKeys = publicKeysHex(accepter);

      // Accepter has requester keys from the sealed contact request.
      const accepterRoot = dmRoot(
        accepter.x25519SecretKey,
        requesterKeys.x25519PublicKeyHex,
        conversationId,
      );
      // Requester gets accepter keys from handshake_accept (or first DM).
      const requesterRoot = dmRoot(
        requester.x25519SecretKey,
        accepterKeys.x25519PublicKeyHex,
        conversationId,
      );
      assert.equal(bytesToHex(accepterRoot), bytesToHex(requesterRoot));
      wipeBytes(accepterRoot);
      wipeBytes(requesterRoot);
    } finally {
      wipeIdentitySecrets(requester);
      wipeIdentitySecrets(accepter);
    }
  });

  it('otherMembers ignores ox: prefix so composer is not stuck on self', () => {
    const selfOx = 'ox:' + 'ab'.repeat(32);
    const selfBare = 'ab'.repeat(32);
    const peerOx = 'ox:' + 'cd'.repeat(32);
    const conversation: Conversation = {
      id: 'dm_test',
      kind: 'dm',
      title: null,
      displayName: 'OX-425-789',
      createdAt: 1,
      ephemeralTimerSec: null,
      members: [
        member(selfBare, '22'.repeat(32)),
        member(peerOx, '33'.repeat(32)),
      ],
    };
    const peers = otherMembers(conversation, selfOx);
    assert.equal(peers.length, 1);
    assert.equal(peers[0]?.fingerprint, peerOx);

    const strict = conversation.members.filter((m) => m.fingerprint !== selfOx);
    assert.equal(strict.length, 2);
  });

  it('mergeConversationMembers heals peer keys and collapses ox: duplicates', () => {
    const peerBare = 'cd'.repeat(32);
    const peerOx = `ox:${peerBare}`;
    const existing = [
      member('ox:' + 'ab'.repeat(32), '00'.repeat(32)),
      member(peerBare, '00'.repeat(32)),
    ];
    const incoming = [
      member(peerOx, 'ff'.repeat(32)),
      member('ox:' + 'ab'.repeat(32), 'ee'.repeat(32)),
    ];
    const merged = mergeConversationMembers(existing, incoming);
    assert.equal(merged.length, 2);
    const peer = merged.find((m) => m.fingerprint === peerOx);
    assert.equal(peer?.x25519PublicKeyHex, 'ff'.repeat(32));
  });
});
