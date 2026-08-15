export type {
  AddMediaInput,
  AddMediaResult,
  DecryptedMedia,
  MediaKind,
  MediaVaultItem,
  MediaVaultStats,
  MetadataFlag,
  VaultFolder,
} from './mediaTypes';
export {
  clearMediaVaultPreviewCache,
  getCachedPreviewUri,
  getMediaVault,
  initMemoryMediaVault,
  initSqlMediaVault,
  cachePreviewUri,
} from './mediaVault';
export type { MediaVaultRepository } from './mediaVault';
export { importMediaToVault } from './mediaImport';
export type { VaultImportProgress, VaultImportResult } from './mediaImport';
export { VaultImportDispatcher } from './import/VaultImportDispatcher';
export type {
  VaultImportDispatchInput,
  VaultImportDispatchResult,
} from './import/VaultImportDispatcher';
export {
  detectVaultImportKind,
  type VaultImportRoute,
  type VaultDetectedFormat,
} from './import/detectMediaKind';
export { secureWipePath, secureWipePaths } from './sanitize/secureWipe';
export {
  encodeVaultMediaMessage,
  messageBodyForDisplay,
  parseVaultMediaMessage,
  sendVaultItemsToConversation,
  vaultMediaDisplayLabel,
  VAULT_MEDIA_MAX_BYTES,
  VAULT_MEDIA_PREFIX,
} from './mediaMessage';
export type { VaultMediaPayload } from './mediaMessage';
