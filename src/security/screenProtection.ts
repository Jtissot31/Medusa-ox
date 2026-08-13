import * as ScreenCapture from 'expo-screen-capture';
import { Platform } from 'react-native';

import { SCREEN_CAPTURE_LOCK_KEY } from './goldenRules';

/**
 * App-wide anti-spyware surface.
 *
 * Android: expo-screen-capture.preventScreenCaptureAsync → Window FLAG_SECURE
 *   (blocks screenshots, screen record, and recents preview).
 * iOS: same call wires UIScreen.capturedDidChangeNotification / isCaptured and
 *   covers the UI when AirPlay / ReplayKit / Control Center recording is on.
 * iOS App Switcher: enableAppSwitcherProtectionAsync → blur on willResignActive.
 *
 * A JS AppState mask (AppSwitcherMask) is an extra layer during backgrounding.
 */
export async function enableScreenSecurity(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }
  const available = await ScreenCapture.isAvailableAsync();
  if (!available) {
    return false;
  }

  await ScreenCapture.preventScreenCaptureAsync(SCREEN_CAPTURE_LOCK_KEY);

  if (Platform.OS === 'ios') {
    await ScreenCapture.enableAppSwitcherProtectionAsync(0.92);
  }

  return true;
}

export async function disableScreenSecurity(): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }
  const available = await ScreenCapture.isAvailableAsync();
  if (!available) {
    return;
  }

  await ScreenCapture.allowScreenCaptureAsync(SCREEN_CAPTURE_LOCK_KEY);

  if (Platform.OS === 'ios') {
    await ScreenCapture.disableAppSwitcherProtectionAsync();
  }
}

export function subscribeScreenshot(listener: () => void): { remove: () => void } {
  if (Platform.OS === 'web') {
    return { remove: () => {} };
  }
  return ScreenCapture.addScreenshotListener(listener);
}
