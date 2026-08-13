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
  formatAliasDisplay,
  generateAlias,
  getAliasProfile,
  getMyAlias,
  ignorePendingContactRequest,
  listPendingIncomingRequests,
  listPendingOutgoingRequests,
  normalizeAlias,
  recordIncomingContactRequest,
  recordIncomingFriendDmRequest,
  refreshAliasMailboxSubscription,
  regenerateAlias,
  sendContactRequestByAlias,
  setCustomAlias,
  subscribeAlias,
  subscribeContactRequests,
  warmContactService,
} from './contactService';
export type {
  AliasProfile,
  EnvelopeSenderPublicKeys,
  PendingContactRequest,
} from './contactService';

export {
  acceptContactHandshake,
  buildContactRequestInner,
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
  executeDuressPurge,
  getPinConfigStatus,
  getSecurityVaultOptions,
  isVaultPinConfigured,
  setDecoyPin,
  setDuressPin,
  setPrimaryPin,
  unlockWithPin,
  updateSecurityVaultOptions,
  VAULT_PIN_MAX_LEN,
  VAULT_PIN_MIN_LEN,
} from './security/securityVault';
export type {
  PinConfigStatus,
  SecurityVaultOptions,
  VaultUnlockMode,
  VaultUnlockSuccess,
} from './security/securityVault';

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
