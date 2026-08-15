/**
 * Network layer — onion relay client, Tor proxy facade, Train & Wagons transport.
 */
export {
  DEFAULT_RELAY_HTTP_URL,
  DEFAULT_RELAY_WS_URL,
  getRelayHttpUrl,
  getRelayWsUrl,
  getRelayWsUrlOverride,
  relayConnectionHint,
  setRelayWsUrlOverride,
} from './config';
export {
  buildCircuit,
  clearActiveCircuit,
  describeCircuit,
  getActiveCircuit,
} from './circuit';
export {
  DEV_RELAY_DIRECTORY,
  fetchRelayDirectory,
  loadRelayDirectory,
} from './directory';
export {
  connectionLabelFr,
  encryptionLabelFr,
  headerStatusSubtitleFr,
} from './connectionLabels';
export { wrapOnionPacket, wrapOnionPayload, parseSealedEnvelope } from './onion';
export {
  announceSessionKeyEpoch,
  ensureCircuitAndConnect,
  ensureRelaySubscribed,
  ingestDeliveryBlobs,
  sendConversationMessage,
  subscribeIngestFailures,
} from './messaging';
export type { IngestFailure } from './messaging';
export {
  bindPendingHybridToConversation,
  ensurePendingHybridForRequest,
  envelopeHasPqRatchet,
  identityResyncMessageFr,
  isUsableSessionInit,
  pqRatchetRole,
  prepareOutboundDmCrypto,
  tryDecryptInboundPqDm,
} from './pqDmSession';
export {
  ensureDecoyTrafficStarted,
  isDecoyTrafficStarted,
} from './decoyTraffic';
export { getRelayClient, RelayWebSocketClient } from './websocket';
export {
  getOnionRouter,
  OnionRouter,
  parseMigrationSignal,
  verifyMigrationSignal,
  buildMigrationSignalPayload,
  getActiveRelayWsUrl,
} from './OnionRouter';
export type {
  OnionRouterEvent,
  PendingOnionSend,
  RelayMigrationSignal,
} from './OnionRouter';
export {
  defaultWagonKey,
  getObfuscatedTransport,
  ObfuscatedTransport,
  packWagon,
  TRAIN_BACKGROUND_MS,
  TRAIN_FOREGROUND_MS,
  unpackWagon,
  unpackWagonHex,
  WAGON_MAX_PAYLOAD,
  WAGON_PLAIN_SIZE,
  WAGON_SIZE,
} from './ObfuscatedTransport';
export type { UnpackedWagon, WagonType } from './ObfuscatedTransport';
export {
  getTorProxy,
  TorProxy,
  torStatusLabelFr,
  buildSocks5ConnectRequest,
  buildSocks5Greeting,
  DEFAULT_TOR_SOCKS_PORTS,
  parseSocks5ConnectReply,
  parseSocks5MethodReply,
  loadTorNativeBridge,
} from './tor';
export type {
  SocksEndpoint,
  TorBootstrapState,
  TorNativeBridge,
  TorProxyListener,
  TorStatus,
  TorTransportMode,
} from './tor';
export type {
  Circuit,
  DeliveryBlob,
  RelayClientEvent,
  RelayConnectionState,
  RelayDirectory,
  SealedMessageEnvelope,
  SealedOnionCell,
} from './types';
