import * as ScreenCapture from 'expo-screen-capture';
import { Platform } from 'react-native';

/**
 * Capture / projection threat events for visual protection.
 *
 * Expo SDK 54 honesty:
 * - `addScreenshotListener` — supported (Android 14+ no extra permission; older Android may need media perms).
 * - Continuous screen-recording / AirPlay / Chromecast status — NOT exposed as a JS event in
 *   `expo-screen-capture` ~8.0. Native `preventScreenCaptureAsync` already covers the surface
 *   (Android FLAG_SECURE; iOS blacks out while `UIScreen.isCaptured`).
 * - If a future SDK adds `addScreenRecordingListener`, we attach it at runtime when present.
 */
export type CaptureThreatKind = 'screenshot' | 'recording' | 'projection_unknown';

export type CaptureThreatEvent = {
  kind: CaptureThreatKind;
  at: number;
  /** When known: recording/mirroring still active. Screenshots are instantaneous. */
  active?: boolean;
};

export type CaptureSubscription = {
  remove: () => void;
};

type ScreenRecordingListenerApi = {
  addScreenRecordingListener?: (
    listener: (event: { isRecording?: boolean } | boolean) => void,
  ) => { remove: () => void };
};

function nowMs(): number {
  return Date.now();
}

/**
 * Subscribe to best-effort capture threats. Safe to call on every platform;
 * returns a no-op remover when APIs are unavailable.
 */
export function subscribeCaptureThreats(
  listener: (event: CaptureThreatEvent) => void,
): CaptureSubscription {
  if (Platform.OS === 'web') {
    return { remove: () => {} };
  }

  const removals: Array<() => void> = [];

  try {
    const shot = ScreenCapture.addScreenshotListener(() => {
      listener({ kind: 'screenshot', at: nowMs(), active: false });
    });
    removals.push(() => shot.remove());
  } catch {
    // Module missing / Expo Go quirk — ignore.
  }

  const extended = ScreenCapture as unknown as ScreenRecordingListenerApi;
  if (typeof extended.addScreenRecordingListener === 'function') {
    try {
      const rec = extended.addScreenRecordingListener((payload) => {
        const active =
          typeof payload === 'boolean'
            ? payload
            : Boolean(payload?.isRecording ?? true);
        listener({
          kind: 'recording',
          at: nowMs(),
          active,
        });
      });
      removals.push(() => rec.remove());
    } catch {
      // Optional API failed — native prevention still applies.
    }
  }

  return {
    remove: () => {
      for (const r of removals) {
        try {
          r();
        } catch {
          // ignore
        }
      }
    },
  };
}

/**
 * Whether JS-side continuous recording listeners exist on this runtime.
 * Prevention via FLAG_SECURE / iOS capture shield is independent of this.
 */
export function hasRecordingListenerApi(): boolean {
  if (Platform.OS === 'web') {
    return false;
  }
  const extended = ScreenCapture as unknown as ScreenRecordingListenerApi;
  return typeof extended.addScreenRecordingListener === 'function';
}
