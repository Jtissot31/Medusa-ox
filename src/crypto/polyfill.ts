/**
 * Wire @noble/ed25519 synchronous SHA-512 for React Native / Hermes.
 * Import once before any Ed25519 sync call. getRandomValues is polyfilled in index.ts.
 */
import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';

ed.hashes.sha512 = sha512;
ed.hashes.sha512Async = (message: Uint8Array) => Promise.resolve(sha512(message));
