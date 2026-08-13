/** Web stub — no native screenshot / recording / projection events. */

export type CaptureThreatKind = 'screenshot' | 'recording' | 'projection_unknown';

export type CaptureThreatEvent = {
  kind: CaptureThreatKind;
  at: number;
  active?: boolean;
};

export type CaptureSubscription = {
  remove: () => void;
};

export function subscribeCaptureThreats(
  _listener: (event: CaptureThreatEvent) => void,
): CaptureSubscription {
  return { remove: () => {} };
}

export function hasRecordingListenerApi(): boolean {
  return false;
}
