export {
  buildRtcConfiguration,
  buildRtcConfigurationAsync,
  configuredIceHosts,
  getIceTransportPolicy,
  getTurnIceServers,
  isRelayOnlyIce,
  turnConnectivityHintFr,
} from './turnConfig';
export type { IceTransportPolicy, TurnServerConfig } from './turnConfig';

export {
  ANONYMIZATION_MODES,
  createVoiceAnonymizer,
  modeLabelFr,
  securityBannerFr,
} from './voiceAnonymizer';
export type {
  AnonymizationMode,
  AnonymizerPipeline,
  AnonymizerStatus,
} from './voiceAnonymizer';

export {
  isPushSignalingAvailable,
  stubPushIncomingCall,
} from './callSignaling';

export {
  createOutgoingCallContext,
  sendCallSignal,
  subscribeCallSignals,
  ingestCallSignalFrame,
} from './callSignaling';
export type {
  CallSignalPayload,
  CallSignalType,
  DecryptedCallSignal,
  OutgoingCallContext,
} from './callSignaling';

export {
  WebRtcCallSession,
  getWebRtcCallSession,
} from './webrtcService';
export type {
  CallRole,
  CallSessionSnapshot,
  CallState,
} from './webrtcService';

export { ingestRelayDeliveries, ingestLiveCallSignal } from './relayIngest';

export {
  ALIAS_BLIND_PEPPER,
  acceptPendingContactRequest,
  computeBlindIndex,
  currentBlindIndexes,
  deleteAlias,
  ensureAliasRegistered,
  formatAliasDisplay,
  generateAlias,
  getAliasProfile,
  getMyAlias,
  ignorePendingContactRequest,
  listPendingIncomingRequests,
  listPendingOutgoingRequests,
  normalizeAlias,
  publishAlias,
  recordIncomingContactRequest,
  recordIncomingFriendDmRequest,
  refreshAliasMailboxSubscription,
  regenerateAlias,
  regenerateAliasWithIdentity,
  removeAlias,
  registerAlias,
  sendContactRequestByAlias,
  setAliasGhostMode,
  setCustomAlias,
  subscribeAlias,
  subscribeContactRequests,
  toggleAliasStatus,
  warmContactService,
} from './contactService';
export type {
  AliasProfile,
  EnvelopeSenderPublicKeys,
  PendingContactRequest,
} from './contactService';

export {
  buildAliasQrValue,
  deleteAlias as deleteAliasOnRelay,
  getAliasServerSalt,
  invalidateAliasServerSaltCache,
  isAliasServerSaltConfirmed,
  registerAlias as registerAliasOnRelay,
  regenerateAlias as regenerateAliasOnRelay,
  toggleAliasStatus as toggleAliasStatusOnRelay,
} from './api/AliasService';
export type { AliasRegistrationResult } from './api/AliasService';

export {
  acceptContactHandshake,
  buildContactRequestInner,
  establishAcceptedDmSession,
  ingestHandshakeBlob,
  openSealedContactRequest,
  parseHandshakeEnvelope,
  sealContactRequest,
  sendSealedContactRequest,
} from './handshakeSignaling';
export type {
  ContactRequestInner,
  HandshakeAcceptEnvelope,
  HandshakeEnvelope,
  SealedContactRequestEnvelope,
} from './handshakeSignaling';

export {
  acceptPendingIncomingCall,
  clearPendingIncomingCall,
  declinePendingIncomingCall,
  getPendingIncomingCall,
  registerIncomingCallNavigation,
  startIncomingCallListener,
  stopIncomingCallListener,
  subscribePendingIncomingCall,
} from './incomingCallStore';
export type {
  OpenIncomingCallParams,
  PendingIncomingCall,
} from './incomingCallStore';

export { isWebRtcNativeAvailable, isExpoGo } from './webrtcPlatform';

export {
  clearDecoyPin,
  clearDuressPin,
  confirmUnlockSuccess,
  executeDuressPurge,
  failUnlockAttempt,
  getPinConfigStatus,
  getSecurityVaultOptions,
  isVaultPinConfigured,
  reconcileVaultGate,
  resetLocalVaultGate,
  setDecoyPin,
  setDuressPin,
  setPrimaryPin,
  unlockWithPin,
  updateSecurityVaultOptions,
  VAULT_PIN_MAX_LEN,
  VAULT_PIN_MIN_LEN,
  VAULT_PIN_ARGON2,
  VAULT_PIN_PBKDF2_ITERATIONS,
  VAULT_PIN_PBKDF2_ITERATIONS_LEGACY,
} from './security/securityVault';
export type {
  PinConfigStatus,
  SecurityVaultOptions,
  UnlockWithPinOptions,
  VaultUnlockMode,
  VaultUnlockSuccess,
} from './security/securityVault';

export {
  checkPinLockout,
  clearPinAttempts,
  getPinLockStatus,
  recordPinFailure,
  wipePinAttemptState,
} from './security/pinAttemptGuard';
export {
  AUTH_INVALID_FR,
  backoffMsForFailCount,
  lockoutUntilForFailCount,
  PIN_FAIL_SOFT_AT,
  PIN_FAIL_WIPE_AT,
} from './security/pinAttemptPolicy';
export { ARGON2_VAULT_PIN } from './security/vaultPinKdfParams';

export {
  canonicalizeWordIds,
  computeWordGuardHash,
  enrollWordGuard,
  getWordGuardBankItems,
  isWordGuardConfigured,
  loadWordGuardBank,
  sameWordSet,
  shuffleWordGuardItems,
  verifyWordGuard,
  verifyWordGuardHash,
  wipeWordGuard,
  WORD_GUARD_BANK,
  WORD_GUARD_BANK_SIZE,
  WORD_GUARD_PICK_COUNT,
} from './security/wordGuard';
export type { WordGuardBankItem } from './security/wordGuard';
export {
  closeActiveVaultDatabase,
  DECOY_DATABASE_FILE,
  destroyAllVaultDatabases,
  getActiveVaultDb,
  getVaultProfile,
  LEGACY_MAIN_DATABASE_FILE,
  MAIN_DATABASE_FILE,
  openVaultDatabase,
  resetVaultProfile,
  seedDecoyContentIfNeeded,
} from './database/dbManager';
export type { VaultProfile } from './database/dbManager';

export * from './media';
export * from './security';
export * from './decoy';
