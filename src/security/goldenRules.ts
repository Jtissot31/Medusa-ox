/**
 * MEDUSA OX — security golden rules
 *
 * Encrypted chat network. Data-only. Zero telecom.
 *
 * 1. ZERO TELECOM — no Twilio, Vonage, SMS, or virtual phone numbers. Ever.
 *    Never store telecom API credentials, routing rules, or server private keys
 *    in this client.
 * 2. Identity is cryptographic only (Ed25519 / X25519) from BIP-39 + Argon2id.
 *    No phone, email, or name at signup. Network id = pubkey fingerprint only.
 * 3. Master private key lives in Secure Enclave / Android Keystore via Expo
 *    SecureStore (biometric-gated). Never plaintext, never logs, never network.
 *    Sensitive input uses the in-app SecureKeyboard + typing-cadence lock.
 * 4. Local DB targets SQLCipher (AES-256 page encryption) when the native
 *    binary enables it (`useSQLCipher`). The wrapping key lives only in
 *    SecureStore. Application-layer AES-256-GCM wraps payloads (DM, media, wagons).
 * 5. Screen surface is hostile: FLAG_SECURE (Android), iOS capture detection,
 *    App Switcher blur. Assume spyware and screen recording.
 * 6. Onion 3-hop is live over the monorepo WebSocket relay (in-process unwrap —
 *    not Tor). Do not treat a single relay hop as anonymity.
 * 7. Invites are capability URLs + QR (high-entropy token). No SMS.
 *    Groups use Sender Keys. Established 1-on-1 DMs use hybrid PQ Double Ratchet
 *    (X25519 + ML-KEM-768) via messaging.ts / pqDmSession. Classic X25519 ECDH
 *    + dmCrypto remains the migration fallback until both peers exchange
 *    hybrid session_init. Store material in SecureStore / SQLCipher only.
 */

export const APP_ID = 'ox.medusa.app';
export const SCREEN_CAPTURE_LOCK_KEY = 'medusa-ox';
