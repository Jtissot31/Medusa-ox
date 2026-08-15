import { type AppStateStatus } from 'react-native';

export type BiometricCapability = {
  hardware: boolean;
  enrolled: boolean;
  types: never[];
};

/** Re-lock after this long in background / inactive (default 10 min). */
export const BACKGROUND_LOCK_MS = 10 * 60 * 1000;

const WEB_UNLOCK_FLAG = 'ox.vault.sessionUnlocked.v1';

let sessionUnlocked = false;
let unlockedAt: number | null = null;
const sessionListeners = new Set<() => void>();

try {
  if (
    typeof sessionStorage !== 'undefined' &&
    sessionStorage.getItem(WEB_UNLOCK_FLAG) === '1'
  ) {
    sessionUnlocked = true;
    unlockedAt = Date.now();
  }
} catch {
  /* private mode */
}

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

function persistWebUnlockFlag(unlocked: boolean): void {
  try {
    if (typeof sessionStorage === 'undefined') {
      return;
    }
    if (unlocked) {
      sessionStorage.setItem(WEB_UNLOCK_FLAG, '1');
    } else {
      sessionStorage.removeItem(WEB_UNLOCK_FLAG);
    }
  } catch {
    /* private mode */
  }
}

/** Mark vault unlocked for this process (web preview — no biometric gate). */
export function markSessionUnlocked(): void {
  sessionUnlocked = true;
  unlockedAt = Date.now();
  persistWebUnlockFlag(true);
  notifySessionListeners();
}

/** Clear in-memory unlock. */
export function lockVaultSession(): void {
  const wasUnlocked = sessionUnlocked;
  sessionUnlocked = false;
  unlockedAt = null;
  persistWebUnlockFlag(false);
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
