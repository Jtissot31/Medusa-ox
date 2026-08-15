/**
 * Reject if `promise` does not settle within `ms`.
 * Clears the timer on settle so short ops do not leak handles.
 *
 * Note: does not cancel underlying work (PBKDF2 / SecureStore keep running).
 * Budgets must be high enough for real-device PIN crypto so a late settle
 * after a false timeout cannot leave a half-applied vault gate.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(message));
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Default budgets for vault / SecureStore paths.
 * New seals use Argon2id (~100–300 ms/slot); legacy v1 may still be 30k/120k PBKDF2.
 * Unlock can touch up to 3 slots — keep headroom so false timeouts cannot leave a half-applied gate.
 */
export const SECURE_STORE_TIMEOUT_MS = 12_000;
/**
 * Gate flag / slot reads only (no KDF). Must exceed a few SecureStore
 * soft-timeouts — parallel slot reads + opts + wrap key on cold Keystore.
 */
export const VAULT_GATE_RECONCILE_TIMEOUT_MS = 45_000;
/** setPrimaryPin / unlockWithPin / word-guard crypto (multi-slot KDF). */
export const PIN_CRYPTO_TIMEOUT_MS = 60_000;
/** SQLCipher open + repo init after auth. */
export const VAULT_UNLOCK_OPEN_TIMEOUT_MS = 60_000;

/** Soft French copy — only for true hang budgets, not normal device crypto. */
export const PIN_CRYPTO_TIMEOUT_MESSAGE =
  'Opération interrompue (délai de sécurité). Réessayez, ou réinitialisez le coffre.';
export const PIN_SETUP_TIMEOUT_MESSAGE =
  'Enregistrement interrompu (délai de sécurité). Réessayez.';
export const VAULT_OPEN_TIMEOUT_MESSAGE =
  'Ouverture interrompue (délai de sécurité). Réessayez.';
/** Shown when gate reconcile times out — never brick on LockScreen forever. */
export const VAULT_CONFIG_READ_MESSAGE =
  'Coffre local temporairement indisponible. Réessayez, ou utilisez « Réinitialiser le coffre ».';
