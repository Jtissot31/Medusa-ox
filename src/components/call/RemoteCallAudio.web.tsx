import { useEffect, useRef } from 'react';

import type { PlatformMediaStream } from '../../services/webrtcPlatform';

type RemoteCallAudioProps = {
  stream: PlatformMediaStream | null;
  muted?: boolean;
};

/** Plays remote WebRTC audio in the browser via a hidden HTMLAudioElement. */
export function RemoteCallAudio({ stream, muted = false }: RemoteCallAudioProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const el = document.createElement('audio');
    el.autoplay = true;
    el.setAttribute('playsinline', 'true');
    el.style.display = 'none';
    document.body.appendChild(el);
    audioRef.current = el;
    return () => {
      el.srcObject = null;
      el.remove();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) {
      return;
    }
    const native = stream?._native ?? null;
    if (native) {
      el.srcObject = native;
      void el.play().catch(() => {
        /* autoplay policy — user gesture already occurred on call accept */
      });
    } else {
      el.srcObject = null;
    }
  }, [stream]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  return null;
}
