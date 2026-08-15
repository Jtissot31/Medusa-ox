/**
 * PQ hybrid double-ratchet — public API.
 *
 * Live 1-1 DMs use this path via `src/network/messaging.ts` (with dmCrypto
 * fallback only while a peer has not yet advertised hybrid session_init).
 */
export {
  CHAIN_KDF_INFO,
  combineHybridSecrets,
  deriveInitialRootKey,
  deriveRootAndChainKeys,
  hkdfDerive,
  hkdfExpand,
  hkdfExtract,
  HYBRID_KDF_INFO,
  MESSAGE_KDF_INFO,
  NEXT_CHAIN_KDF_INFO,
  ratchetChainKey,
  ROOT_KDF_INFO,
} from './KDF';

export {
  decodeEphemeralHeader,
  decodeHybridPublicKeys,
  decryptWithMessageKey,
  deriveInitialSessionRoot,
  deriveRatchetKeysFromCombined,
  encodeEphemeralHeader,
  encodeHybridPublicKeys,
  encryptWithMessageKey,
  generateHybridKeyPair,
  hybridPublicKeysFromPair,
  HYBRID_PUBLIC_KEY_LENGTHS,
  HYBRID_SECRET_KEY_LENGTHS,
  performHybridRatchetReceive,
  performHybridRatchetSend,
  wipeHybridKeyPair,
} from './PQCryptoPrimitives';
export type {
  CipherSuite,
  EphemeralHybridHeader,
  HybridKeyPair,
  HybridPublicKeys,
  HybridRatchetOutput,
} from './PQCryptoPrimitives';

export {
  deleteRatchetState,
  deserializeRatchetState,
  getChainKeyHex,
  getRootKeyBytes,
  listRatchetConversationIds,
  loadRatchetState,
  MAX_SKIPPED_MESSAGE_KEYS,
  pruneSkippedKeys,
  ratchetStoreKey,
  saveRatchetState,
  serializeRatchetState,
  setChainKeyHex,
  setRootKeyBytes,
  SKIPPED_KEY_MAX_AGE_MS,
  wipeState,
} from './RatchetState';
export type { RatchetState, SerializedRatchetState, SkippedMessageKey } from './RatchetState';

export {
  isRatchetMessagePayload,
  isSessionInitPayload,
  parseWirePayload,
  PQ_RATCHET_WIRE_VERSION,
  serializeWirePayload,
} from './PayloadSchema';
export type {
  EncryptedBodyWire,
  PqRatchetWirePayload,
  RatchetHeaderWire,
  RatchetMessageWirePayload,
  SessionInitWirePayload,
} from './PayloadSchema';

export {
  completeSessionHandshake,
  createInitiatorSession,
  createResponderSession,
  decryptMessage,
  decryptPqRatchetDm,
  encryptMessage,
  encryptPqRatchetDm,
  isPqRatchetEnvelope,
  persistRatchetState,
  wrapPqRatchetPayload,
} from './DoubleRatchetEngine';
export type { CreateInitiatorResult, PqRatchetEnvelope } from './DoubleRatchetEngine';
