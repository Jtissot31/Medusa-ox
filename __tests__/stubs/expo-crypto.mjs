/** Minimal stub — CSPRNG via Node crypto for wagon pack tests. */
import { randomBytes } from 'node:crypto';

export async function getRandomBytesAsync(size) {
  return new Uint8Array(randomBytes(size));
}

export default { getRandomBytesAsync };
