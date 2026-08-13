import { Accelerometer, LightSensor } from 'expo-sensors';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import {
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import {
  hasRecordingListenerApi,
  subscribeCaptureThreats,
  type CaptureThreatKind,
} from '../services/security/screenCaptureDetector';

export type VisualProtectionReason =
  | 'none'
  | 'background'
  | 'capture'
  | 'motion'
  | 'proximity';

export type VisualProtectionCapabilities = {
  accelerometer: boolean;
  lightSensor: boolean;
  screenshotListener: boolean;
  recordingListener: boolean;
  webDegraded: boolean;
};

export type VisualProtectionSnapshot = {
  globalMasked: boolean;
  reason: VisualProtectionReason;
  captureThreat: boolean;
  captureKind: CaptureThreatKind | null;
  capabilities: VisualProtectionCapabilities;
};

export type VisualProtectionState = VisualProtectionSnapshot & {
  /** 1 = fully obscured, 0 = clear — drive overlays on UI thread. */
  blurOpacity: SharedValue<number>;
};

const ACCEL_INTERVAL_MS = 100;
const LIGHT_INTERVAL_MS = 200;
const MOTION_DELTA_G = 1.65;
const MOTION_ABS_G = 2.75;
const MOTION_MASK_MS = 2500;
const LIGHT_DROP_RATIO = 0.18;
const LIGHT_MIN_PREV_LUX = 12;
const LIGHT_ABS_FLOOR = 3;
const PROXIMITY_MASK_MS = 2200;
const CAPTURE_MASK_MS = 5000;
const BLUR_IN_MS = 40;
const BLUR_OUT_MS = 180;

type InternalState = {
  appBackgrounded: boolean;
  captureUntil: number;
  captureKind: CaptureThreatKind | null;
  motionUntil: number;
  proximityUntil: number;
  capabilities: VisualProtectionCapabilities;
};

const isWeb = Platform.OS === 'web';

const listeners = new Set<() => void>();

let internal: InternalState = {
  appBackgrounded: !isWeb && AppState.currentState !== 'active',
  captureUntil: 0,
  captureKind: null,
  motionUntil: 0,
  proximityUntil: 0,
  capabilities: {
    accelerometer: false,
    lightSensor: false,
    screenshotListener: !isWeb,
    recordingListener: !isWeb && hasRecordingListenerApi(),
    webDegraded: isWeb,
  },
};

let started = false;
let expireTimer: ReturnType<typeof setTimeout> | null = null;
let prevAccel: { x: number; y: number; z: number } | null = null;
let prevLux: number | null = null;

function notify(): void {
  for (const l of listeners) {
    l();
  }
}

function patch(partial: Partial<InternalState>): void {
  internal = { ...internal, ...partial };
  scheduleExpire();
  notify();
}

function derive(snapshot: InternalState, now = Date.now()): VisualProtectionSnapshot {
  const captureThreat = snapshot.captureUntil > now;
  const motionActive = snapshot.motionUntil > now;
  const proximityActive = snapshot.proximityUntil > now;

  let reason: VisualProtectionReason = 'none';
  if (captureThreat) {
    reason = 'capture';
  } else if (snapshot.appBackgrounded) {
    reason = 'background';
  } else if (proximityActive) {
    reason = 'proximity';
  } else if (motionActive) {
    reason = 'motion';
  }

  return {
    globalMasked: reason !== 'none',
    reason,
    captureThreat,
    captureKind: captureThreat ? snapshot.captureKind : null,
    capabilities: snapshot.capabilities,
  };
}

function snapshotsEqual(
  a: VisualProtectionSnapshot,
  b: VisualProtectionSnapshot,
): boolean {
  return (
    a.globalMasked === b.globalMasked &&
    a.reason === b.reason &&
    a.captureThreat === b.captureThreat &&
    a.captureKind === b.captureKind &&
    a.capabilities === b.capabilities
  );
}

/** Cached for useSyncExternalStore — getSnapshot must be referentially stable when data is unchanged. */
let cachedSnapshot: VisualProtectionSnapshot = derive(internal);

function publishSnapshot(): VisualProtectionSnapshot {
  const next = derive(internal);
  if (snapshotsEqual(cachedSnapshot, next)) {
    return cachedSnapshot;
  }
  cachedSnapshot = next;
  return cachedSnapshot;
}

function scheduleExpire(): void {
  if (expireTimer) {
    clearTimeout(expireTimer);
    expireTimer = null;
  }
  const now = Date.now();
  const candidates = [
    internal.captureUntil,
    internal.motionUntil,
    internal.proximityUntil,
  ].filter((t) => t > now && t < Number.MAX_SAFE_INTEGER / 2);
  if (candidates.length === 0) {
    return;
  }
  const next = Math.min(...candidates);
  expireTimer = setTimeout(() => {
    expireTimer = null;
    notify();
    scheduleExpire();
  }, Math.min(Math.max(next - Date.now(), 40), 10_000));
}

function ensureStarted(): void {
  if (started) {
    return;
  }
  started = true;

  AppState.addEventListener('change', (next: AppStateStatus) => {
    patch({ appBackgrounded: next !== 'active' });
  });

  if (isWeb) {
    return;
  }

  subscribeCaptureThreats((event) => {
    if (event.kind === 'recording' && event.active === false) {
      patch({ captureUntil: 0, captureKind: null });
      return;
    }
    const hold =
      event.kind === 'recording' && event.active === true
        ? Number.MAX_SAFE_INTEGER
        : Date.now() + CAPTURE_MASK_MS;
    patch({ captureUntil: hold, captureKind: event.kind });
  });

  void (async () => {
    const accelOk = await Accelerometer.isAvailableAsync().catch(() => false);
    if (accelOk) {
      Accelerometer.setUpdateInterval(ACCEL_INTERVAL_MS);
      Accelerometer.addListener(({ x, y, z }) => {
        const prev = prevAccel;
        prevAccel = { x, y, z };
        if (!prev) {
          return;
        }
        const mag = Math.hypot(x, y, z);
        const prevMag = Math.hypot(prev.x, prev.y, prev.z);
        const delta = Math.abs(mag - prevMag);
        const axisJump =
          Math.abs(x - prev.x) + Math.abs(y - prev.y) + Math.abs(z - prev.z);
        const flipped =
          Math.sign(z) !== Math.sign(prev.z) && Math.abs(z - prev.z) > 1.2;
        if (
          delta >= MOTION_DELTA_G ||
          mag >= MOTION_ABS_G ||
          axisJump > 3.2 ||
          flipped
        ) {
          patch({ motionUntil: Date.now() + MOTION_MASK_MS });
        }
      });
      patch({
        capabilities: { ...internal.capabilities, accelerometer: true },
      });
    }

    if (Platform.OS === 'android') {
      const lightOk = await LightSensor.isAvailableAsync().catch(() => false);
      if (!lightOk) {
        return;
      }
      LightSensor.setUpdateInterval(LIGHT_INTERVAL_MS);
      LightSensor.addListener(({ illuminance }) => {
        const prev = prevLux;
        prevLux = illuminance;
        if (prev == null) {
          return;
        }
        const suddenCover =
          prev >= LIGHT_MIN_PREV_LUX &&
          (illuminance <= LIGHT_ABS_FLOOR ||
            illuminance <= prev * LIGHT_DROP_RATIO);
        if (suddenCover) {
          patch({ proximityUntil: Date.now() + PROXIMITY_MASK_MS });
        }
      });
      patch({
        capabilities: { ...internal.capabilities, lightSensor: true },
      });
    }
  })();
}

function subscribe(listener: () => void): () => void {
  ensureStarted();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): VisualProtectionSnapshot {
  ensureStarted();
  return publishSnapshot();
}

/**
 * Central visual-protection state: AppState background, capture threats,
 * abrupt accelerometer motion, and Android light-sensor “obstacle” proxy.
 *
 * Shared singleton — safe to call from VaultGate + ConversationDetail.
 * Does not replace `useScreenSecurity` (FLAG_SECURE / App Switcher native).
 */
export function useVisualProtection(): VisualProtectionState {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const blurOpacity = useSharedValue(snapshot.globalMasked ? 1 : 0);
  const [mountedOpacity] = useState(() => blurOpacity);

  useEffect(() => {
    mountedOpacity.value = withTiming(snapshot.globalMasked ? 1 : 0, {
      duration: snapshot.globalMasked ? BLUR_IN_MS : BLUR_OUT_MS,
    });
  }, [snapshot.globalMasked, mountedOpacity]);

  return {
    ...snapshot,
    blurOpacity: mountedOpacity,
  };
}
