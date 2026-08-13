/**
 * Default WebRTC platform shim (web / typecheck fallback).
 * Metro resolves `webrtcPlatform.native.ts` on iOS/Android at bundle time.
 */
export {
  createPeerConnection,
  getUserAudioStream,
  isExpoGo,
  isWebRtcNativeAvailable,
  PlatformPeerConnection,
} from './webrtcPlatform.web';
export type { PlatformMediaStream, PlatformMediaStreamTrack } from './webrtcPlatform.web';
