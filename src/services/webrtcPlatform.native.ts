/**
 * Native WebRTC via react-native-webrtc.
 *
 * ## Prebuild (required for real audio)
 * ```bash
 * npx expo prebuild
 * npx expo run:android   # or run:ios on macOS
 * ```
 *
 * Expo Go does NOT ship react-native-webrtc — signaling works, media is unavailable.
 * For quick audio tests use `npx expo start --web` (browser WebRTC).
 */
import Constants from 'expo-constants';

/** True when running inside Expo Go (no native WebRTC module). */
export const isExpoGo = Constants.appOwnership === 'expo';

export const isWebRtcNativeAvailable = !isExpoGo;

type RnWebRtc = typeof import('react-native-webrtc');

let rnWebRtc: RnWebRtc | null = null;

function loadModule(): RnWebRtc | null {
  if (!isWebRtcNativeAvailable) {
    return null;
  }
  if (rnWebRtc) {
    return rnWebRtc;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    rnWebRtc = require('react-native-webrtc') as RnWebRtc;
    return rnWebRtc;
  } catch {
    return null;
  }
}

export type PlatformMediaStream = {
  id: string;
  getTracks: () => PlatformMediaStreamTrack[];
  getAudioTracks: () => PlatformMediaStreamTrack[];
  toURL: () => string;
  /** @internal native ref for PeerConnection.addTrack */
  _native?: import('react-native-webrtc').MediaStream;
};

export type PlatformMediaStreamTrack = {
  id: string;
  kind: 'audio' | 'video';
  enabled: boolean;
  stop: () => void;
  _native?: import('react-native-webrtc').MediaStreamTrack;
};

function wrapTrack(track: import('react-native-webrtc').MediaStreamTrack): PlatformMediaStreamTrack {
  return {
    get id() {
      return track.id;
    },
    get kind() {
      return track.kind as 'audio' | 'video';
    },
    get enabled() {
      return track.enabled;
    },
    set enabled(value: boolean) {
      track.enabled = value;
    },
    stop: () => track.stop(),
    _native: track,
  };
}

function wrapStream(stream: import('react-native-webrtc').MediaStream): PlatformMediaStream {
  return {
    id: stream.id,
    getTracks: () => stream.getTracks().map(wrapTrack),
    getAudioTracks: () => stream.getAudioTracks().map(wrapTrack),
    toURL: () => stream.toURL(),
    _native: stream,
  };
}

export async function getUserAudioStream(): Promise<PlatformMediaStream | null> {
  const mod = loadModule();
  if (!mod) {
    return null;
  }
  const stream = await mod.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: false,
    },
    video: false,
  });
  return wrapStream(stream);
}

export class PlatformPeerConnection {
  private pc: import('react-native-webrtc').RTCPeerConnection | null;
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';

  constructor(
    config: RTCConfiguration,
    onIceCandidate: (candidate: RTCIceCandidateInit | null) => void,
    onTrack: (stream: PlatformMediaStream) => void,
    onConnectionStateChange: (state: RTCPeerConnectionState) => void,
    onIceConnectionStateChange?: (state: RTCIceConnectionState) => void,
  ) {
    const mod = loadModule();
    if (!mod) {
      this.pc = null;
      return;
    }
    const pc = new mod.RTCPeerConnection(config);
    this.pc = pc;

    pc.onicecandidate = (ev) => {
      onIceCandidate(ev.candidate?.toJSON() ?? null);
    };
    pc.ontrack = (ev) => {
      if (ev.streams[0]) {
        onTrack(wrapStream(ev.streams[0]));
      }
    };
    pc.onconnectionstatechange = () => {
      this.connectionState = pc.connectionState;
      onConnectionStateChange(pc.connectionState);
    };
    pc.oniceconnectionstatechange = () => {
      this.iceConnectionState = pc.iceConnectionState;
      onIceConnectionStateChange?.(pc.iceConnectionState);
    };
  }

  async addTrack(track: PlatformMediaStreamTrack, stream: PlatformMediaStream): Promise<void> {
    if (!this.pc) {
      return;
    }
    const nativeTrack = track._native ?? stream._native?.getAudioTracks()[0];
    const nativeStream = stream._native;
    if (nativeTrack && nativeStream) {
      this.pc.addTrack(nativeTrack, nativeStream);
    }
  }

  async replaceAudioTrack(
    track: PlatformMediaStreamTrack,
    stream: PlatformMediaStream,
  ): Promise<void> {
    if (!this.pc) {
      return;
    }
    const nativeTrack = track._native ?? stream._native?.getAudioTracks()[0] ?? null;
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
    if (sender && typeof sender.replaceTrack === 'function') {
      await sender.replaceTrack(nativeTrack);
      return;
    }
    if (nativeTrack && stream._native) {
      await this.addTrack(track, stream);
    }
  }

  async createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit> {
    if (!this.pc) {
      return { type: 'offer', sdp: '' };
    }
    return this.pc.createOffer({ offerToReceiveAudio: true, ...options });
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    if (!this.pc) {
      return { type: 'answer', sdp: '' };
    }
    return this.pc.createAnswer();
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) {
      return;
    }
    const mod = loadModule();
    if (!mod) {
      return;
    }
    await this.pc.setLocalDescription(new mod.RTCSessionDescription(desc));
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) {
      return;
    }
    const mod = loadModule();
    if (!mod) {
      return;
    }
    await this.pc.setRemoteDescription(new mod.RTCSessionDescription(desc));
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || !candidate.candidate) {
      return;
    }
    const mod = loadModule();
    if (!mod) {
      return;
    }
    await this.pc.addIceCandidate(new mod.RTCIceCandidate(candidate));
  }

  close(): void {
    this.pc?.close();
    this.pc = null;
    this.connectionState = 'closed';
  }
}

export function createPeerConnection(
  config: RTCConfiguration,
  onIceCandidate: (candidate: RTCIceCandidateInit | null) => void,
  onTrack: (stream: PlatformMediaStream) => void,
  onConnectionStateChange: (state: RTCPeerConnectionState) => void,
  onIceConnectionStateChange?: (state: RTCIceConnectionState) => void,
): PlatformPeerConnection {
  return new PlatformPeerConnection(
    config,
    onIceCandidate,
    onTrack,
    onConnectionStateChange,
    onIceConnectionStateChange,
  );
}
