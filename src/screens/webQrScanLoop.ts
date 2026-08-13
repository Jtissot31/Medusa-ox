/**
 * Web QR decode — owns getUserMedia + local jsqr against a React-managed <video>.
 * Does NOT use expo-camera's CDN worker or CameraView (stream steal / mirror bugs).
 */
import type { RefObject } from 'react';
import jsQR from 'jsqr';

export type WebQrScanStatus =
  | 'mounting'
  | 'requesting-camera'
  | 'searching'
  | 'no-video'
  | 'camera-error';

type DetectedHandler = (data: string) => void;
type StatusHandler = (status: WebQrScanStatus, detail?: string) => void;
type MirrorHandler = (mirrored: boolean) => void;

type BarcodeDetectorLike = {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
};

function getBarcodeDetector(): BarcodeDetectorLike | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const Ctor = (
    window as unknown as {
      BarcodeDetector?: new (opts: {
        formats: string[];
      }) => BarcodeDetectorLike;
    }
  ).BarcodeDetector;
  if (!Ctor) {
    return null;
  }
  try {
    return new Ctor({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

function waitForVideo(
  ref: RefObject<HTMLVideoElement | null>,
  timeoutMs: number,
): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    if (ref.current) {
      resolve(ref.current);
      return;
    }
    const started = Date.now();
    const tick = () => {
      if (ref.current) {
        resolve(ref.current);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        resolve(null);
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function openCameraStream(): Promise<{
  stream: MediaStream;
  mirrored: boolean;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('getUserMedia indisponible');
  }

  const attempts: MediaStreamConstraints[] = [
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    {
      audio: false,
      video: {
        facingMode: 'environment',
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    { audio: false, video: true },
  ];

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter((d) => d.kind === 'videoinput');
    const rear = cams.find((d) =>
      /back|rear|environment|arrière|trasera|hinter/i.test(d.label),
    );
    if (rear?.deviceId) {
      attempts.unshift({
        audio: false,
        video: {
          deviceId: { exact: rear.deviceId },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
    }
  } catch {
    /* enumerate may fail before permission */
  }

  let lastError: unknown;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
      const facing = track?.getSettings().facingMode;
      // Only mirror true user-facing streams. Desktop cams often omit facingMode —
      // do not mirror those (screen QR would become unscannable).
      const mirrored = facing === 'user';
      return { stream, mirrored };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Impossible d’ouvrir la caméra');
}

type CanvasBundle = {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
};

function getCanvas(bundle: { current: CanvasBundle | null }): CanvasBundle | null {
  if (bundle.current) {
    return bundle.current;
  }
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', {
    willReadFrequently: true,
    alpha: false,
  });
  if (!ctx) {
    return null;
  }
  bundle.current = { canvas, ctx };
  return bundle.current;
}

function decodeRegion(
  video: HTMLVideoElement,
  bundle: { current: CanvasBundle | null },
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxSide: number,
  mirror: boolean,
): string | null {
  const tools = getCanvas(bundle);
  if (!tools || sw < 16 || sh < 16) {
    return null;
  }
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const cw = Math.max(1, Math.floor(sw * scale));
  const ch = Math.max(1, Math.floor(sh * scale));
  tools.canvas.width = cw;
  tools.canvas.height = ch;
  tools.ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (mirror) {
    tools.ctx.translate(cw, 0);
    tools.ctx.scale(-1, 1);
  }
  tools.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch);
  tools.ctx.setTransform(1, 0, 0, 1, 0, 0);
  const imageData = tools.ctx.getImageData(0, 0, cw, ch);
  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return result?.data?.trim() || null;
}

/**
 * Decode one video frame with jsQR (both orientations + center/full crops).
 * Used by the continuous loop and the manual "Capturer" fallback.
 */
export function decodeVideoFrame(
  video: HTMLVideoElement,
  mirror: boolean,
  canvasBundle?: { current: CanvasBundle | null },
  opts?: { highRes?: boolean },
): string | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (w < 16 || h < 16) {
    return null;
  }

  const bundle = canvasBundle ?? { current: null };
  const centerMax = opts?.highRes ? 1280 : 960;
  const fullMax = opts?.highRes ? 960 : 720;

  const side = Math.floor(Math.min(w, h) * 0.92);
  const sx = Math.floor((w - side) / 2);
  const sy = Math.floor((h - side) / 2);

  for (const m of [mirror, !mirror]) {
    const centered = decodeRegion(
      video,
      bundle,
      sx,
      sy,
      side,
      side,
      centerMax,
      m,
    );
    if (centered) {
      return centered;
    }
  }

  for (const m of [mirror, !mirror]) {
    const full = decodeRegion(video, bundle, 0, 0, w, h, fullMax, m);
    if (full) {
      return full;
    }
  }

  // Tighter center crop — helps when QR fills most of the square preview.
  const tight = Math.floor(Math.min(w, h) * 0.7);
  const tx = Math.floor((w - tight) / 2);
  const ty = Math.floor((h - tight) / 2);
  for (const m of [mirror, !mirror]) {
    const hit = decodeRegion(
      video,
      bundle,
      tx,
      ty,
      tight,
      tight,
      centerMax,
      m,
    );
    if (hit) {
      return hit;
    }
  }

  return null;
}

async function detectWithTimeout(
  detector: BarcodeDetectorLike,
  source: CanvasImageSource,
  ms: number,
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const codes = await Promise.race([
      detector.detect(source),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
    if (!codes || !Array.isArray(codes)) {
      return null;
    }
    return codes[0]?.rawValue?.trim() || null;
  } catch {
    return null;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export type StartWebQrScanLoopOptions = {
  videoRef: RefObject<HTMLVideoElement | null>;
  onDetected: DetectedHandler;
  isActive: () => boolean;
  onStatus?: StatusHandler;
  onMirrorChange?: MirrorHandler;
};

export type WebQrScanHandle = {
  stop: () => void;
  /** Grab current frame and run jsQR once (manual fallback). */
  captureOnce: () => string | null;
  getMirrored: () => boolean;
};

/**
 * Starts getUserMedia on the given <video> and a continuous jsQR RAF loop.
 * Returns a handle with stop + captureOnce.
 */
export function startWebQrScanLoop({
  videoRef,
  onDetected,
  isActive,
  onStatus,
  onMirrorChange,
}: StartWebQrScanLoopOptions): WebQrScanHandle {
  let stopped = false;
  let raf = 0;
  let stream: MediaStream | null = null;
  let mirrored = false;
  let frame = 0;
  let decodeBusy = false;
  let lastHitAt = 0;
  let attemptLog = 0;
  let detectorEnabled = true;
  const detector = getBarcodeDetector();
  const canvasBundle: { current: CanvasBundle | null } = { current: null };

  const setStatus = (status: WebQrScanStatus, detail?: string) => {
    onStatus?.(status, detail);
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log('[webQr]', status, detail ?? '');
    }
  };

  const stopTracks = () => {
    if (stream) {
      for (const t of stream.getTracks()) {
        t.stop();
      }
      stream = null;
    }
    const video = videoRef.current;
    if (video) {
      try {
        video.pause();
        video.srcObject = null;
      } catch {
        /* ignore */
      }
    }
  };

  const scheduleNext = () => {
    if (stopped) {
      return;
    }
    raf = requestAnimationFrame(() => {
      void tick();
    });
  };

  const tick = async () => {
    if (stopped) {
      return;
    }
    if (!isActive() || decodeBusy) {
      scheduleNext();
      return;
    }

    const video = videoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setStatus('no-video', 'En attente des frames…');
      scheduleNext();
      return;
    }

    // ~15 fps decode budget.
    frame += 1;
    if (frame % 2 !== 0) {
      scheduleNext();
      return;
    }

    decodeBusy = true;
    try {
      let data = decodeVideoFrame(video, mirrored, canvasBundle);
      if (!data && detector && detectorEnabled && canvasBundle.current) {
        data = await detectWithTimeout(detector, canvasBundle.current.canvas, 80);
      }
      attemptLog += 1;
      if (typeof __DEV__ !== 'undefined' && __DEV__ && attemptLog % 40 === 0) {
        console.log('[webQr] decode attempts', {
          attempts: attemptLog,
          w: video.videoWidth,
          h: video.videoHeight,
          mirrored,
          readyState: video.readyState,
        });
      }
      if (data) {
        lastHitAt = Date.now();
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.log('[webQr] decoded', data.slice(0, 64));
        }
        onDetected(data);
      } else if (Date.now() - lastHitAt > 500) {
        setStatus('searching');
      }
    } catch (err) {
      detectorEnabled = false;
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        console.warn('[webQr] decode error', err);
      }
    } finally {
      decodeBusy = false;
      if (!stopped) {
        const delay = Date.now() - lastHitAt < 300 ? 120 : 0;
        if (delay > 0) {
          setTimeout(scheduleNext, delay);
        } else {
          scheduleNext();
        }
      }
    }
  };

  const captureOnce = (): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return null;
    }
    const data = decodeVideoFrame(video, mirrored, canvasBundle, {
      highRes: true,
    });
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log(
        '[webQr] captureOnce',
        data ? data.slice(0, 64) : 'no-code',
        { w: video.videoWidth, h: video.videoHeight, mirrored },
      );
    }
    return data;
  };

  const start = async () => {
    setStatus('mounting');
    const video = await waitForVideo(videoRef, 4000);
    if (stopped) {
      return;
    }
    if (!video) {
      setStatus('camera-error', 'Élément vidéo introuvable');
      return;
    }

    setStatus('requesting-camera');
    try {
      const opened = await openCameraStream();
      if (stopped) {
        for (const t of opened.stream.getTracks()) {
          t.stop();
        }
        return;
      }
      stream = opened.stream;
      mirrored = opened.mirrored;
      onMirrorChange?.(mirrored);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus('camera-error', msg);
      return;
    }

    video.setAttribute('playsinline', 'true');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;

    try {
      await video.play();
    } catch {
      /* autoplay may already be running */
    }

    setStatus('searching');
    scheduleNext();
  };

  void start();

  return {
    stop: () => {
      stopped = true;
      if (raf) {
        cancelAnimationFrame(raf);
      }
      stopTracks();
    },
    captureOnce,
    getMirrored: () => mirrored,
  };
}
