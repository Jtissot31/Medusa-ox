/**
 * PQ double-ratchet state: interfaces, serialization, SecureStore integration.
 */
import { bytesToHex, hexToBytes, wipeBytes } from '../bytes';

import type { CipherSuite } from './PQCryptoPrimitives';

export const MAX_SKIPPED_MESSAGE_KEYS = 1000;
export const SKIPPED_KEY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type SkippedMessageKey = {
  ratchetPublicHex: string;
  messageNumber: number;
  messageKeyHex: string;
  createdAt: number;
};

export type SerializedRatchetState = {
  v: 1;
  conversationId: string;
  role: 'initiator' | 'responder';
  cipher: CipherSuite;
  rootKeyHex: string;
  sendChainKeyHex: string | null;
  recvChainKeyHex: string | null;
  sendMessageNumber: number;
  recvMessageNumber: number;
  previousSendingChainLength: number;
  localX25519SecretHex: string;
  localX25519PublicHex: string;
  localMlKemSecretHex: string;
  localMlKemPublicHex: string;
  remoteX25519PublicHex: string;
  remoteMlKemPublicHex: string;
  receivingRatchetPublicHex: string | null;
  /** Header wire form for the active sending ratchet (reused until send chain reset). */
  sendingHeaderWire: { x25519EphPubHex: string; mlKemCtHex: string } | null;
  skippedKeys: SkippedMessageKey[];
  established: boolean;
};

export type RatchetState = SerializedRatchetState;

const STORE_PREFIX = 'ox.pq.ratchet.v1';
const INDEX_KEY = 'ox.pq.ratchet.index.v1';

export function ratchetStoreKey(conversationId: string): string {
  return `${STORE_PREFIX}.${conversationId}`;
}

async function readSecretValue(key: string): Promise<string | null> {
  try {
    const { getSecretQuiet } = await import('../../storage/secureStore');
    const raw = await getSecretQuiet(key);
    if (raw) {
      return raw;
    }
  } catch {
    // SecureStore unavailable (web / Node).
  }
  const { getFallbackSecret } = await import('../../storage/fallbackSecrets');
  return getFallbackSecret(key);
}

async function writeSecretValue(key: string, value: string): Promise<void> {
  try {
    const { setSecret } = await import('../../storage/secureStore');
    await setSecret(key, value);
    return;
  } catch {
    // SecureStore unavailable (web / Node).
  }
  const { setFallbackSecret } = await import('../../storage/fallbackSecrets');
  setFallbackSecret(key, value);
}

async function deleteSecretValue(key: string): Promise<void> {
  try {
    const { deleteSecretQuiet } = await import('../../storage/secureStore');
    await deleteSecretQuiet(key);
  } catch {
    // SecureStore unavailable (web / Node).
  }
  const { deleteFallbackSecret } = await import('../../storage/fallbackSecrets');
  deleteFallbackSecret(key);
}

async function readRatchetIndex(): Promise<string[]> {
  const raw = await readSecretValue(INDEX_KEY);
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

async function writeRatchetIndex(ids: string[]): Promise<void> {
  if (ids.length === 0) {
    await deleteSecretValue(INDEX_KEY);
    return;
  }
  await writeSecretValue(INDEX_KEY, JSON.stringify(ids));
}

async function indexRatchetConversation(conversationId: string): Promise<void> {
  const ids = await readRatchetIndex();
  if (ids.includes(conversationId)) {
    return;
  }
  ids.push(conversationId);
  await writeRatchetIndex(ids);
}

async function unindexRatchetConversation(conversationId: string): Promise<void> {
  const ids = await readRatchetIndex();
  const next = ids.filter((id) => id !== conversationId);
  if (next.length === ids.length) {
    return;
  }
  await writeRatchetIndex(next);
}

/** All conversation IDs with persisted PQ ratchet state (for emergency wipe). */
export async function listRatchetConversationIds(): Promise<string[]> {
  return readRatchetIndex();
}

export function serializeRatchetState(state: RatchetState): string {
  return JSON.stringify(state);
}

export function deserializeRatchetState(json: string): RatchetState {
  const parsed = JSON.parse(json) as Partial<SerializedRatchetState>;
  if (
    parsed.v !== 1 ||
    typeof parsed.conversationId !== 'string' ||
    (parsed.role !== 'initiator' && parsed.role !== 'responder') ||
    (parsed.cipher !== 'aes-gcm' && parsed.cipher !== 'xchacha20') ||
    typeof parsed.rootKeyHex !== 'string' ||
    typeof parsed.localX25519SecretHex !== 'string' ||
    typeof parsed.remoteX25519PublicHex !== 'string'
  ) {
    throw new Error('État PQ ratchet invalide.');
  }
  return {
    v: 1,
    conversationId: parsed.conversationId,
    role: parsed.role,
    cipher: parsed.cipher,
    rootKeyHex: parsed.rootKeyHex,
    sendChainKeyHex: parsed.sendChainKeyHex ?? null,
    recvChainKeyHex: parsed.recvChainKeyHex ?? null,
    sendMessageNumber: parsed.sendMessageNumber ?? 0,
    recvMessageNumber: parsed.recvMessageNumber ?? 0,
    previousSendingChainLength: parsed.previousSendingChainLength ?? 0,
    localX25519SecretHex: parsed.localX25519SecretHex,
    localX25519PublicHex: parsed.localX25519PublicHex ?? '',
    localMlKemSecretHex: parsed.localMlKemSecretHex ?? '',
    localMlKemPublicHex: parsed.localMlKemPublicHex ?? '',
    remoteX25519PublicHex: parsed.remoteX25519PublicHex,
    remoteMlKemPublicHex: parsed.remoteMlKemPublicHex ?? '',
    receivingRatchetPublicHex: parsed.receivingRatchetPublicHex ?? null,
    sendingHeaderWire: parsed.sendingHeaderWire ?? null,
    skippedKeys: Array.isArray(parsed.skippedKeys) ? parsed.skippedKeys : [],
    established: Boolean(parsed.established),
  };
}

export async function saveRatchetState(state: RatchetState): Promise<void> {
  await writeSecretValue(
    ratchetStoreKey(state.conversationId),
    serializeRatchetState(state),
  );
  await indexRatchetConversation(state.conversationId);
}

export async function loadRatchetState(
  conversationId: string,
): Promise<RatchetState | null> {
  const raw = await readSecretValue(ratchetStoreKey(conversationId));
  if (!raw) {
    return null;
  }
  try {
    return deserializeRatchetState(raw);
  } catch {
    return null;
  }
}

export async function deleteRatchetState(conversationId: string): Promise<void> {
  await deleteSecretValue(ratchetStoreKey(conversationId));
  await unindexRatchetConversation(conversationId);
}

/** Expire skipped keys beyond max count or max age. */
export function pruneSkippedKeys(state: RatchetState, now = Date.now()): void {
  state.skippedKeys = state.skippedKeys.filter(
    (entry) => now - entry.createdAt <= SKIPPED_KEY_MAX_AGE_MS,
  );
  if (state.skippedKeys.length > MAX_SKIPPED_MESSAGE_KEYS) {
    state.skippedKeys.sort((a, b) => a.createdAt - b.createdAt);
    state.skippedKeys = state.skippedKeys.slice(-MAX_SKIPPED_MESSAGE_KEYS);
  }
}

/** Zeroize secret fields in a state object and remove persisted copy (best-effort). */
export function wipeState(state: RatchetState): void {
  const rootKey = hexToBytes(state.rootKeyHex);
  const localX = hexToBytes(state.localX25519SecretHex);
  const localMl = hexToBytes(state.localMlKemSecretHex);
  wipeBytes(rootKey);
  wipeBytes(localX);
  wipeBytes(localMl);

  if (state.sendChainKeyHex) {
    wipeBytes(hexToBytes(state.sendChainKeyHex));
  }
  if (state.recvChainKeyHex) {
    wipeBytes(hexToBytes(state.recvChainKeyHex));
  }
  for (const skipped of state.skippedKeys) {
    wipeBytes(hexToBytes(skipped.messageKeyHex));
  }

  state.rootKeyHex = bytesToHex(new Uint8Array(32));
  state.localX25519SecretHex = bytesToHex(new Uint8Array(32));
  state.localMlKemSecretHex = bytesToHex(new Uint8Array(64));
  state.sendChainKeyHex = null;
  state.recvChainKeyHex = null;
  state.skippedKeys = [];
  state.established = false;
  state.sendingHeaderWire = null;

  void deleteRatchetState(state.conversationId);
}

export function getRootKeyBytes(state: RatchetState): Uint8Array {
  return hexToBytes(state.rootKeyHex);
}

export function setRootKeyBytes(state: RatchetState, rootKey: Uint8Array): void {
  state.rootKeyHex = bytesToHex(rootKey);
}

export function getChainKeyHex(state: RatchetState, direction: 'send' | 'recv'): string | null {
  return direction === 'send' ? state.sendChainKeyHex : state.recvChainKeyHex;
}

export function setChainKeyHex(
  state: RatchetState,
  direction: 'send' | 'recv',
  chainKeyHex: string | null,
): void {
  if (direction === 'send') {
    state.sendChainKeyHex = chainKeyHex;
  } else {
    state.recvChainKeyHex = chainKeyHex;
  }
}
