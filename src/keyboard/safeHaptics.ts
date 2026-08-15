/**
 * Best-effort haptics — never throw (web / Expo Go / missing native module /
 * Samsung quirks). Unhandled expo-haptics failures remount the JS bundle.
 *
 * On Android prefer performAndroidHapticsAsync (no VIBRATE permission path).
 * Circuit-breaker: one failure disables further attempts for this session.
 */
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

export { Haptics };

let hapticsDisabled = Platform.OS === 'web';

function disableHaptics(): void {
  hapticsDisabled = true;
}

/** Resolve style without touching enums in default-param position (can throw). */
function resolveImpactStyle(
  style?: Haptics.ImpactFeedbackStyle | string,
): Haptics.ImpactFeedbackStyle | string {
  if (style != null) {
    return style;
  }
  try {
    return Haptics.ImpactFeedbackStyle?.Light ?? 'light';
  } catch {
    return 'light';
  }
}

export function safeImpactAsync(
  style?: Haptics.ImpactFeedbackStyle | string,
): void {
  if (hapticsDisabled) {
    return;
  }
  try {
    if (Platform.OS === 'android') {
      const androidApi = Haptics as typeof Haptics & {
        performAndroidHapticsAsync?: (
          type: string,
        ) => Promise<void>;
        AndroidHaptics?: { Keyboard_Tap?: string; Virtual_Key?: string };
      };
      const tap =
        androidApi.AndroidHaptics?.Keyboard_Tap ??
        androidApi.AndroidHaptics?.Virtual_Key ??
        'keyboard-tap';
      if (typeof androidApi.performAndroidHapticsAsync === 'function') {
        void androidApi.performAndroidHapticsAsync(tap).catch(disableHaptics);
        return;
      }
    }
    const resolved = resolveImpactStyle(style);
    void Haptics.impactAsync(
      resolved as Haptics.ImpactFeedbackStyle,
    ).catch(disableHaptics);
  } catch {
    disableHaptics();
  }
}

export function safeSelectionAsync(): void {
  if (hapticsDisabled) {
    return;
  }
  try {
    void Haptics.selectionAsync().catch(disableHaptics);
  } catch {
    disableHaptics();
  }
}
