/**
 * PQ hybrid double-ratchet engine: encrypt/decrypt, DH ratchet steps, skipped keys.
 */
import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../bytes';

import { ratchetChainKey } from './KDF';
import {
  decodeEphemeralHeader,
  decodeHybridPublicKeys,
  decryptWithMessageKey,
  deriveRatchetKeysFromCombined,
  encodeEphemeralHeader,
  encodeHybridPublicKeys,
  encryptWithMessageKey,
  generateHybridKeyPair,
  hybridPublicKeysFromPair,
  performHybridRatchetReceive,
  performHybridRatchetSend,
  type CipherSuite,
  type HybridKeyPair,
  wipeHybridKeyPair,
} from './PQCryptoPrimitives';
import {
  isRatchetMessagePayload,
  isSessionInitPayload,
  parseWirePayload,
  PQ_RATCHET_WIRE_VERSION,
  serializeWirePayload,
  type RatchetMessageWirePayload,
  type SessionInitWirePayload,
} from './PayloadSchema';
import {
  getRootKeyBytes,
  MAX_SKIPPED_MESSAGE_KEYS,
  pruneSkippedKeys,
  type RatchetState,
  saveRatchetState,
  setChainKeyHex,
  setRootKeyBytes,
  wipeState,
} from './RatchetState';

export type CreateInitiatorResult = {
  state: RatchetState;
  initPayload: SessionInitWirePayload;
};

const ZERO_ROOT = new Uint8Array(32);

function localKeysFromState(state: RatchetState): HybridKeyPair {
  return {
    x25519SecretKey: hexToBytes(state.localX25519SecretHex),
    x25519PublicKey: hexToBytes(state.localX25519PublicHex),
    mlKemSecretKey: hexToBytes(state.localMlKemSecretHex),
    mlKemPublicKey: hexToBytes(state.localMlKemPublicHex),
  };
}

function remoteKeysFromState(state: RatchetState) {
  return decodeHybridPublicKeys(
    state.remoteX25519PublicHex,
    state.remoteMlKemPublicHex,
  );
}

function headerPublicHex(header: { x25519EphPubHex: string; mlKemCtHex: string }): string {
  return `${header.x25519EphPubHex}:${header.mlKemCtHex}`;
}

function wipeLocalKeys(keys: HybridKeyPair): void {
  wipeHybridKeyPair(keys);
}

/** Create initiator session (local keys generated; remote long-term keys supplied). */
export function createInitiatorSession(params: {
  conversationId: string;
  remoteX25519PublicHex: string;
  remoteMlKemPublicHex: string;
  cipher?: CipherSuite;
  localPair?: HybridKeyPair;
}): CreateInitiatorResult {
  const pair = params.localPair ?? generateHybridKeyPair();
  const pub = encodeHybridPublicKeys(hybridPublicKeysFromPair(pair));
  const cipher = params.cipher ?? 'aes-gcm';

  const state: RatchetState = {
    v: 1,
    conversationId: params.conversationId,
    role: 'initiator',
    cipher,
    rootKeyHex: bytesToHex(ZERO_ROOT),
    sendChainKeyHex: null,
    recvChainKeyHex: null,
    sendMessageNumber: 0,
    recvMessageNumber: 0,
    previousSendingChainLength: 0,
    localX25519SecretHex: bytesToHex(pair.x25519SecretKey),
    localX25519PublicHex: pub.x25519PublicKeyHex,
    localMlKemSecretHex: bytesToHex(pair.mlKemSecretKey),
    localMlKemPublicHex: pub.mlKemPublicKeyHex,
    remoteX25519PublicHex: params.remoteX25519PublicHex,
    remoteMlKemPublicHex: params.remoteMlKemPublicHex,
    receivingRatchetPublicHex: null,
    sendingHeaderWire: null,
    skippedKeys: [],
    established: false,
  };

  const initPayload: SessionInitWirePayload = {
    v: PQ_RATCHET_WIRE_VERSION,
    kind: 'session_init',
    conversationId: params.conversationId,
    x25519PublicKeyHex: pub.x25519PublicKeyHex,
    mlKemPublicKeyHex: pub.mlKemPublicKeyHex,
    cipher,
  };

  return { state, initPayload };
}

/** Create responder session from peer session_init payload. */
export function createResponderSession(
  initPayload: SessionInitWirePayload,
  localPair?: HybridKeyPair,
): RatchetState {
  if (!isSessionInitPayload(initPayload)) {
    throw new Error('Session init invalide.');
  }
  const pair = localPair ?? generateHybridKeyPair();
  const pub = encodeHybridPublicKeys(hybridPublicKeysFromPair(pair));

  return {
    v: 1,
    conversationId: initPayload.conversationId,
    role: 'responder',
    cipher: initPayload.cipher,
    rootKeyHex: bytesToHex(ZERO_ROOT),
    sendChainKeyHex: null,
    recvChainKeyHex: null,
    sendMessageNumber: 0,
    recvMessageNumber: 0,
    previousSendingChainLength: 0,
    localX25519SecretHex: bytesToHex(pair.x25519SecretKey),
    localX25519PublicHex: pub.x25519PublicKeyHex,
    localMlKemSecretHex: bytesToHex(pair.mlKemSecretKey),
    localMlKemPublicHex: pub.mlKemPublicKeyHex,
    remoteX25519PublicHex: initPayload.x25519PublicKeyHex,
    remoteMlKemPublicHex: initPayload.mlKemPublicKeyHex,
    receivingRatchetPublicHex: null,
    sendingHeaderWire: null,
    skippedKeys: [],
    established: false,
  };
}

function applySendingRatchet(state: RatchetState): {
  x25519EphPubHex: string;
  mlKemCtHex: string;
} {
  const rootKey = getRootKeyBytes(state);
  const remote = remoteKeysFromState(state);
  try {
    const { combinedSecret, header } = performHybridRatchetSend(remote, rootKey);
    try {
      const { rootKey: newRoot, chainKey } = deriveRatchetKeysFromCombined(
        combinedSecret,
        rootKey,
      );
      if (state.sendChainKeyHex) {
        state.previousSendingChainLength = state.sendMessageNumber;
        state.sendMessageNumber = 0;
      }
      setRootKeyBytes(state, newRoot);
      setChainKeyHex(state, 'send', bytesToHex(chainKey));
      wipeBytes(newRoot);
      wipeBytes(chainKey);
      state.established = true;
      const encoded = encodeEphemeralHeader(header);
      state.sendingHeaderWire = encoded;
      return encoded;
    } finally {
      wipeBytes(combinedSecret);
    }
  } finally {
    wipeBytes(rootKey);
  }
}

function maybeRatchetReceiveChain(
  state: RatchetState,
  header: { x25519EphPubHex: string; mlKemCtHex: string },
): void {
  const pubHex = headerPublicHex(header);
  if (state.receivingRatchetPublicHex === pubHex) {
    return;
  }

  const rootKey = getRootKeyBytes(state);
  const local = localKeysFromState(state);
  const eph = decodeEphemeralHeader(header.x25519EphPubHex, header.mlKemCtHex);

  try {
    const combined = performHybridRatchetReceive(local, eph, rootKey);
    try {
      const { rootKey: newRoot, chainKey } = deriveRatchetKeysFromCombined(
        combined,
        rootKey,
      );
      setRootKeyBytes(state, newRoot);
      setChainKeyHex(state, 'recv', bytesToHex(chainKey));
      state.recvMessageNumber = 0;
      state.receivingRatchetPublicHex = pubHex;
      state.established = true;
      // Peer sent a new ratchet — reset send chain so next outbound performs DH ratchet.
      setChainKeyHex(state, 'send', null);
      state.sendingHeaderWire = null;
      state.sendMessageNumber = 0;
      wipeBytes(newRoot);
      wipeBytes(chainKey);
    } finally {
      wipeBytes(combined);
    }
  } finally {
    wipeBytes(rootKey);
    wipeLocalKeys(local);
  }
}

function storeSkippedKey(
  state: RatchetState,
  ratchetPublicHex: string,
  messageNumber: number,
  messageKey: Uint8Array,
): void {
  pruneSkippedKeys(state);
  if (state.skippedKeys.length >= MAX_SKIPPED_MESSAGE_KEYS) {
    throw new Error('Trop de clés ignorées — synchronisation requise.');
  }
  state.skippedKeys.push({
    ratchetPublicHex,
    messageNumber,
    messageKeyHex: bytesToHex(messageKey),
    createdAt: Date.now(),
  });
}

function takeSkippedKey(
  state: RatchetState,
  ratchetPublicHex: string,
  messageNumber: number,
): Uint8Array | null {
  const idx = state.skippedKeys.findIndex(
    (k) => k.ratchetPublicHex === ratchetPublicHex && k.messageNumber === messageNumber,
  );
  if (idx < 0) {
    return null;
  }
  const entry = state.skippedKeys[idx];
  if (!entry) {
    return null;
  }
  state.skippedKeys.splice(idx, 1);
  return hexToBytes(entry.messageKeyHex);
}

function deriveMessageKeyForReceive(
  state: RatchetState,
  ratchetPublicHex: string,
  targetNumber: number,
): Uint8Array {
  const cached = takeSkippedKey(state, ratchetPublicHex, targetNumber);
  if (cached) {
    return cached;
  }

  if (!state.recvChainKeyHex) {
    throw new Error('Chaîne de réception absente.');
  }

  let chainKey = hexToBytes(state.recvChainKeyHex);
  let messageNumber = state.recvMessageNumber;

  try {
    while (messageNumber <= targetNumber) {
      const { messageKey, nextChainKey } = ratchetChainKey(chainKey);
      if (messageNumber < targetNumber) {
        storeSkippedKey(state, ratchetPublicHex, messageNumber, messageKey);
        wipeBytes(messageKey);
        wipeBytes(chainKey);
        chainKey = nextChainKey;
        messageNumber += 1;
        continue;
      }
      setChainKeyHex(state, 'recv', bytesToHex(nextChainKey));
      state.recvMessageNumber = targetNumber + 1;
      wipeBytes(nextChainKey);
      return messageKey;
    }
    throw new Error('Numéro de message invalide.');
  } finally {
    wipeBytes(chainKey);
  }
}

/** Encrypt plaintext; returns wire payload (not JSON string). */
export function encryptMessage(
  state: RatchetState,
  plaintext: Uint8Array,
): RatchetMessageWirePayload {
  if (!state.sendChainKeyHex || !state.sendingHeaderWire) {
    applySendingRatchet(state);
  }

  const encodedHeader = state.sendingHeaderWire;
  if (!encodedHeader) {
    throw new Error('En-tête d’envoi absent.');
  }

  if (!state.sendChainKeyHex) {
    throw new Error('Chaîne d’envoi absente après ratchet.');
  }

  let chainKey = hexToBytes(state.sendChainKeyHex);
  try {
    const { messageKey, nextChainKey } = ratchetChainKey(chainKey);
    const { ciphertext, nonce } = encryptWithMessageKey(
      messageKey,
      plaintext,
      state.cipher,
    );
    wipeBytes(messageKey);

    const n = state.sendMessageNumber;
    const pn = state.previousSendingChainLength;
    state.sendMessageNumber += 1;
    setChainKeyHex(state, 'send', bytesToHex(nextChainKey));
    wipeBytes(nextChainKey);

    try {
      return {
        v: PQ_RATCHET_WIRE_VERSION,
        kind: 'message',
        conversationId: state.conversationId,
        n,
        pn,
        header: encodedHeader,
        body: {
          cipher: state.cipher,
          nonceHex: bytesToHex(nonce),
          ciphertextHex: bytesToHex(ciphertext),
        },
      };
    } finally {
      wipeBytes(ciphertext);
      wipeBytes(nonce);
    }
  } finally {
    wipeBytes(chainKey);
  }
}

/** Decrypt wire payload; mutates state. */
export function decryptMessage(
  state: RatchetState,
  payload: RatchetMessageWirePayload | string,
): Uint8Array {
  const wire =
    typeof payload === 'string'
      ? (parseWirePayload(payload) as RatchetMessageWirePayload)
      : payload;

  if (!isRatchetMessagePayload(wire)) {
    throw new Error('Charge utile message invalide.');
  }
  if (wire.conversationId !== state.conversationId) {
    throw new Error('Conversation ID mismatch.');
  }

  maybeRatchetReceiveChain(state, wire.header);
  const ratchetHex = headerPublicHex(wire.header);

  if (wire.n < state.recvMessageNumber) {
    const skipped = takeSkippedKey(state, ratchetHex, wire.n);
    if (!skipped) {
      throw new Error('Message déjà traité ou clé expirée.');
    }
    try {
      return decryptWithMessageKey(
        skipped,
        hexToBytes(wire.body.ciphertextHex),
        hexToBytes(wire.body.nonceHex),
        wire.body.cipher,
      );
    } finally {
      wipeBytes(skipped);
    }
  }

  const messageKey = deriveMessageKeyForReceive(state, ratchetHex, wire.n);
  try {
    return decryptWithMessageKey(
      messageKey,
      hexToBytes(wire.body.ciphertextHex),
      hexToBytes(wire.body.nonceHex),
      wire.body.cipher,
    );
  } finally {
    wipeBytes(messageKey);
  }
}

/** Update initiator with responder long-term keys (responder init ack). */
export function completeSessionHandshake(
  initiator: RatchetState,
  responderInit: SessionInitWirePayload,
): void {
  initiator.remoteX25519PublicHex = responderInit.x25519PublicKeyHex;
  initiator.remoteMlKemPublicHex = responderInit.mlKemPublicKeyHex;
}

export async function persistRatchetState(state: RatchetState): Promise<void> {
  pruneSkippedKeys(state);
  await saveRatchetState(state);
}

export { wipeState, serializeWirePayload, parseWirePayload };
export type { RatchetState, SessionInitWirePayload, RatchetMessageWirePayload };

/** Live DM wire envelope (see messaging.ts / pqDmSession.ts). */
export type PqRatchetEnvelope = {
  protocol: 'pq-double-ratchet-v1';
  wireJson: string;
};

export function wrapPqRatchetPayload(wire: RatchetMessageWirePayload): PqRatchetEnvelope {
  return {
    protocol: 'pq-double-ratchet-v1',
    wireJson: serializeWirePayload(wire),
  };
}

export function isPqRatchetEnvelope(value: unknown): value is PqRatchetEnvelope {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const env = value as Partial<PqRatchetEnvelope>;
  return env.protocol === 'pq-double-ratchet-v1' && typeof env.wireJson === 'string';
}

export async function encryptPqRatchetDm(
  state: RatchetState,
  text: string,
): Promise<PqRatchetEnvelope> {
  const plaintext = utf8(text);
  try {
    const wire = encryptMessage(state, plaintext);
    await persistRatchetState(state);
    return wrapPqRatchetPayload(wire);
  } finally {
    wipeBytes(plaintext);
  }
}

export async function decryptPqRatchetDm(
  state: RatchetState,
  envelope: PqRatchetEnvelope,
): Promise<string> {
  const pt = decryptMessage(state, envelope.wireJson);
  await persistRatchetState(state);
  try {
    return new TextDecoder().decode(pt);
  } finally {
    wipeBytes(pt);
  }
}
