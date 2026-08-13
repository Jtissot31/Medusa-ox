/**
 * Relay handshake for one-time identity QR redeem.
 *
 * Scanner seals a redeem to the owner's X25519 (from the QR) via ephemeral ECDH
 * and sends it over call_signal. Owner verifies OT, rotates, replies sealed to
 * the scanner. Photo replays of a spent OT get status `used`.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { x25519 } from '@noble/curves/ed25519.js';
import * as Crypto from 'expo-crypto';

import type { PublicIdentityBundle } from '../conversations/types';
import {
  getConversationRepository,
} from '../conversations/repository';
import { generateFunnyContactName } from '../conversations/displayName';
import type { Conversation, ConversationMember } from '../conversations/types';
import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../crypto/bytes';
import { deterministicDmConversationId } from '../crypto/fingerprint';
import { publicKeysHex, type IdentityKeypair } from '../crypto/keygen';
import { deriveDmRootKey } from '../groups/senderKeys';
import { ensureRelaySubscribed } from '../network/messaging';
import { getRelayClient } from '../network/websocket';
import { deviceBoundOptions, setSecret, STORE_KEYS } from '../storage/secureStore';

import { consumeActiveOtIfMatch } from './identityOt';
import { isInviteToken } from './token';

const OT_SEAL_INFO = utf8('MEDUSA-OX-IDENTITY-OT-SEAL-v1');

export const IDENTITY_OT_REDEEM_TIMEOUT_MS = 20_000;

export type IdentityOtRedeemPayload = {
  v: 1;
  t: 'identity_ot_redeem';
  ot: string;
  requester: PublicIdentityBundle;
  conversationId: string;
  ts: number;
};

export type IdentityOtRedeemReply = {
  v: 1;
  t: 'identity_ot_redeem_reply';
  ot: string;
  status: 'ok' | 'used' | 'invalid' | 'disabled';
  conversationId: string;
  owner: PublicIdentityBundle;
  ts: number;
};

type OtSeal = {
  ephX25519PublicKeyHex: string;
  ciphertextHex: string;
  nonceHex: string;
  /** Marks OT seals so decrypt can distinguish from DM call_signal. */
  oxOt: 1;
};

type PendingRedeem = {
  resolve: (reply: IdentityOtRedeemReply) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const pendingByOt = new Map<string, PendingRedeem>();

function assertPublicIdentity(identity: PublicIdentityBundle | undefined): void {
  if (
    !identity ||
    typeof identity.fingerprint !== 'string' ||
    !identity.fingerprint.startsWith('ox:') ||
    typeof identity.ed25519PublicKeyHex !== 'string' ||
    identity.ed25519PublicKeyHex.length !== 64 ||
    typeof identity.x25519PublicKeyHex !== 'string' ||
    identity.x25519PublicKeyHex.length !== 64
  ) {
    throw new Error('Identité publique invalide.');
  }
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

function dmRootStoreKey(conversationId: string): string {
  return `${STORE_KEYS.DM_ROOT_PREFIX}.${conversationId}`;
}

async function sealToPeerX25519(
  plaintext: Uint8Array,
  peerX25519PublicKeyHex: string,
): Promise<OtSeal> {
  const ephSecret = await Crypto.getRandomBytesAsync(32);
  const ephPublic = x25519.getPublicKey(ephSecret);
  const peerPk = hexToBytes(peerX25519PublicKeyHex);
  const shared = x25519.getSharedSecret(ephSecret, peerPk);
  wipeBytes(ephSecret);
  try {
    const key = hkdf(sha256, shared, undefined, OT_SEAL_INFO, 32);
    const nonce = await Crypto.getRandomBytesAsync(12);
    const aes = gcm(key, nonce);
    const ciphertext = aes.encrypt(plaintext);
    wipeBytes(key);
    return {
      oxOt: 1,
      ephX25519PublicKeyHex: bytesToHex(ephPublic),
      ciphertextHex: bytesToHex(ciphertext),
      nonceHex: bytesToHex(nonce),
    };
  } finally {
    wipeBytes(shared);
  }
}

function openOtSeal(
  sealed: OtSeal,
  myX25519SecretKey: Uint8Array,
): Uint8Array {
  const ephPk = hexToBytes(sealed.ephX25519PublicKeyHex);
  const shared = x25519.getSharedSecret(myX25519SecretKey, ephPk);
  try {
    const key = hkdf(sha256, shared, undefined, OT_SEAL_INFO, 32);
    const aes = gcm(key, hexToBytes(sealed.nonceHex));
    const plaintext = aes.decrypt(hexToBytes(sealed.ciphertextHex));
    wipeBytes(key);
    return plaintext;
  } finally {
    wipeBytes(shared);
  }
}

function packOtSealFrame(sealed: OtSeal): { ciphertextHex: string; nonceHex: string } {
  const envelope = JSON.stringify(sealed);
  return {
    ciphertextHex: bytesToHex(utf8(envelope)),
    nonceHex: sealed.nonceHex,
  };
}

function tryParseOtSealFrame(
  ciphertextHex: string,
  nonceHex: string,
): OtSeal | null {
  try {
    const raw = new TextDecoder().decode(hexToBytes(ciphertextHex));
    const parsed = JSON.parse(raw) as Partial<OtSeal>;
    if (
      parsed.oxOt !== 1 ||
      typeof parsed.ephX25519PublicKeyHex !== 'string' ||
      typeof parsed.ciphertextHex !== 'string' ||
      typeof parsed.nonceHex !== 'string' ||
      parsed.nonceHex !== nonceHex
    ) {
      return null;
    }
    return parsed as OtSeal;
  } catch {
    return null;
  }
}

async function sendOtSealToFingerprint(
  identity: IdentityKeypair,
  toFingerprint: string,
  peerX25519PublicKeyHex: string,
  payload: object,
): Promise<void> {
  await ensureRelaySubscribed(identity);
  const sealed = await sealToPeerX25519(
    utf8(JSON.stringify(payload)),
    peerX25519PublicKeyHex,
  );
  const frame = packOtSealFrame(sealed);
  const client = getRelayClient();
  const sent = client.sendCallSignal({
    to: toFingerprint,
    ciphertextHex: frame.ciphertextHex,
    nonceHex: frame.nonceHex,
  });
  if (!sent) {
    throw new Error(
      'Relais indisponible — impossible de valider le QR. Réessayez quand le propriétaire est en ligne.',
    );
  }
}

export function waitForOtRedeemReply(
  ot: string,
  timeoutMs: number = IDENTITY_OT_REDEEM_TIMEOUT_MS,
): Promise<IdentityOtRedeemReply> {
  const key = ot.toLowerCase();
  const existing = pendingByOt.get(key);
  if (existing) {
    clearTimeout(existing.timer);
    pendingByOt.delete(key);
    existing.reject(new Error('Nouvelle tentative de validation du QR.'));
  }

  return new Promise<IdentityOtRedeemReply>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingByOt.delete(key);
      reject(
        new Error(
          'En attente de confirmation — le propriétaire du QR est hors ligne. Réessayez.',
        ),
      );
    }, timeoutMs);

    pendingByOt.set(key, {
      resolve: (reply) => {
        clearTimeout(timer);
        pendingByOt.delete(key);
        resolve(reply);
      },
      reject: (err) => {
        clearTimeout(timer);
        pendingByOt.delete(key);
        reject(err);
      },
      timer,
    });
  });
}

function settlePendingReply(reply: IdentityOtRedeemReply): void {
  const pending = pendingByOt.get(reply.ot.toLowerCase());
  if (!pending) {
    return;
  }
  pending.resolve(reply);
}

async function storeDmRoot(
  identity: IdentityKeypair,
  peer: PublicIdentityBundle,
  conversationId: string,
): Promise<void> {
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
}

async function upsertDeterministicDm(
  identity: IdentityKeypair,
  peer: PublicIdentityBundle,
): Promise<Conversation> {
  const repo = getConversationRepository();
  const conversationId = deterministicDmConversationId(
    identity.fingerprint,
    peer.fingerprint,
  );
  const existing = await repo.getConversation(conversationId);
  if (existing) {
    const hasPeer = existing.members.some((m) => m.fingerprint === peer.fingerprint);
    if (!hasPeer) {
      await repo.addMember(conversationId, {
        fingerprint: peer.fingerprint,
        ed25519PublicKeyHex: peer.ed25519PublicKeyHex,
        x25519PublicKeyHex: peer.x25519PublicKeyHex,
        role: 'member',
      });
    }
    await storeDmRoot(identity, peer, conversationId);
    return (await repo.getConversation(conversationId)) ?? existing;
  }

  const now = Date.now();
  const peerMember: ConversationMember = {
    fingerprint: peer.fingerprint,
    ed25519PublicKeyHex: peer.ed25519PublicKeyHex,
    x25519PublicKeyHex: peer.x25519PublicKeyHex,
    role: 'member',
  };
  const conversation: Conversation = {
    id: conversationId,
    kind: 'dm',
    title: null,
    displayName: generateFunnyContactName(),
    createdAt: now,
    ephemeralTimerSec: null,
    members: [selfMember(identity, 'owner'), peerMember],
  };
  await repo.upsertConversation(conversation);
  await storeDmRoot(identity, peer, conversationId);
  return conversation;
}

async function handleRedeemRequest(
  identity: IdentityKeypair,
  redeem: IdentityOtRedeemPayload,
): Promise<void> {
  assertPublicIdentity(redeem.requester);
  if (redeem.requester.fingerprint === identity.fingerprint) {
    return;
  }
  if (!isInviteToken(redeem.ot)) {
    return;
  }

  const { status } = await consumeActiveOtIfMatch(identity, redeem.ot);

  if (status === 'ok') {
    await upsertDeterministicDm(identity, redeem.requester);
  }

  const reply: IdentityOtRedeemReply = {
    v: 1,
    t: 'identity_ot_redeem_reply',
    ot: redeem.ot.toLowerCase(),
    status,
    conversationId: redeem.conversationId,
    owner: toPublicBundle(identity),
    ts: Date.now(),
  };

  await sendOtSealToFingerprint(
    identity,
    redeem.requester.fingerprint,
    redeem.requester.x25519PublicKeyHex,
    reply,
  );
}

/**
 * Try to decrypt an inbound call_signal as an OT seal.
 * @returns true if consumed (caller must skip VoIP decrypt).
 */
export async function tryHandleIncomingOtSeal(
  identity: IdentityKeypair,
  ciphertextHex: string,
  nonceHex: string,
): Promise<boolean> {
  const sealed = tryParseOtSealFrame(ciphertextHex, nonceHex);
  if (!sealed) {
    return false;
  }

  let plaintext: Uint8Array;
  try {
    plaintext = openOtSeal(sealed, identity.x25519SecretKey);
  } catch {
    return false;
  }

  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
  } catch {
    return false;
  }

  if (!data || typeof data !== 'object') {
    return false;
  }

  const record = data as Record<string, unknown>;
  if (record.v !== 1 || typeof record.t !== 'string') {
    return false;
  }

  if (record.t === 'identity_ot_redeem') {
    const redeem = record as unknown as IdentityOtRedeemPayload;
    void handleRedeemRequest(identity, redeem).catch(() => {
      /* best-effort */
    });
    return true;
  }

  if (record.t === 'identity_ot_redeem_reply') {
    const reply = record as unknown as IdentityOtRedeemReply;
    if (
      (reply.status === 'ok' ||
        reply.status === 'used' ||
        reply.status === 'invalid' ||
        reply.status === 'disabled') &&
      isInviteToken(reply.ot)
    ) {
      settlePendingReply({
        ...reply,
        ot: reply.ot.toLowerCase(),
      });
    }
    return true;
  }

  return false;
}

export async function sendIdentityOtRedeem(
  identity: IdentityKeypair,
  owner: PublicIdentityBundle,
  ot: string,
  conversationId: string,
): Promise<void> {
  const payload: IdentityOtRedeemPayload = {
    v: 1,
    t: 'identity_ot_redeem',
    ot: ot.toLowerCase(),
    requester: toPublicBundle(identity),
    conversationId,
    ts: Date.now(),
  };
  await sendOtSealToFingerprint(
    identity,
    owner.fingerprint,
    owner.x25519PublicKeyHex,
    payload,
  );
}

export async function redeemIdentityOtAndWait(
  identity: IdentityKeypair,
  owner: PublicIdentityBundle,
  ot: string,
  conversationId: string,
): Promise<IdentityOtRedeemReply> {
  const normalized = ot.toLowerCase();
  const waitPromise = waitForOtRedeemReply(normalized);
  try {
    await sendIdentityOtRedeem(identity, owner, normalized, conversationId);
  } catch (err) {
    const pending = pendingByOt.get(normalized);
    if (pending) {
      clearTimeout(pending.timer);
      pendingByOt.delete(normalized);
    }
    throw err;
  }
  return waitPromise;
}

/**
 * Fire-and-forget OT redeem to the owner (rotation / owner-side DM).
 * Scanner UX must not block on this — keys + signature already live in the QR.
 */
export function notifyOwnerIdentityOtRedeem(
  identity: IdentityKeypair,
  owner: PublicIdentityBundle,
  ot: string,
  conversationId: string,
): void {
  void sendIdentityOtRedeem(identity, owner, ot, conversationId).catch(() => {
    /* owner offline / relay down — contact already created from signed QR */
  });
}

/** Default window to catch owner reject (used / disabled) without hanging UX. */
export const IDENTITY_OT_REJECT_WINDOW_MS = 3_000;

function clearPendingOtWait(ot: string): void {
  const key = ot.toLowerCase();
  const pending = pendingByOt.get(key);
  if (!pending) {
    return;
  }
  clearTimeout(pending.timer);
  pendingByOt.delete(key);
}

/**
 * Ask the owner to consume the OT. Prefer a quick ACK when online:
 * - `ok` → owner accepted / rotated
 * - `offline_fallback` → timeout or relay down (caller creates from signed QR)
 * Throws on owner `used` / `disabled` / `invalid` with French errors.
 */
export async function redeemIdentityOtAllowingOfflineFallback(
  identity: IdentityKeypair,
  owner: PublicIdentityBundle,
  ot: string,
  conversationId: string,
  rejectWindowMs: number = IDENTITY_OT_REJECT_WINDOW_MS,
): Promise<'ok' | 'offline_fallback'> {
  const normalized = ot.toLowerCase();
  const waitPromise = waitForOtRedeemReply(normalized, rejectWindowMs);
  try {
    await sendIdentityOtRedeem(identity, owner, normalized, conversationId);
  } catch {
    clearPendingOtWait(normalized);
    // Still best-effort later is pointless if send failed now; caller creates locally.
    return 'offline_fallback';
  }

  try {
    const reply = await waitPromise;
    if (reply.status !== 'ok') {
      throw mapOtRedeemStatusToError(reply.status);
    }
    return 'ok';
  } catch (err) {
    if (err instanceof OtRedeemRejectedError) {
      throw err;
    }
    // Timeout / wait cancelled — redeem already sent; owner may still rotate.
    return 'offline_fallback';
  }
}

export class OtRedeemRejectedError extends Error {
  readonly status: 'used' | 'invalid' | 'disabled';

  constructor(status: 'used' | 'invalid' | 'disabled') {
    super(otRedeemStatusMessage(status));
    this.name = 'OtRedeemRejectedError';
    this.status = status;
  }
}

function otRedeemStatusMessage(
  status: 'used' | 'invalid' | 'disabled',
): string {
  if (status === 'used') {
    return 'Ce QR a déjà été utilisé.';
  }
  if (status === 'disabled') {
    return 'Ce QR est désactivé — le propriétaire n’accepte plus de nouvelles demandes.';
  }
  return 'Ce QR d’identité n’est plus valide.';
}

export function mapOtRedeemStatusToError(
  status: 'used' | 'invalid' | 'disabled',
): Error {
  return new OtRedeemRejectedError(status);
}

export async function ensureDeterministicDmWithPeer(
  identity: IdentityKeypair,
  peer: PublicIdentityBundle,
): Promise<Conversation> {
  return upsertDeterministicDm(identity, peer);
}
