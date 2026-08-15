import { lockSession } from './sessionLock';

/**
 * Physiological human keystroke floor (ms). Sustained intervals below this
 * match USB rubber-ducky / injection speeds, not deliberate finger typing.
 * Softened so fast human taps on the virtual keyboard / numpad are not dropped.
 */
export const MIN_HUMAN_INTER_KEY_MS = 18;

/** Consecutive superhuman intervals before hard lock. */
export const SUPERHUMAN_STREAK_LIMIT = 20;

/** Keys pressed inside this window with avg IKI below threshold → lock. */
export const BURST_WINDOW_MS = 320;
export const BURST_KEY_LIMIT = 22;

export type CadenceSample = {
  accepted: boolean;
  locked: boolean;
  reason?: 'streak' | 'burst';
};

/**
 * Stateful typing-cadence detector. Call `recordKeystroke` on every virtual key.
 * On anomaly: locks the session immediately via `lockSession('cadence')`.
 */
export class CadenceGuard {
  private lastAt: number | null = null;
  private streak = 0;
  private burstStart: number | null = null;
  private burstCount = 0;
  private locked = false;

  reset(): void {
    this.lastAt = null;
    this.streak = 0;
    this.burstStart = null;
    this.burstCount = 0;
    this.locked = false;
  }

  recordKeystroke(now = Date.now()): CadenceSample {
    if (this.locked) {
      return { accepted: false, locked: true };
    }

    if (this.lastAt === null) {
      this.lastAt = now;
      this.burstStart = now;
      this.burstCount = 1;
      return { accepted: true, locked: false };
    }

    const iki = now - this.lastAt;
    this.lastAt = now;

    if (iki < MIN_HUMAN_INTER_KEY_MS) {
      this.streak += 1;
    } else {
      this.streak = 0;
    }

    if (this.burstStart === null || now - this.burstStart > BURST_WINDOW_MS) {
      this.burstStart = now;
      this.burstCount = 1;
    } else {
      this.burstCount += 1;
    }

    if (this.streak >= SUPERHUMAN_STREAK_LIMIT) {
      return this.trip('streak');
    }

    if (
      this.burstCount >= BURST_KEY_LIMIT &&
      this.burstStart !== null &&
      now - this.burstStart < BURST_WINDOW_MS
    ) {
      return this.trip('burst');
    }

    return { accepted: true, locked: false };
  }

  private trip(reason: 'streak' | 'burst'): CadenceSample {
    this.locked = true;
    lockSession('cadence');
    return { accepted: false, locked: true, reason };
  }
}
