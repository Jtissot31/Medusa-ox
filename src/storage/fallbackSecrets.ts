/**
 * Process-local secrets when SecureStore is unavailable (web / Node tests).
 * Tests swap the active map to simulate two devices in one process.
 */
const defaultStore = new Map<string, string>();
let activeStore: Map<string, string> = defaultStore;

export function getFallbackSecret(key: string): string | null {
  return activeStore.get(key) ?? null;
}

export function setFallbackSecret(key: string, value: string): void {
  activeStore.set(key, value);
}

export function deleteFallbackSecret(key: string): void {
  activeStore.delete(key);
}

/** Isolate PQ session storage per simulated device. Pass null to restore the default map. */
export function installFallbackSecretStore(
  store: Map<string, string> | null,
): void {
  activeStore = store ?? defaultStore;
}

export function resetFallbackSecretStore(): void {
  defaultStore.clear();
  activeStore = defaultStore;
}
