/**
 * Web-only <video> owned by React so imperative appendChild is not wiped on re-render.
 */
import { createElement, useEffect, type Ref } from 'react';

type Props = {
  mirrored?: boolean;
  videoRef?: Ref<HTMLVideoElement | null>;
};

export function WebQrVideo({ mirrored = false, videoRef }: Props) {
  useEffect(() => {
    const node =
      typeof videoRef === 'object' && videoRef && 'current' in videoRef
        ? videoRef.current
        : null;
    if (node) {
      node.style.transform = mirrored ? 'scaleX(-1)' : '';
    }
  }, [mirrored, videoRef]);

  return createElement('video', {
    ref: videoRef,
    autoPlay: true,
    muted: true,
    playsInline: true,
    style: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: '100%',
      height: '100%',
      objectFit: 'cover',
      backgroundColor: '#000',
      transform: mirrored ? 'scaleX(-1)' : undefined,
    },
  });
}
