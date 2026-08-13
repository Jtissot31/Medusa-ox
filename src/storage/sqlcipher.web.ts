/** Web stub — SQLCipher requires a native binary. Callers fall back to in-memory repos. */
export type EncryptedDb =
  | { ok: true; db: never; schemaVersion: number }
  | { ok: false; reason: 'web' | 'expo-go' | 'error'; message: string };

export async function openEncryptedDb(): Promise<EncryptedDb> {
  return {
    ok: false,
    reason: 'web',
    message: 'SQLCipher n’est pas disponible sur le web.',
  };
}

export async function closeEncryptedDb(_db: never): Promise<void> {
  // no-op
}
