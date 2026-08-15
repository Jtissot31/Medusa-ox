/**
 * Pure vault PIN KDF constants (no Expo / SecureStore) — safe for unit tests.
 *
 * ## Params (documented)
 * - Algorithm: Argon2id (`@noble/hashes` argon2idAsync)
 * - m = 4096 KiB (4 MiB), t = 1, p = 1, dkLen = 32
 * - asyncTick = 8 ms cooperative yield (no Worker in Expo Go / RN)
 *
 * Tuned for ~100–300 ms per derivation on mid-range Hermes phones.
 */
export const ARGON2_VAULT_PIN = {
  t: 1,
  m: 4096,
  p: 1,
  dkLen: 32,
  maxmem: 32 * 1024 * 1024,
  asyncTick: 8,
} as const;

/** Slot record version that seals with Argon2id + pepper. */
export const VAULT_SLOT_VERSION_ARGON2 = 2 as const;
/** Legacy PBKDF2 slot version. */
export const VAULT_SLOT_VERSION_PBKDF2 = 1 as const;

/** Legacy seals (no `c` field) — unlock compatibility only. */
export const PBKDF2_ITERATIONS_LEGACY = 120_000;
/** Older “fast” PBKDF2 seals (pre-Argon2id). */
export const PBKDF2_ITERATIONS = 30_000;

export const WRAP_KEY_LEN = 32;

export type Argon2PinParams = {
  t: number;
  m: number;
  p: number;
};

export function pbkdf2IterationsForLegacyRecord(c: number | undefined): number {
  if (
    typeof c === 'number' &&
    Number.isInteger(c) &&
    c >= 10_000 &&
    c <= 1_000_000
  ) {
    return c;
  }
  return PBKDF2_ITERATIONS_LEGACY;
}
