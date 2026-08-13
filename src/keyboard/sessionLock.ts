export type SessionLockReason = 'cadence' | 'manual' | 'auth';

type Listener = (reason: SessionLockReason) => void;

let locked = false;
let lastReason: SessionLockReason | null = null;
const listeners = new Set<Listener>();

export function isSessionLocked(): boolean {
  return locked;
}

export function getSessionLockReason(): SessionLockReason | null {
  return lastReason;
}

/** Immediate session lock — used by rubber-ducky / cadence detection. */
export function lockSession(reason: SessionLockReason): void {
  locked = true;
  lastReason = reason;
  for (const listener of listeners) {
    listener(reason);
  }
}

export function clearSessionLock(): void {
  locked = false;
  lastReason = null;
}

export function subscribeSessionLock(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
