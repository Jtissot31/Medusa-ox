import type { ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PlatformMediaStream } from '../../services/webrtcPlatform';
import { isWebRtcNativeAvailable } from '../../services/webrtcPlatform';

type RemoteCallAudioProps = {
  stream: PlatformMediaStream | null;
  muted?: boolean;
};

type RtcViewComponent = ComponentType<{
  streamURL?: string;
  objectFit?: 'contain' | 'cover';
  style?: object;
  muted?: boolean;
}>;

function loadRtcView(): RtcViewComponent | null {
  if (!isWebRtcNativeAvailable) {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-webrtc') as { RTCView: RtcViewComponent };
    return mod.RTCView;
  } catch {
    return null;
  }
}

/** Plays remote WebRTC audio through react-native-webrtc RTCView (hidden). */
export function RemoteCallAudio({ stream, muted = false }: RemoteCallAudioProps) {
  const RTCView = loadRtcView();
  if (!RTCView || !stream) {
    return null;
  }
  const url = stream.toURL();
  if (!url) {
    return null;
  }
  return (
    <View style={styles.hidden} pointerEvents="none">
      <RTCView streamURL={url} objectFit="cover" style={styles.hidden} muted={muted} />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: {
    width: 0,
    height: 0,
    opacity: 0,
    position: 'absolute',
  },
});
