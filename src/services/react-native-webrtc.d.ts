/** Minimal typings when react-native-webrtc is not yet installed (prebuild). */
declare module 'react-native-webrtc' {
  export class MediaStream {
    id: string;
    getTracks(): MediaStreamTrack[];
    getAudioTracks(): MediaStreamTrack[];
    toURL(): string;
  }

  export class MediaStreamTrack {
    id: string;
    kind: string;
    enabled: boolean;
    stop(): void;
  }

  export class RTCSessionDescription {
    constructor(init: RTCSessionDescriptionInit);
    toJSON(): RTCSessionDescriptionInit;
  }

  export class RTCIceCandidate {
    constructor(init: RTCIceCandidateInit);
    toJSON(): RTCIceCandidateInit;
  }

  export class RTCPeerConnection {
    connectionState: RTCPeerConnectionState;
    iceConnectionState: RTCIceConnectionState;
    onicecandidate: ((event: { candidate: RTCIceCandidate | null }) => void) | null;
    ontrack: ((event: { streams: MediaStream[] }) => void) | null;
    onconnectionstatechange: (() => void) | null;
    oniceconnectionstatechange: (() => void) | null;
    constructor(config: RTCConfiguration);
    addTrack(track: MediaStreamTrack, stream: MediaStream): RTCRtpSender;
    getSenders(): RTCRtpSender[];
    createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit>;
    createAnswer(options?: RTCAnswerOptions): Promise<RTCSessionDescriptionInit>;
    setLocalDescription(desc: RTCSessionDescription): Promise<void>;
    setRemoteDescription(desc: RTCSessionDescription): Promise<void>;
    addIceCandidate(candidate: RTCIceCandidate): Promise<void>;
    close(): void;
  }

  export interface RTCRtpSender {
    track: MediaStreamTrack | null;
    replaceTrack(track: MediaStreamTrack | null): Promise<void>;
  }

  export const mediaDevices: {
    getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  };
}
