/**
 * Live DM integration for the PQ hybrid Double Ratchet.
 *
 * New friend sessions establish ratchet state at accept time.
 * Legacy dmCrypto-only sessions migrate on the next message exchange
 * (advertise session_init, then switch outbound to ratchet).
 */
import { bytesToHex, hexToBytes } from '../crypto/bytes';
import {
  createInitiatorSession,
  createResponderSession,
  decryptPqRatchetDm,
  encryptPqRatchetDm,
  isPqRatchetEnvelope,
  loadRatchetState,
  persistRatchetState,
  PQ_RATCHET_WIRE_VERSION,
  type PqRatchetEnvelope,
  type RatchetState,
  type SessionInitWirePayload,
  wipeState,
} from '../crypto/pq-double-ratchet';
import {
  encodeHybridPublicKeys,
  generateHybridKeyPair,
  hybridPublicKeysFromPair,
  type HybridKeyPair,
  wipeHybridKeyPair,
} from '../crypto/pq-double-ratchet/PQCryptoPrimitives';

const PENDING_PAIR_PREFIX = 'ox.pq.ratchet.pending.v1';
const PEER_INIT_PREFIX = 'ox.pq.ratchet.peerinit.v1';

async function writeSecret(key: string, value: string): Promise<void> {
  try {
    const { setSecret } = await import('../storage/secureStore');
    await setSecret(key, value);
    return;
  } catch {
    // SecureStore unavailable (web / Node).
  }
  const { setFallbackSecret } = await import('../storage/fallbackSecrets');
  setFallbackSecret(key, value);
}

async function readSecret(key: string): Promise<string | null> {
  try {
    const { getSecretQuiet } = await import('../storage/secureStore');
    const raw = await getSecretQuiet(key);
    if (raw) {
      return raw;
    }
  } catch {
    // fall through
  }
  const { getFallbackSecret } = await import('../storage/fallbackSecrets');
  return getFallbackSecret(key);
}

async function removeSecret(key: string): Promise<void> {
  try {
    const { deleteSecretQuiet } = await import('../storage/secureStore');
    await deleteSecretQuiet(key);
  } catch {
    // ignore
  }
  const { deleteFallbackSecret } = await import('../storage/fallbackSecrets');
  deleteFallbackSecret(key);
}

type StoredHybridPair = {
  x25519SecretKeyHex: string;
  x25519PublicKeyHex: string;
  mlKemSecretKeyHex: string;
  mlKemPublicKeyHex: string;
};

function pendingPairKey(requestOrConversationId: string): string {
  return `${PENDING_PAIR_PREFIX}.${requestOrConversationId}`;
}

function peerInitKey(conversationId: string): string {
  return `${PEER_INIT_PREFIX}.${conversationId}`;
}

function pairFromStored(stored: StoredHybridPair): HybridKeyPair {
  return {
    x25519SecretKey: hexToBytes(stored.x25519SecretKeyHex),
    x25519PublicKey: hexToBytes(stored.x25519PublicKeyHex),
    mlKemSecretKey: hexToBytes(stored.mlKemSecretKeyHex),
    mlKemPublicKey: hexToBytes(stored.mlKemPublicKeyHex),
  };
}

function storeFromPair(pair: HybridKeyPair): StoredHybridPair {
  return {
    x25519SecretKeyHex: bytesToHex(pair.x25519SecretKey),
    x25519PublicKeyHex: bytesToHex(pair.x25519PublicKey),
    mlKemSecretKeyHex: bytesToHex(pair.mlKemSecretKey),
    mlKemPublicKeyHex: bytesToHex(pair.mlKemPublicKey),
  };
}

function sessionInitFromPair(
  conversationId: string,
  pair: HybridKeyPair,
): SessionInitWirePayload {
  const pub = encodeHybridPublicKeys(hybridPublicKeysFromPair(pair));
  return {
    v: PQ_RATCHET_WIRE_VERSION,
    kind: 'session_init',
    conversationId,
    x25519PublicKeyHex: pub.x25519PublicKeyHex,
    mlKemPublicKeyHex: pub.mlKemPublicKeyHex,
    cipher: 'aes-gcm',
  };
}

function sessionInitFromState(state: RatchetState): SessionInitWirePayload {
  return {
    v: PQ_RATCHET_WIRE_VERSION,
    kind: 'session_init',
    conversationId: state.conversationId,
    x25519PublicKeyHex: state.localX25519PublicHex,
    mlKemPublicKeyHex: state.localMlKemPublicHex,
    cipher: state.cipher,
  };
}

export function isUsableSessionInit(
  value: unknown,
): value is SessionInitWirePayload {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const init = value as Partial<SessionInitWirePayload>;
  return (
    init.v === PQ_RATCHET_WIRE_VERSION &&
    init.kind === 'session_init' &&
    typeof init.conversationId === 'string' &&
    typeof init.x25519PublicKeyHex === 'string' &&
    typeof init.mlKemPublicKeyHex === 'string' &&
    (init.cipher === 'aes-gcm' || init.cipher === 'xchacha20')
  );
}

/** Lower fingerprint (without ox:) is the deterministic initiator for migration. */
export function pqRatchetRole(
  localFingerprint: string,
  peerFingerprint: string,
): 'initiator' | 'responder' {
  const a = localFingerprint.trim().toLowerCase().replace(/^ox:/, '');
  const b = peerFingerprint.trim().toLowerCase().replace(/^ox:/, '');
  return a <= b ? 'initiator' : 'responder';
}

export async function savePendingHybridPair(
  id: string,
  pair: HybridKeyPair,
): Promise<void> {
  await writeSecret(pendingPairKey(id), JSON.stringify(storeFromPair(pair)));
}

export async function loadPendingHybridPair(
  id: string,
): Promise<HybridKeyPair | null> {
  const raw = await readSecret(pendingPairKey(id));
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredHybridPair>;
    if (
      typeof parsed.x25519SecretKeyHex !== 'string' ||
      typeof parsed.x25519PublicKeyHex !== 'string' ||
      typeof parsed.mlKemSecretKeyHex !== 'string' ||
      typeof parsed.mlKemPublicKeyHex !== 'string'
    ) {
      return null;
    }
    return pairFromStored(parsed as StoredHybridPair);
  } catch {
    return null;
  }
}

export async function deletePendingHybridPair(id: string): Promise<void> {
  await removeSecret(pendingPairKey(id));
}

/**
 * Copy a pending hybrid pair from a contact-request id onto the DM conversation id.
 * Required so inbound PQ recovery uses the same secrets the accepter encapsulated to.
 */
export async function bindPendingHybridToConversation(
  requestId: string,
  conversationId: string,
): Promise<boolean> {
  if (!requestId || !conversationId) {
    return false;
  }
  if (requestId === conversationId) {
    return (await loadPendingHybridPair(conversationId)) != null;
  }
  const existingConv = await loadPendingHybridPair(conversationId);
  if (existingConv) {
    wipeHybridKeyPair(existingConv);
    return true;
  }
  const fromRequest = await loadPendingHybridPair(requestId);
  if (!fromRequest) {
    return false;
  }
  try {
    await savePendingHybridPair(conversationId, fromRequest);
    return true;
  } finally {
    wipeHybridKeyPair(fromRequest);
  }
}

/** Generate (or reuse) a hybrid pair for an outgoing contact request. */
export async function ensurePendingHybridForRequest(
  requestId: string,
): Promise<{
  x25519PublicKeyHex: string;
  mlKemPublicKeyHex: string;
}> {
  const existing = await loadPendingHybridPair(requestId);
  if (existing) {
    const pub = encodeHybridPublicKeys(hybridPublicKeysFromPair(existing));
    wipeHybridKeyPair(existing);
    return pub;
  }
  const pair = generateHybridKeyPair();
  try {
    await savePendingHybridPair(requestId, pair);
    return encodeHybridPublicKeys(hybridPublicKeysFromPair(pair));
  } finally {
    wipeHybridKeyPair(pair);
  }
}

const REFRIEND_FR =
  'Identités ou session PQ désynchronisées (coffre réinitialisé ?). Supprimez ce contact et renvoyez une demande d’ami avec le nouvel alias OX-.';

function pqDecryptErrorFr(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (
    /déjà traité|expirée|mismatch|invalide|sans session|désynchron/i.test(msg)
  ) {
    if (/déjà traité/i.test(msg)) {
      return msg;
    }
    return REFRIEND_FR;
  }
  if (msg.trim()) {
    return msg;
  }
  return 'Échec du déchiffrement PQ — renvoyez une demande d’ami avec le nouvel alias OX-.';
}

/**
 * Friend-accept makes the accepter the ratchet initiator. When the peer's first
 * PQ message arrives without local state, recover as responder using the pending
 * hybrid advertised on the contact request — never invent new keys / FP roles.
 */
async function establishResponderForInboundPq(
  conversationId: string,
  peerSessionInit: SessionInitWirePayload,
): Promise<RatchetState> {
  const localPair = await loadPendingHybridPair(conversationId);
  if (!localPair) {
    throw new Error(REFRIEND_FR);
  }
  try {
    const existing = await loadRatchetState(conversationId);
    if (existing) {
      wipeState(existing);
    }
    const state = createResponderSession(peerSessionInit, localPair);
    await persistRatchetState(state);
    await deletePendingHybridPair(conversationId);
    return state;
  } finally {
    wipeHybridKeyPair(localPair);
  }
}

export async function savePeerSessionInit(
  conversationId: string,
  init: SessionInitWirePayload,
): Promise<void> {
  await writeSecret(peerInitKey(conversationId), JSON.stringify(init));
}

export async function loadPeerSessionInit(
  conversationId: string,
): Promise<SessionInitWirePayload | null> {
  const raw = await readSecret(peerInitKey(conversationId));
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isUsableSessionInit(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function notePeerSessionInit(
  conversationId: string,
  init: SessionInitWirePayload | undefined | null,
): Promise<void> {
  if (!init || !isUsableSessionInit(init)) {
    return;
  }
  if (init.conversationId !== conversationId) {
    return;
  }
  await savePeerSessionInit(conversationId, init);
}

/**
 * Accepter path: create initiator ratchet using requester's advertised hybrid pubs.
 */
export async function establishPqRatchetAsInitiator(params: {
  conversationId: string;
  remoteX25519PublicHex: string;
  remoteMlKemPublicHex: string;
}): Promise<SessionInitWirePayload> {
  const existing = await loadRatchetState(params.conversationId);
  if (existing?.established || existing?.role === 'initiator') {
    const init = sessionInitFromState(existing);
    return init;
  }
  if (existing) {
    wipeState(existing);
  }

  const { state, initPayload } = createInitiatorSession({
    conversationId: params.conversationId,
    remoteX25519PublicHex: params.remoteX25519PublicHex,
    remoteMlKemPublicHex: params.remoteMlKemPublicHex,
  });
  await persistRatchetState(state);
  return initPayload;
}

/**
 * Requester path: create responder from acceptor's session_init + local pending pair.
 */
export async function establishPqRatchetAsResponder(
  init: SessionInitWirePayload,
  localPair: HybridKeyPair,
): Promise<void> {
  const existing = await loadRatchetState(init.conversationId);
  if (existing?.role === 'responder' && existing.remoteMlKemPublicHex) {
    return;
  }
  if (existing) {
    wipeState(existing);
  }
  const state = createResponderSession(init, localPair);
  await persistRatchetState(state);
}

/** Ensure local pending hybrid exists for a conversation (migration / late establish). */
async function ensureLocalPendingForConversation(
  conversationId: string,
): Promise<HybridKeyPair> {
  const existing = await loadPendingHybridPair(conversationId);
  if (existing) {
    return existing;
  }
  const pair = generateHybridKeyPair();
  await savePendingHybridPair(conversationId, pair);
  return pair;
}

/**
 * Build or load ratchet state when both sides have advertised hybrid pubs.
 * Returns null if peer init is still unknown (caller falls back to dmCrypto).
 */
export async function ensurePqRatchetSession(params: {
  conversationId: string;
  localFingerprint: string;
  peerFingerprint: string;
  peerSessionInit?: SessionInitWirePayload | null;
}): Promise<RatchetState | null> {
  const loaded = await loadRatchetState(params.conversationId);
  if (loaded) {
    if (params.peerSessionInit) {
      await notePeerSessionInit(params.conversationId, params.peerSessionInit);
    }
    return loaded;
  }

  if (params.peerSessionInit) {
    await notePeerSessionInit(params.conversationId, params.peerSessionInit);
  }
  const peerInit =
    params.peerSessionInit ??
    (await loadPeerSessionInit(params.conversationId));
  if (!peerInit) {
    return null;
  }

  const role = pqRatchetRole(params.localFingerprint, params.peerFingerprint);
  const localPair = await ensureLocalPendingForConversation(params.conversationId);
  try {
    if (role === 'initiator') {
      const { state } = createInitiatorSession({
        conversationId: params.conversationId,
        remoteX25519PublicHex: peerInit.x25519PublicKeyHex,
        remoteMlKemPublicHex: peerInit.mlKemPublicKeyHex,
        localPair,
      });
      await persistRatchetState(state);
      await deletePendingHybridPair(params.conversationId);
      return state;
    }
    const state = createResponderSession(peerInit, localPair);
    await persistRatchetState(state);
    await deletePendingHybridPair(params.conversationId);
    return state;
  } finally {
    wipeHybridKeyPair(localPair);
  }
}

export type PqDmSealResult = {
  mode: 'pq-ratchet' | 'dm-crypto-migrate';
  pqRatchet?: PqRatchetEnvelope;
  pqSessionInit: SessionInitWirePayload;
  /** UTF-8 plaintext still needs classic dmCrypto sealing when mode is migrate. */
};

/**
 * Prefer PQ ratchet for outbound DMs. If peer hybrid keys are unknown yet,
 * advertise our session_init and let the caller seal with classic dmCrypto once.
 */
export async function prepareOutboundDmCrypto(params: {
  conversationId: string;
  localFingerprint: string;
  peerFingerprint: string;
  text: string;
}): Promise<PqDmSealResult> {
  let state = await ensurePqRatchetSession({
    conversationId: params.conversationId,
    localFingerprint: params.localFingerprint,
    peerFingerprint: params.peerFingerprint,
  });

  if (!state) {
    const localPair = await ensureLocalPendingForConversation(
      params.conversationId,
    );
    try {
      const pqSessionInit = sessionInitFromPair(
        params.conversationId,
        localPair,
      );
      return { mode: 'dm-crypto-migrate', pqSessionInit };
    } finally {
      wipeHybridKeyPair(localPair);
    }
  }

  const pqRatchet = await encryptPqRatchetDm(state, params.text);
  const pqSessionInit = sessionInitFromState(state);
  return { mode: 'pq-ratchet', pqRatchet, pqSessionInit };
}

/**
 * Decrypt inbound DM: PQ ratchet first when envelope carries it; otherwise null
 * so the caller can use classic dmCrypto (backward compatible).
 */
export async function tryDecryptInboundPqDm(params: {
  conversationId: string;
  localFingerprint: string;
  peerFingerprint: string;
  pqRatchet: unknown;
  pqSessionInit?: SessionInitWirePayload | null;
}): Promise<string | null> {
  if (!isPqRatchetEnvelope(params.pqRatchet)) {
    if (params.pqSessionInit) {
      await notePeerSessionInit(params.conversationId, params.pqSessionInit);
      // Peer advertised support — establish for next outbound if possible.
      await ensurePqRatchetSession({
        conversationId: params.conversationId,
        localFingerprint: params.localFingerprint,
        peerFingerprint: params.peerFingerprint,
        peerSessionInit: params.pqSessionInit,
      });
    }
    return null;
  }

  await notePeerSessionInit(params.conversationId, params.pqSessionInit);

  let state = await loadRatchetState(params.conversationId);
  if (!state) {
    // First inbound PQ without local state: the sender encapsulated to our
    // advertised hybrid pubs. Recover as responder with those pending secrets.
    // Do NOT invent fresh keys or use fingerprint roles — friend-accept makes
    // the accepter the initiator regardless of fingerprint order.
    if (
      !params.pqSessionInit ||
      !isUsableSessionInit(params.pqSessionInit)
    ) {
      throw new Error(REFRIEND_FR);
    }
    state = await establishResponderForInboundPq(
      params.conversationId,
      params.pqSessionInit,
    );
  }

  try {
    return await decryptPqRatchetDm(state, params.pqRatchet);
  } catch (e) {
    const fr = pqDecryptErrorFr(e);
    if (/déjà traité/i.test(fr)) {
      throw e instanceof Error ? e : new Error(fr);
    }
    // Stale ratchet after vault reset / wrong peer keys — wipe so UI can re-friend.
    try {
      wipeState(state);
    } catch {
      /* best-effort */
    }
    throw new Error(fr);
  }
}

/** French guidance when DM crypto / identity diverges after a vault reset. */
export function identityResyncMessageFr(): string {
  return REFRIEND_FR;
}

export function envelopeHasPqRatchet(
  envelope: { pqRatchet?: unknown },
): boolean {
  return isPqRatchetEnvelope(envelope.pqRatchet);
}

/** Placeholder ciphertext fields so legacy parsers still accept PQ envelopes. */
export const PQ_RATCHET_PLACEHOLDER_CIPHER = '00';
export const PQ_RATCHET_PLACEHOLDER_NONCE = '00';

export function hybridPubsFromSenderKeys(keys: {
  pqX25519PublicKeyHex?: string;
  mlKemPublicKeyHex?: string;
}): { x25519PublicKeyHex: string; mlKemPublicKeyHex: string } | null {
  const ml = keys.mlKemPublicKeyHex;
  const x = keys.pqX25519PublicKeyHex;
  if (!ml || !x) {
    return null;
  }
  return { x25519PublicKeyHex: x, mlKemPublicKeyHex: ml };
}

export { isPqRatchetEnvelope, wipeState, loadRatchetState };
