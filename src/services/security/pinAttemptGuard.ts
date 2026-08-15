/**
 * PIN anti-bruteforce — persisted fail counter, exponential backoff, kill-switch wipe@5.
 *
 * Honest limits: slows in-app / online guessing. Does not stop offline attack on a
 * rooted device with extracted SecureStore / ciphertext.
 */
import {
  deleteSecretQuiet,
  getSecretQuiet,
  setSecret,
} from '../../storage/secureStore';
import {
  backoffMsForFailCount,
  lockoutMessageFr,
  lockoutUntilForFailCount,
  PIN_FAIL_WIPE_AT,
} from './pinAttemptPolicy';

export {
  AUTH_INVALID_FR,
  backoffMsForFailCount,
  lockoutUntilForFailCount,
  PIN_FAIL_HARD_MS,
  PIN_FAIL_LONG_AT,
  PIN_FAIL_LONG_MS,
  PIN_FAIL_MED_AT,
  PIN_FAIL_MED_MS,
  PIN_FAIL_SOFT_AT,
  PIN_FAIL_SOFT_MS,
  PIN_FAIL_WIPE_AT,
} from './pinAttemptPolicy';

const ATTEMPTS_KEY = 'ox.vault.pin.attempts.v1';

export type PinAttemptState = {
  failCount: number;
  /** Epoch ms when lockout ends; 0 if none. */
  lockedUntil: number;
};

export type PinLockCheck =
  | { ok: true }
  | { ok: false; error: string; lockedUntil: number; failCount: number };

export type PinFailureResult = {
  state: PinAttemptState;
  /** Caller should run EmergencyWipe when true. */
  shouldWipe: boolean;
  /** Delay already applied inside recordPinFailure when sleep=true. */
  backoffMs: number;
};

const DEFAULT_STATE: PinAttemptState = { failCount: 0, lockedUntil: 0 };

function parseState(raw: string | null): PinAttemptState {
  if (!raw) {
    return { ...DEFAULT_STATE };
  }
  try {
    const p = JSON.parse(raw) as Partial<PinAttemptState>;
    return {
      failCount:
        typeof p.failCount === 'number' && p.failCount >= 0
          ? Math.floor(p.failCount)
          : 0,
      lockedUntil:
        typeof p.lockedUntil === 'number' && p.lockedUntil >= 0
          ? Math.floor(p.lockedUntil)
          : 0,
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

async function persistState(state: PinAttemptState): Promise<void> {
  try {
    await setSecret(ATTEMPTS_KEY, JSON.stringify(state));
  } catch {
    // Memory-only degradation if SecureStore fails.
  }
}

let memoryFallback: PinAttemptState | null = null;

export async function loadPinAttemptState(): Promise<PinAttemptState> {
  try {
    const raw = await getSecretQuiet(ATTEMPTS_KEY);
    if (raw) {
      const state = parseState(raw);
      memoryFallback = state;
      return state;
    }
  } catch {
    // fall through
  }
  if (memoryFallback) {
    return { ...memoryFallback };
  }
  return { ...DEFAULT_STATE };
}

export async function clearPinAttempts(): Promise<void> {
  memoryFallback = { ...DEFAULT_STATE };
  await deleteSecretQuiet(ATTEMPTS_KEY);
}

/**
 * If currently locked out, refuse unlock (do not verify PIN — no timing oracle).
 */
export async function checkPinLockout(
  now: number = Date.now(),
): Promise<PinLockCheck> {
  const state = await loadPinAttemptState();
  if (state.lockedUntil > now) {
    return {
      ok: false,
      error: lockoutMessageFr(state.lockedUntil, now),
      lockedUntil: state.lockedUntil,
      failCount: state.failCount,
    };
  }
  return { ok: true };
}

/**
 * Record a failed unlock attempt. Optionally sleep the exponential backoff.
 * Sets shouldWipe when failCount reaches wipe threshold (lock auth hardcodes wipe@5).
 */
export async function recordPinFailure(opts?: {
  sleep?: boolean;
  now?: number;
}): Promise<PinFailureResult> {
  const now = opts?.now ?? Date.now();
  const sleep = opts?.sleep !== false;
  const prev = await loadPinAttemptState();
  const failCount = prev.failCount + 1;
  const lockedUntil = Math.max(
    prev.lockedUntil > now ? prev.lockedUntil : 0,
    lockoutUntilForFailCount(failCount, now),
  );
  const state: PinAttemptState = { failCount, lockedUntil };
  memoryFallback = state;
  await persistState(state);

  const backoffMs = backoffMsForFailCount(failCount);
  if (sleep && backoffMs > 0) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, backoffMs);
    });
  }

  return {
    state,
    shouldWipe: failCount >= PIN_FAIL_WIPE_AT,
    backoffMs,
  };
}

/** Public status for LockScreen countdown. */
export async function getPinLockStatus(
  now: number = Date.now(),
): Promise<{
  failCount: number;
  lockedUntil: number;
  locked: boolean;
  message: string | null;
}> {
  const state = await loadPinAttemptState();
  const locked = state.lockedUntil > now;
  return {
    failCount: state.failCount,
    lockedUntil: state.lockedUntil,
    locked,
    message: locked ? lockoutMessageFr(state.lockedUntil, now) : null,
  };
}

/** Best-effort clear during emergency wipe. */
export async function wipePinAttemptState(): Promise<void> {
  memoryFallback = null;
  await deleteSecretQuiet(ATTEMPTS_KEY);
}
