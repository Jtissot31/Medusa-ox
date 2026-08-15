/**
 * Pure PIN anti-bruteforce policy (no React Native / SecureStore).
 * Used by pinAttemptGuard and unit tests.
 *
 * Lock-auth path: exponential backoff 1s → 2s → 4s → 8s… then kill-switch wipe at 5.
 */

/** Global consecutive failures before EmergencyWipe (lock auth hard kill-switch). */
export const PIN_FAIL_WIPE_AT = 5;

/** Fallback hard cooldown if wipe somehow does not run. */
export const PIN_FAIL_HARD_MS = 24 * 60 * 60_000;

/**
 * @deprecated Soft/med/long lockouts replaced by exponential backoff + wipe@5.
 * Kept as aliases so older imports do not crash; values mirror wipe threshold.
 */
export const PIN_FAIL_SOFT_AT = PIN_FAIL_WIPE_AT;
export const PIN_FAIL_SOFT_MS = 8_000;
export const PIN_FAIL_MED_AT = PIN_FAIL_WIPE_AT;
export const PIN_FAIL_MED_MS = 8_000;
export const PIN_FAIL_LONG_AT = PIN_FAIL_WIPE_AT;
export const PIN_FAIL_LONG_MS = 8_000;

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 60_000;

/** Generic French copy for all auth failures (no PIN vs words oracle). */
export const AUTH_INVALID_FR = 'Authentification invalide';

/**
 * Exponential delay after a failed attempt.
 * failCount is 1-based after this failure: 1→1s, 2→2s, 3→4s, 4→8s, …
 */
export function backoffMsForFailCount(failCount: number): number {
  if (failCount <= 0) {
    return 0;
  }
  const exp = Math.min(failCount - 1, 16);
  return Math.min(BACKOFF_BASE_MS * 2 ** exp, BACKOFF_CAP_MS);
}

/**
 * Lockout deadline after `failCount` failures (from `now`).
 * Before wipe: equals the exponential backoff window.
 * At/after wipe threshold: hard cooldown (wipe should already have fired).
 */
export function lockoutUntilForFailCount(
  failCount: number,
  now: number,
): number {
  if (failCount >= PIN_FAIL_WIPE_AT) {
    return now + PIN_FAIL_HARD_MS;
  }
  const backoff = backoffMsForFailCount(failCount);
  return backoff > 0 ? now + backoff : 0;
}

export function lockoutMessageFr(_lockedUntil: number, _now: number): string {
  return AUTH_INVALID_FR;
}
