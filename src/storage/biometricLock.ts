import * as LocalAuthentication from 'expo-local-authentication';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { isDefenseFeatureEnabled } from '../security/defenseToggle';

export type BiometricCapability = {
  hardware: boolean;
  enrolled: boolean;
  types: LocalAuthentication.AuthenticationType[];
};

/** Re-lock after this long in background / inactive (default 10 min). */
export const BACKGROUND_LOCK_MS = 10 * 60 * 1000;

let sessionUnlocked = false;
let unlockedAt: number | null = null;
let backgroundedAt: number | null = null;
let appStateSub: { remove: () => void } | null = null;
let unlockInFlight: Promise<{ ok: true } | { ok: false; error: string }> | null =
  null;

const sessionListeners = new Set<() => void>();

export async function getBiometricCapability(): Promise<BiometricCapability> {
  if (Platform.OS === 'web') {
    return { hardware: false, enrolled: false, types: [] };
  }
  const hardware = await LocalAuthentication.hasHardwareAsync();
  const enrolled = hardware ? await LocalAuthentication.isEnrolledAsync() : false;
  const types = hardware ? await LocalAuthentication.supportedAuthenticationTypesAsync() : [];
  return { hardware, enrolled, types };
}

export function describeBiometrics(capability: BiometricCapability): string {
  if (Platform.OS === 'web') {
    return 'Biométrie indisponible sur le web';
  }
  if (!capability.hardware) {
    return 'Aucun capteur biométrique — code appareil si disponible';
  }
  if (!capability.enrolled) {
    return 'Biométrie non configurée — code appareil si disponible';
  }
  const labels = capability.types.map((type) => {
    switch (type) {
      case LocalAuthentication.AuthenticationType.FINGERPRINT:
        return 'empreinte';
      case LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION:
        return 'Face ID';
      case LocalAuthentication.AuthenticationType.IRIS:
        return 'iris';
      default:
        return 'biométrie';
    }
  });
  return labels.length > 0 ? labels.join(', ') : 'biométrie';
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

function ensureAppStateWatch(): void {
  if (appStateSub || Platform.OS === 'web') {
    return;
  }
  appStateSub = AppState.addEventListener('change', onAppStateChange);
}

function onAppStateChange(next: AppStateStatus): void {
  if (next === 'background' || next === 'inactive') {
    if (backgroundedAt == null) {
      backgroundedAt = Date.now();
    }
    return;
  }
  if (next === 'active') {
    const leftAt = backgroundedAt;
    backgroundedAt = null;
    if (
      sessionUnlocked &&
      leftAt != null &&
      Date.now() - leftAt >= BACKGROUND_LOCK_MS &&
      isDefenseFeatureEnabled('auto-lock')
    ) {
      lockVaultSession();
    }
  }
}

/** Mark vault unlocked for this process (after successful biometric). */
export function markSessionUnlocked(): void {
  sessionUnlocked = true;
  unlockedAt = Date.now();
  backgroundedAt = null;
  ensureAppStateWatch();
  notifySessionListeners();
}

/** Clear in-memory unlock (explicit lock, cadence, or background timeout). */
export function lockVaultSession(): void {
  const wasUnlocked = sessionUnlocked;
  sessionUnlocked = false;
  unlockedAt = null;
  backgroundedAt = null;
  if (wasUnlocked) {
    notifySessionListeners();
  }
}

function mapAuthError(raw: string | undefined): string {
  const code = (raw ?? '').toLowerCase();
  if (
    code.includes('cancel') ||
    code.includes('user_cancel') ||
    code.includes('system_cancel') ||
    code.includes('app_cancel')
  ) {
    return 'Authentification annulée';
  }
  if (code.includes('lockout') || code.includes('too many')) {
    return 'Trop de tentatives — réessayez plus tard';
  }
  if (code.includes('not_enrolled') || code.includes('passcode')) {
    return 'Biométrie ou code appareil indisponible';
  }
  if (code.includes('not_available') || code.includes('hardware')) {
    return 'Authentification indisponible sur cet appareil';
  }
  return 'Authentification refusée';
}

/**
 * Unlock gate before reading vault material. Uses biometrics when enrolled,
 * otherwise device PIN / pattern / passcode. Dedupes concurrent prompts.
 */
export async function authenticateUnlock(
  promptMessage = 'Déverrouiller MEDUSA OX',
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (Platform.OS === 'web') {
    return {
      ok: false,
      error: 'Authentification indisponible sur le web. Utilisez iOS ou Android.',
    };
  }

  if (sessionUnlocked) {
    return { ok: true };
  }

  if (unlockInFlight) {
    return unlockInFlight;
  }

  unlockInFlight = (async () => {
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage,
        cancelLabel: 'Annuler',
        disableDeviceFallback: false,
        requireConfirmation: false,
      });

      if (result.success) {
        markSessionUnlocked();
        return { ok: true as const };
      }

      const raw =
        'error' in result && typeof result.error === 'string'
          ? result.error
          : undefined;
      return { ok: false as const, error: mapAuthError(raw) };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false as const, error: mapAuthError(msg) };
    } finally {
      unlockInFlight = null;
    }
  })();

  return unlockInFlight;
}

/**
 * Ensure an active vault session. No prompt if already unlocked.
 * Short AppState flickers do not clear the session (see BACKGROUND_LOCK_MS).
 */
export async function ensureSessionUnlocked(
  promptMessage = 'Déverrouiller MEDUSA OX',
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (sessionUnlocked) {
    return { ok: true };
  }
  return authenticateUnlock(promptMessage);
}
