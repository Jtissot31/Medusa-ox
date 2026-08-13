/**
 * MEDUSA OX — security golden rules
 *
 * Encrypted 100% Anonymous Chat Network. Data-only. Zero telecom.
 *
 * 1. ZERO TELECOM — no Twilio, Vonage, SMS, or virtual phone numbers. Ever.
 *    Never store telecom API credentials, routing rules, or server private keys
 *    in this client.
 * 2. Identity is cryptographic only (Ed25519 / X25519) from BIP-39 + Argon2id.
 *    No phone, email, or name at signup. Network id = pubkey fingerprint only.
 * 3. Master private key lives in Secure Enclave / Android Keystore via Expo
 *    SecureStore (biometric-gated). Never plaintext, never logs, never network.
 *    Sensitive input uses the in-app SecureKeyboard + typing-cadence lock.
 * 4. Local DB is SQLCipher (AES-256 page encryption). The wrapping key lives
 *    only in SecureStore. Application-layer AES-256-GCM may wrap payloads later.
 * 5. Screen surface is hostile: FLAG_SECURE (Android), iOS capture detection,
 *    App Switcher blur. Assume spyware and screen recording.
 * 6. Onion 3-hop / P2P is Phase 4. Do not leak metadata to a single server hop.
 * 7. Invites are capability URLs + QR (high-entropy token). No SMS. Group crypto
 *    uses Sender Keys; 1-on-1 uses X25519 ECDH. Store material in SQLCipher only.
 */

export const APP_ID = 'ox.medusa.app';
export const SCREEN_CAPTURE_LOCK_KEY = 'medusa-ox';
