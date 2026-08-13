import { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';

/**
 * Android system / nav-bar Back. No-op on iOS and web (BackHandler is Android-only).
 * Return `true` from `onBackPress` to consume the event and prevent app exit.
 */
export function useAndroidBackHandler(
  onBackPress: () => boolean,
  enabled = true,
): void {
  const onBackPressRef = useRef(onBackPress);
  onBackPressRef.current = onBackPress;

  useEffect(() => {
    if (Platform.OS !== 'android' || !enabled) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () =>
      onBackPressRef.current(),
    );
    return () => sub.remove();
  }, [enabled]);
}
