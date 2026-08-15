export {
  METADATA_FLAG_LABELS_FR,
  scanMediaMetadata,
  scanMediaMetadataProgressive,
  stripMediaMetadata,
  stripMp4ContainerMetadata,
} from './metadataStripper';
export type {
  MetadataScanFinding,
  MetadataScanProgressEvent,
  MetadataScanResult,
  MetadataScanStep,
  MetadataScanStepId,
  MetadataScanStepVerdict,
  StrippedMedia,
} from './metadataStripper';

export {
  MEDIA_CHUNK_BYTES,
  chunkIv,
  createEphemeralMediaKey,
  decryptChunk,
  decryptMediaStreaming,
  encryptChunk,
  encryptMediaStreaming,
} from './streamingMediaCipher';
export type {
  EncryptedChunk,
  MediaEphemeralKey,
  ProgressFn,
  StreamingEncryptResult,
} from './streamingMediaCipher';

export { hermeticBlobStore, localMemoryBlobStore } from './ciphertextBlobStore';
export type { BlobPutResult, MediaBlobStore } from './ciphertextBlobStore';

export {
  HERMETIC_MEDIA_PREFIX,
  encodeHermeticMediaMessage,
  hermeticMediaDisplayLabel,
  isAnyMediaMessage,
  mediaMessageLabelFr,
  newBlobId,
  parseHermeticMediaMessage,
} from './hermeticMediaMessage';
export type {
  HermeticMediaPayload,
  HermeticStoreRef,
} from './hermeticMediaMessage';

export {
  materializeHermeticPlaintext,
  prepareHermeticMediaPayload,
  sendHermeticMediaMessage,
} from './hermeticPipeline';
export type {
  HermeticPipelineInput,
  HermeticSendProgress,
} from './hermeticPipeline';
