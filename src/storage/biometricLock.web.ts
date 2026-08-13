import { type AppStateStatus } from 'react-native';

export type BiometricCapability = {
  hardware: boolean;
  enrolled: boolean;
  types: never[];
};

/** Re-lock after this long in background / inactive (default 10 min). */
export const BACKGROUND_LOCK_MS = 10 * 60 * 1000;

let sessionUnlocked = false;
let unlockedAt: number | null = null;
const sessionListeners = new Set<() => void>();

export async function getBiometricCapability(): Promise<BiometricCapability> {
  return { hardware: false, enrolled: false, types: [] };
}

export function describeBiometrics(_capability: BiometricCapability): string {
  return 'Aperçu web — pas de biométrie';
}

export function isSessionUnlocked(): boolean {
  return sessionUnlocked;
}

export function getSessionUnlockedAt(): number | null {
  return unlockedAt;
}

export function subscribeVaultSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

function notifySessionListeners(): void {
  for (const listener of sessionListeners) {
    listener();
  }
}

/** Mark vault unlocked for this process (web preview — no biometric gate). */
export function markSessionUnlocked(): void {
  sessionUnlocked = true;
  unlockedAt = Date.now();
  notifySessionListeners();
}

/** Clear in-memory unlock. */
export function lockVaultSession(): void {
  const wasUnlocked = sessionUnlocked;
  sessionUnlocked = false;
  unlockedAt = null;
  if (wasUnlocked) {
    notifySessionListeners();
  }
}

/**
 * Web preview: instant unlock — no LocalAuthentication prompt.
 */
export async function authenticateUnlock(
  _promptMessage = 'Déverrouiller MEDUSA OX',
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (sessionUnlocked) {
    return { ok: true };
  }
  markSessionUnlocked();
  return { ok: true };
}

export async function ensureSessionUnlocked(
  promptMessage = 'Déverrouiller MEDUSA OX',
): Promise<{ ok: true } | { ok: false; error: string }> {
  return authenticateUnlock(promptMessage);
}
