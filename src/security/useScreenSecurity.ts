import { useEffect, useState } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import {
  disableScreenSecurity,
  enableScreenSecurity,
  subscribeScreenshot,
} from './screenProtection';

export type ScreenSecurityState = {
  nativeReady: boolean;
  appSwitcherMasked: boolean;
  screenshotPulse: boolean;
};

const WEB_SECURITY: ScreenSecurityState = {
  nativeReady: false,
  appSwitcherMasked: false,
  screenshotPulse: false,
};

/**
 * Enables FLAG_SECURE / iOS capture shield for the lifetime of the host,
 * plus a JS mask when the app is not active (App Switcher / background).
 * Skipped entirely on web so no overlay or native module blocks the UI.
 */
export function useScreenSecurity(): ScreenSecurityState {
  const isWeb = Platform.OS === 'web';
  const [nativeReady, setNativeReady] = useState(false);
  const [appSwitcherMasked, setAppSwitcherMasked] = useState(
    !isWeb && AppState.currentState !== 'active',
  );
  const [screenshotPulse, setScreenshotPulse] = useState(false);

  useEffect(() => {
    if (isWeb) {
      return;
    }

    let cancelled = false;
    let screenshotSub: { remove: () => void } | undefined;

    void (async () => {
      const ok = await enableScreenSecurity();
      if (cancelled) {
        return;
      }
      setNativeReady(ok);
      screenshotSub = subscribeScreenshot(() => {
        setScreenshotPulse(true);
        setTimeout(() => setScreenshotPulse(false), 4000);
      });
    })();

    const appSub = AppState.addEventListener('change', (next: AppStateStatus) => {
      setAppSwitcherMasked(next !== 'active');
    });

    return () => {
      cancelled = true;
      screenshotSub?.remove();
      appSub.remove();
      void disableScreenSecurity();
    };
  }, [isWeb]);

  if (isWeb) {
    return WEB_SECURITY;
  }

  return { nativeReady, appSwitcherMasked, screenshotPulse };
}
