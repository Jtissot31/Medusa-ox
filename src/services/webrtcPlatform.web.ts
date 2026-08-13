/**
 * Web platform WebRTC — browser RTCPeerConnection + getUserMedia.
 *
 * Uses shared ICE config (STUN + openrelay TURN, iceTransportPolicy: all by default).
 * Test with `npx expo start --web` (two browser tabs / two identities).
 */
function detectWebRtcAvailable(): boolean {
  return (
    typeof globalThis.RTCPeerConnection !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

export const isWebRtcNativeAvailable = detectWebRtcAvailable();

/** Always false on web — Expo Go is a native-only runtime. */
export const isExpoGo = false;

export type PlatformMediaStream = {
  id: string;
  getTracks: () => PlatformMediaStreamTrack[];
  getAudioTracks: () => PlatformMediaStreamTrack[];
  toURL: () => string;
  /** Browser MediaStream for Web Audio / `<audio>` playback. */
  _native?: MediaStream;
};

export type PlatformMediaStreamTrack = {
  id: string;
  kind: 'audio' | 'video';
  enabled: boolean;
  stop: () => void;
  _native?: MediaStreamTrack;
};

function wrapTrack(track: MediaStreamTrack): PlatformMediaStreamTrack {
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

function wrapStream(stream: MediaStream): PlatformMediaStream {
  return {
    id: stream.id,
    getTracks: () => stream.getTracks().map(wrapTrack),
    getAudioTracks: () => stream.getAudioTracks().map(wrapTrack),
    toURL: () => stream.id,
    _native: stream,
  };
}

export async function getUserAudioStream(): Promise<PlatformMediaStream | null> {
  if (!isWebRtcNativeAvailable) {
    return null;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
      video: false,
    });
    return wrapStream(stream);
  } catch {
    return null;
  }
}

export class PlatformPeerConnection {
  private pc: RTCPeerConnection | null;
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';

  constructor(
    config: RTCConfiguration,
    onIceCandidate: (candidate: RTCIceCandidateInit | null) => void,
    onTrack: (stream: PlatformMediaStream) => void,
    onConnectionStateChange: (state: RTCPeerConnectionState) => void,
    onIceConnectionStateChange?: (state: RTCIceConnectionState) => void,
  ) {
    if (!isWebRtcNativeAvailable) {
      this.pc = null;
      return;
    }

    const pc = new RTCPeerConnection(config);
    this.pc = pc;

    pc.onicecandidate = (ev) => {
      onIceCandidate(ev.candidate?.toJSON() ?? null);
    };
    pc.ontrack = (ev) => {
      const stream = ev.streams[0];
      if (stream) {
        onTrack(wrapStream(stream));
      } else if (ev.track) {
        const fallback = new MediaStream([ev.track]);
        onTrack(wrapStream(fallback));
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
    if (nativeTrack) {
      this.pc.addTrack(nativeTrack, stream._native ?? new MediaStream([nativeTrack]));
    }
  }

  /** Swap outbound mic track without renegotiation (mode change). */
  async replaceAudioTrack(
    track: PlatformMediaStreamTrack,
    stream: PlatformMediaStream,
  ): Promise<void> {
    if (!this.pc) {
      return;
    }
    const nativeTrack = track._native ?? stream._native?.getAudioTracks()[0] ?? null;
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
    if (sender) {
      await sender.replaceTrack(nativeTrack);
      return;
    }
    if (nativeTrack) {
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
    await this.pc.setLocalDescription(desc);
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) {
      return;
    }
    await this.pc.setRemoteDescription(desc);
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || !candidate.candidate) {
      return;
    }
    await this.pc.addIceCandidate(candidate);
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
