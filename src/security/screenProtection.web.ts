/** Web stub — FLAG_SECURE / expo-screen-capture are native-only. */

export async function enableScreenSecurity(): Promise<boolean> {
  return false;
}

export async function disableScreenSecurity(): Promise<void> {
  // no-op
}

export function subscribeScreenshot(_listener: () => void): { remove: () => void } {
  return { remove: () => {} };
}
