import { bytesToHex, wipeBytes } from '../crypto/bytes';
import { deterministicDmConversationId } from '../crypto/fingerprint';
import { publicKeysHex, type IdentityKeypair } from '../crypto/keygen';
import type {
  Conversation,
  ConversationKind,
  ConversationMember,
  EphemeralTimerSec,
  PublicIdentityBundle,
} from '../conversations/types';
import { generateFunnyContactName } from '../conversations/displayName';
import {
  getConversationRepository,
  type ConversationRepository,
} from '../conversations/repository';
import {
  createSenderChainKey,
  deriveDmRootKey,
  distributionFromRecord,
  openSenderKeyWithInviteToken,
  recordFromDistribution,
  sealSenderKeyForPeer,
  sealSenderKeyWithInviteToken,
} from '../groups/senderKeys';
import { STORE_KEYS, deviceBoundOptions, setSecret } from '../storage/secureStore';

import {
  buildInviteUrl,
  type InviteBundleV1,
  parseScannedPayload,
} from './payload';
import { assertValidIdentityOtBundle } from './identityOt';
import {
  ensureDeterministicDmWithPeer,
  redeemIdentityOtAllowingOfflineFallback,
} from './identityOtRedeem';
import { generateConversationId, generateInviteToken } from './token';

function requireRepo(): ConversationRepository {
  return getConversationRepository();
}

function selfMember(identity: IdentityKeypair, role: 'owner' | 'member'): ConversationMember {
  const keys = publicKeysHex(identity);
  return {
    fingerprint: keys.fingerprint,
    ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
    x25519PublicKeyHex: keys.x25519PublicKeyHex,
    role,
  };
}

function toPublicBundle(identity: IdentityKeypair): PublicIdentityBundle {
  const keys = publicKeysHex(identity);
  return {
    fingerprint: keys.fingerprint,
    ed25519PublicKeyHex: keys.ed25519PublicKeyHex,
    x25519PublicKeyHex: keys.x25519PublicKeyHex,
  };
}

export type CreatedInvite = {
  bundle: InviteBundleV1;
  url: string;
  conversation: Conversation;
};

/** Create a 1-on-1 invite (conversation UUID + 64-char token + QR bundle). */
export async function createDmInvite(
  identity: IdentityKeypair,
  ephemeralTimerSec: EphemeralTimerSec = null,
): Promise<CreatedInvite> {
  const repo = requireRepo();
  const token = await generateInviteToken();
  const conversationId = await generateConversationId();
  const now = Date.now();

  const conversation: Conversation = {
    id: conversationId,
    kind: 'dm',
    title: null,
    displayName: generateFunnyContactName(),
    createdAt: now,
    ephemeralTimerSec,
    members: [selfMember(identity, 'owner')],
  };
  await repo.upsertConversation(conversation);

  const bundle: InviteBundleV1 = {
    v: 1,
    kind: 'dm',
    token,
    conversationId,
    title: null,
    inviter: toPublicBundle(identity),
  };
  const url = buildInviteUrl(bundle);

  await repo.upsertInvite({
    token,
    kind: 'dm',
    conversationId,
    status: 'pending',
    payloadJson: JSON.stringify(bundle),
    createdAt: now,
    expiresAt: null,
    direction: 'outbound',
  });

  return { bundle, url, conversation };
}

/** Create a group + invite with token-sealed Sender Key distribution. */
export async function createGroupInvite(
  identity: IdentityKeypair,
  title: string,
  ephemeralTimerSec: EphemeralTimerSec = null,
): Promise<CreatedInvite> {
  const repo = requireRepo();
  const token = await generateInviteToken();
  const conversationId = await generateConversationId();
  const now = Date.now();
  const trimmedTitle = title.trim() || 'Groupe OX';

  const conversation: Conversation = {
    id: conversationId,
    kind: 'group',
    title: trimmedTitle,
    displayName: null,
    createdAt: now,
    ephemeralTimerSec,
    members: [selfMember(identity, 'owner')],
  };
  await repo.upsertConversation(conversation);

  const chainKey = await createSenderChainKey();
  const ownRecord = {
    conversationId,
    ownerFingerprint: identity.fingerprint,
    chainKeyHex: bytesToHex(chainKey),
    messageNumber: 0,
    updatedAt: now,
  };
  wipeBytes(chainKey);
  await repo.upsertSenderKey(ownRecord);

  const sealed = await sealSenderKeyWithInviteToken(
    distributionFromRecord(ownRecord),
    token,
  );

  const bundle: InviteBundleV1 = {
    v: 1,
    kind: 'group',
    token,
    conversationId,
    title: trimmedTitle,
    inviter: toPublicBundle(identity),
    senderKeySeal: {
      ciphertextHex: sealed.ciphertextHex,
      nonceHex: sealed.nonceHex,
    },
  };
  const url = buildInviteUrl(bundle);

  await repo.upsertInvite({
    token,
    kind: 'group',
    conversationId,
    status: 'pending',
    payloadJson: JSON.stringify(bundle),
    createdAt: now,
    expiresAt: null,
    direction: 'outbound',
  });

  return { bundle, url, conversation };
}

export type AcceptResult = {
  conversation: Conversation;
  kind: ConversationKind;
  /** True if we already had this conversation. */
  alreadyJoined: boolean;
};

/** Accept a scanned invite QR (1-on-1 ECDH root + group Sender Keys). */
export async function acceptInviteFromScan(
  rawQr: string,
  identity: IdentityKeypair,
): Promise<AcceptResult> {
  const parsed = parseScannedPayload(rawQr);
  if (parsed.type !== 'invite') {
    throw new Error('Ce QR est une identité publique, pas une invitation.');
  }
  return acceptInviteBundle(parsed.bundle, identity);
}

export async function acceptInviteBundle(
  bundle: InviteBundleV1,
  identity: IdentityKeypair,
): Promise<AcceptResult> {
  const repo = requireRepo();

  if (bundle.inviter.fingerprint === identity.fingerprint) {
    throw new Error('Vous ne pouvez pas accepter votre propre invitation.');
  }

  const existing = await repo.getConversation(bundle.conversationId);
  if (existing) {
    const alreadyMember = existing.members.some(
      (m) => m.fingerprint === identity.fingerprint,
    );
    if (alreadyMember) {
      return { conversation: existing, kind: bundle.kind, alreadyJoined: true };
    }
  }

  const inviterMember: ConversationMember = {
    fingerprint: bundle.inviter.fingerprint,
    ed25519PublicKeyHex: bundle.inviter.ed25519PublicKeyHex,
    x25519PublicKeyHex: bundle.inviter.x25519PublicKeyHex,
    role: 'owner',
  };

  const conversation: Conversation = {
    id: bundle.conversationId,
    kind: bundle.kind,
    title: bundle.title,
    displayName:
      bundle.kind === 'dm'
        ? existing?.displayName ?? generateFunnyContactName()
        : null,
    createdAt: existing?.createdAt ?? Date.now(),
    ephemeralTimerSec: existing?.ephemeralTimerSec ?? null,
    members: [inviterMember, selfMember(identity, 'member')],
  };
  await repo.upsertConversation(conversation);

  if (bundle.kind === 'dm') {
    const root = deriveDmRootKey(
      identity.x25519SecretKey,
      bundle.inviter.x25519PublicKeyHex,
      bundle.conversationId,
    );
    try {
      // Device-bound stash for Phase 4 messaging — never log.
      await setSecret(
        dmRootStoreKey(bundle.conversationId),
        bytesToHex(root),
        deviceBoundOptions(),
      );
    } finally {
      wipeBytes(root);
    }
  } else {
    if (!bundle.senderKeySeal) {
      throw new Error('Invitation de groupe sans Sender Key.');
    }
    const dist = openSenderKeyWithInviteToken(bundle.senderKeySeal, bundle.token);
    await repo.upsertSenderKey(recordFromDistribution(bundle.conversationId, dist));

    // Own chain for encrypting to the group
    const chainKey = await createSenderChainKey();
    await repo.upsertSenderKey({
      conversationId: bundle.conversationId,
      ownerFingerprint: identity.fingerprint,
      chainKeyHex: bytesToHex(chainKey),
      messageNumber: 0,
      updatedAt: Date.now(),
    });
    wipeBytes(chainKey);
  }

  await repo.upsertInvite({
    token: bundle.token,
    kind: bundle.kind,
    conversationId: bundle.conversationId,
    status: 'accepted',
    payloadJson: JSON.stringify(bundle),
    createdAt: Date.now(),
    expiresAt: null,
    direction: 'inbound',
  });

  return { conversation, kind: bundle.kind, alreadyJoined: false };
}

async function findExistingDmWithPeer(
  repo: ConversationRepository,
  selfFingerprint: string,
  peerFingerprint: string,
): Promise<Conversation | null> {
  const conversations = await repo.listConversations();
  for (const conversation of conversations) {
    if (conversation.kind !== 'dm') {
      continue;
    }
    const fingerprints = new Set(conversation.members.map((m) => m.fingerprint));
    if (fingerprints.has(selfFingerprint) && fingerprints.has(peerFingerprint)) {
      return conversation;
    }
  }
  return null;
}

/**
 * Start or reopen a 1-on-1 from a scanned public-key QR.
 *
 * Validates OT signature, then asks the owner (short window). On `ok` or if the
 * owner is offline / times out, creates the DM from QR keys (optimistic
 * fallback — no 20s hang). Throws French errors only for invalid signature or
 * owner reject (`used` / `disabled` / `invalid`).
 */
export async function startDmFromIdentityScan(
  rawQr: string,
  identity: IdentityKeypair,
): Promise<AcceptResult> {
  const parsed = parseScannedPayload(rawQr);
  if (parsed.type !== 'identity') {
    throw new Error('Ce QR est une invitation, pas une identité publique.');
  }
  assertValidIdentityOtBundle(parsed.bundle);
  const peer = parsed.bundle.identity;
  const ot = parsed.bundle.otToken;
  if (peer.fingerprint === identity.fingerprint) {
    throw new Error('Vous ne pouvez pas vous ajouter vous-même.');
  }

  const repo = requireRepo();
  const existing = await findExistingDmWithPeer(
    repo,
    identity.fingerprint,
    peer.fingerprint,
  );
  if (existing) {
    return { conversation: existing, kind: 'dm', alreadyJoined: true };
  }

  const conversationId = deterministicDmConversationId(
    identity.fingerprint,
    peer.fingerprint,
  );

  // Short reject window when owner is online; on timeout/relay down, still add.
  await redeemIdentityOtAllowingOfflineFallback(
    identity,
    peer,
    ot,
    conversationId,
  );

  const conversation = await ensureDeterministicDmWithPeer(identity, peer);
  return { conversation, kind: 'dm', alreadyJoined: false };
}

/**
 * Add a member to a group by scanning their public-key QR.
 * Seals our current Sender Key distribution to their X25519 (stored for Phase 4 outbox).
 */
export async function addGroupMemberFromIdentityScan(
  conversationId: string,
  rawQr: string,
  identity: IdentityKeypair,
): Promise<{ member: ConversationMember; sealedForPeerHex: string }> {
  const repo = requireRepo();
  const conversation = await repo.getConversation(conversationId);
  if (!conversation || conversation.kind !== 'group') {
    throw new Error('Groupe introuvable.');
  }

  const parsed = parseScannedPayload(rawQr);
  if (parsed.type !== 'identity') {
    throw new Error('Scannez le QR d’identité publique du membre.');
  }
  assertValidIdentityOtBundle(parsed.bundle);
  const peer = parsed.bundle.identity;
  if (peer.fingerprint === identity.fingerprint) {
    throw new Error('Impossible de s’ajouter soi-même.');
  }

  await redeemIdentityOtAllowingOfflineFallback(
    identity,
    peer,
    parsed.bundle.otToken,
    conversationId,
  );

  const member: ConversationMember = {
    fingerprint: peer.fingerprint,
    ed25519PublicKeyHex: peer.ed25519PublicKeyHex,
    x25519PublicKeyHex: peer.x25519PublicKeyHex,
    role: 'member',
  };
  await repo.addMember(conversationId, member);

  const ownKey = await repo.getSenderKey(conversationId, identity.fingerprint);
  if (!ownKey) {
    throw new Error('Sender Key locale absente pour ce groupe.');
  }
  const sealed = await sealSenderKeyForPeer(
    distributionFromRecord(ownKey),
    peer.x25519PublicKeyHex,
  );
  const sealedForPeerHex = bytesToHex(
    new TextEncoder().encode(JSON.stringify(sealed)),
  );

  // Pending distribution for Phase 4 outbox (device-bound).
  await setSecret(
    senderDistStoreKey(conversationId, peer.fingerprint),
    JSON.stringify(sealed),
    deviceBoundOptions(),
  );

  return { member, sealedForPeerHex };
}

function dmRootStoreKey(conversationId: string): string {
  return `${STORE_KEYS.DM_ROOT_PREFIX}.${conversationId}`;
}

function senderDistStoreKey(conversationId: string, fingerprint: string): string {
  const safeFp = fingerprint.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${STORE_KEYS.SENDER_DIST_PREFIX}.${conversationId}.${safeFp}`;
}

/**
 * Complete a local DM by attaching the peer's public keys (scan their identity QR).
 * Also derives/stores the ECDH root on the inviter side.
 */
export async function attachDmPeerFromIdentityScan(
  conversationId: string,
  rawQr: string,
  identity: IdentityKeypair,
): Promise<ConversationMember> {
  const repo = requireRepo();
  const conversation = await repo.getConversation(conversationId);
  if (!conversation || conversation.kind !== 'dm') {
    throw new Error('Conversation 1-on-1 introuvable.');
  }

  const parsed = parseScannedPayload(rawQr);
  if (parsed.type !== 'identity') {
    throw new Error('Scannez le QR d’identité du correspondant.');
  }
  assertValidIdentityOtBundle(parsed.bundle);
  const peer = parsed.bundle.identity;
  if (peer.fingerprint === identity.fingerprint) {
    throw new Error('Ce QR est le vôtre.');
  }

  await redeemIdentityOtAllowingOfflineFallback(
    identity,
    peer,
    parsed.bundle.otToken,
    conversationId,
  );

  const member: ConversationMember = {
    fingerprint: peer.fingerprint,
    ed25519PublicKeyHex: peer.ed25519PublicKeyHex,
    x25519PublicKeyHex: peer.x25519PublicKeyHex,
    role: 'member',
  };
  await repo.addMember(conversationId, member);

  if (!conversation.displayName?.trim()) {
    await repo.setDisplayName(conversationId, generateFunnyContactName());
  }

  const root = deriveDmRootKey(
    identity.x25519SecretKey,
    peer.x25519PublicKeyHex,
    conversationId,
  );
  try {
    await setSecret(
      dmRootStoreKey(conversationId),
      bytesToHex(root),
      deviceBoundOptions(),
    );
  } finally {
    wipeBytes(root);
  }

  const invites = await repo.listInvites();
  const pending = invites.find(
    (i) => i.conversationId === conversationId && i.status === 'pending',
  );
  if (pending) {
    await repo.setInviteStatus(pending.token, 'accepted');
  }

  return member;
}
