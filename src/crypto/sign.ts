import './polyfill';

import * as ed from '@noble/ed25519';

import { bytesToHex, hexToBytes } from './bytes';

/** Sign a message with the identity Ed25519 seed (32 bytes). Returns 64-byte signature. */
export function signEd25519(
  ed25519SecretKey: Uint8Array,
  message: Uint8Array,
): Uint8Array {
  return ed.sign(message, ed25519SecretKey);
}

export function signEd25519Hex(
  ed25519SecretKey: Uint8Array,
  message: Uint8Array,
): string {
  return bytesToHex(signEd25519(ed25519SecretKey, message));
}

export function verifyEd25519(
  ed25519PublicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    return ed.verify(signature, message, ed25519PublicKey);
  } catch {
    return false;
  }
}

export function verifyEd25519Hex(
  ed25519PublicKeyHex: string,
  message: Uint8Array,
  signatureHex: string,
): boolean {
  try {
    return verifyEd25519(
      hexToBytes(ed25519PublicKeyHex),
      message,
      hexToBytes(signatureHex),
    );
  } catch {
    return false;
  }
}
