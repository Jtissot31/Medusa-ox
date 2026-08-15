export {
  detectMediaFormat,
  formatToKind,
  formatToMime,
  validateMediaBytes,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  MAX_MEDIA_BYTES,
  MAX_VIDEO_BYTES,
} from './mediaValidator';
export type {
  DetectedMediaFormat,
  MediaValidationErr,
  MediaValidationOk,
  MediaValidationResult,
} from './mediaValidator';

export {
  decodeMediaSafely,
  disposeSafeMedia,
  scrubPdfInfoDict,
} from './safeMediaDecoder';
export type { SafeDecodedMedia } from './safeMediaDecoder';

export {
  hasRecordingListenerApi,
  subscribeCaptureThreats,
} from './screenCaptureDetector';
export type {
  CaptureSubscription,
  CaptureThreatEvent,
  CaptureThreatKind,
} from './screenCaptureDetector';

export {
  decryptionEpochCandidates,
  formatKeyAgeFr,
  getSessionKeyRotationState,
  isRotationDue,
  KEY_ROTATION_INTERVAL_OPTIONS,
  maybeRotateSessionKeys,
  rotateSessionKeysNow,
  rotationIntervalLabelFr,
  setKeyRotationInterval,
  subscribeSessionKeyRotation,
} from './keyRotation';
export type {
  KeyRotationInterval,
  SessionKeyRotationState,
} from './keyRotation';

export {
  encodeKeyEpochControl,
  isKeyEpochControlMessage,
  KEY_EPOCH_CONTROL_PREFIX,
  parseKeyEpochControl,
} from './keyEpochControl';
export type { KeyEpochControlPayload } from './keyEpochControl';

export {
  executeEmergencyWipe,
  signalRemotePurge,
  wipeAllPqRatchetSessions,
} from './EmergencyWipe';
export type {
  EmergencyWipeOptions,
  RemotePurgeRequest,
  RemotePurgeResult,
} from './EmergencyWipe';
