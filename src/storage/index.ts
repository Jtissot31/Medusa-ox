export {
  STORE_KEYS,
  SecureStoreError,
  assertNativeSecureStorage,
  biometricGatedOptions,
  deleteSecret,
  deleteSecretQuiet,
  deviceBoundOptions,
  getSecret,
  getSecretQuiet,
  isSecureStoreSupported,
  setSecret,
  tryGetSecret,
} from './secureStore';
export type { TryGetSecretResult } from './secureStore';
export {
  BACKGROUND_LOCK_MS,
  authenticateUnlock,
  describeBiometrics,
  ensureSessionUnlocked,
  getBiometricCapability,
  getSessionUnlockedAt,
  isSessionUnlocked,
  lockVaultSession,
  markSessionUnlocked,
  subscribeVaultSession,
} from './biometricLock';
export type { BiometricCapability } from './biometricLock';
export { assertWrapKeyHex, getOrCreateDbWrapKey, wipeDbWrapKey } from './dbKey';
export { closeEncryptedDb, openEncryptedDb } from './sqlcipher';
export type { EncryptedDb } from './sqlcipher';
export { CONVERSATION_SCHEMA_VERSION, migrateConversationSchema } from './conversationSchema';
export { MESSAGE_SCHEMA_VERSION, migrateMessageSchema } from './messageSchema';
