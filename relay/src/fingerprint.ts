/** Normalize app fingerprints (`ox:<hex>` or bare hex) to relay mailbox keys. */
export function normalizeRelayFingerprint(fingerprint: string): string | null {
  const bare = fingerprint.trim().toLowerCase().replace(/^ox:/, '');
  if (!/^[0-9a-f]{64}$/.test(bare)) {
    return null;
  }
  return bare;
}
