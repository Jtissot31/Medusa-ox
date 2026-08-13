# MEDUSA OX

**Encrypted anonymous messaging — 100% data, zero telecom.**

MEDUSA OX is a data-only messenger (no SMS / OTP / Twilio) built with **Expo SDK 54** and a local **Fastify WebSocket relay**. Messages and media are end-to-end encrypted so a network observer or a curious relay operator without your keys cannot read plaintext content.

> **Honest scope:** This is **not** the Signal Protocol, **not** Tor Browser, and **not** 100% anonymity. Metadata, timing, sizes, and fingerprints remain observable. See [Security limitations](#security-limitations) and [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md).

*FR — Messagerie chiffrée anonyme (data only). Inventaire crypto / leurre ci-dessous : claims alignés sur le code, pas Signal Protocol ni Tor Browser.*

**Repo:** [github.com/Jtissot31/Medusa-ox](https://github.com/Jtissot31/Medusa-ox)

---

## Features overview

| Area | What you get |
|------|----------------|
| **Identity** | BIP-39 mnemonic → Argon2id → Ed25519 (+ derived X25519); network id `ox:` + SHA-256 |
| **Messaging** | E2EE DMs (AES-256-GCM) · group Sender Keys · friend handshake gates |
| **Transport** | Custom 3-hop onion over WebSocket · optional Tor via Orbot/SOCKS · Train & Wagons padding |
| **Media** | OXMEDIA hermetic pipeline (strip metadata → chunk AES-GCM → E2EE envelope) |
| **Calls** | E2EE signaling + WebRTC media (DTLS-SRTP); TURN relay-only (no STUN/P2P) |
| **Local vault** | SQLCipher + SecureStore (native prebuild) · Primary / Decoy / Duress PINs |
| **UI defenses** | Hold-to-reveal · FLAG_SECURE (native) · optional shake-to-wipe |
| **Discovery** | Blind-index contact aliases (SHA-256) — relay does not store plaintext aliases |

In-app inventory (FR, dual mode *web/Expo Go* ↔ *native prebuild*): **Protocoles** → `SecurityProtocolsScreen`.

---

## Cryptography & protocols used

All items below are **implemented in this repo**. Source of truth: code paths + [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) + Protocoles UI.

### Identity & key derivation

| Mechanism | Detail | Main paths |
|-----------|--------|------------|
| **BIP-39** | 12-word English mnemonic (~128-bit entropy) | `src/crypto/mnemonic.ts` |
| **Argon2id** | t=2, m=16 MiB, p=1, dkLen=32; salt `MEDUSA-OX-IDENTITY-v1` | `src/crypto/keygen.ts` |
| **Ed25519** | Identity seed = Argon2 output; signatures (QR tokens, etc.) | `src/crypto/keygen.ts`, `sign.ts` |
| **X25519** | Montgomery form of Ed25519 seed for ECDH | `src/crypto/keygen.ts` |
| **Network fingerprint** | `ox:` + SHA-256(Ed25519 public key) | `src/crypto/fingerprint.ts` |
| **SecureStore** | Native: Keychain/Keystore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). Web: localStorage | `src/storage/secureStore.ts` |

### Messaging E2EE

| Mechanism | Detail | Main paths |
|-----------|--------|------------|
| **DM root** | X25519 ECDH → HKDF-SHA256 (`MEDUSA-OX-DM-ROOT-v1`) | `src/groups/senderKeys.ts` |
| **Session key epochs** | HKDF(root, `epoch:N`, `MEDUSA-OX-DM-EPOCH-v1`); previous epochs kept in a local keyring (~64) — **weak PFS**, not Double Ratchet | `senderKeys.ts`, `src/services/security/keyRotation.ts` |
| **AES-256-GCM** | Message bodies; random 12-byte nonce for DMs | `src/network/dmCrypto.ts` |
| **Sender Keys (groups)** | Per-member HMAC-SHA256 chain → message key; AES-GCM (Signal-*style* Sender Keys, **not** full Signal Protocol) | `src/groups/senderKeys.ts` |
| **Friend handshake** | Onion + blind mailbox; accept exchanges keys and opens DM root; DMs/calls gated until “friends” | `src/services/handshakeSignaling.ts`, `src/friends/*` |

### Transport & obfuscation

| Mechanism | Detail | Main paths |
|-----------|--------|------------|
| **Custom onion (3-hop)** | Entry → middle → exit over WebSocket. Each layer: ephemeral X25519 + HKDF `MEDUSA-OX-ONION-v1` + AES-GCM. **≠ Tor.** Dev often unwraps all hops **in one process** with deterministic relay seeds | `src/network/onion.ts`, `circuit.ts`; `relay/src/*` |
| **Tor (optional)** | When Orbot / native SOCKS (9050/9150) is available via `modules/tor-proxy`; otherwise **stub / LAN fallback** + custom onion. Not Tor Browser | `modules/tor-proxy`, Profile → Activer Tor (Orbot) |
| **Train & Wagons** | Foreground metronome ~500 ms; fixed **2048-byte** AES-GCM envelopes. Real wagon = header + payload + padding; dummy wagon = crypto-random padding (no disk write). Background ~45 s / suspended. Outer wagon crypto **does not replace** message E2EE | `src/network/ObfuscatedTransport.ts`, `websocket.ts` |
| **Blind-index aliases** | `SHA-256(pepper ‖ 0x00 ‖ alias)` with public pepper `MEDUSA-OX-ALIAS-BLIND-v1` | `src/services/contactService.ts` |

### Media & calls

| Mechanism | Detail | Main paths |
|-----------|--------|------------|
| **OXMEDIA hermetic pipeline** | Strip metadata → chunk AES-GCM → opaque blob → `OXMEDIA:2:` envelope (keys only) inside chat E2EE. Decrypt in RAM. Video/DOCX strip is **best-effort** (no ffmpeg) | `src/services/media/hermeticPipeline.ts`, `hermeticMediaMessage.ts`, `metadataStripper.ts` |
| **Call signaling** | AES-GCM under DM root | `src/services/callSignaling.ts` |
| **WebRTC media** | DTLS-SRTP; **TURN relay-only** (no STUN/P2P). Expo Go: signaling only (no `react-native-webrtc`) | `webrtcService.ts`, `turnConfig.ts` |

### Local storage & vault wrap

| Mechanism | Detail | Main paths |
|-----------|--------|------------|
| **SQLCipher** | `expo-sqlite` + `useSQLCipher`; 256-bit wrap key. **Refused** on web / Expo Go → in-memory Maps | `src/storage/sqlcipher.ts`, `src/services/database/dbManager.ts` |
| **Vault PIN wrap** | PIN → PBKDF2-SHA256 (~120k) → AES-GCM wrap; three opaque SecureStore slots | `src/services/security/securityVault.ts` |
| **Biometric / session lock** | `expo-local-authentication` gate (native); not Secure Enclave on every read | `src/storage/biometricLock.ts` |
| **Screen protection** | `expo-screen-capture` FLAG_SECURE / iOS capture shield (native); hold-to-reveal in chat | `src/security/screenProtection.ts` |

### Explicitly **not** claimed

- Signal Protocol / X3DH / Double Ratchet / Signed PreKeys  
- Full Tor network / Tor Browser / multi-operator anonymity by default  
- Strong per-message forward secrecy  
- Absolute anonymity or immunity to OS compromise / memory forensics  

---

## Leurre / duress / plausible deniability

Designed for **light coercion** scenarios (native + SQLCipher). Not a guarantee against a sophisticated forensic lab or malware.

| Protocol | Behavior | Paths |
|----------|----------|-------|
| **Primary PIN** | Unlocks the real SQLCipher DB + real identity / wrap key | `securityVault.ts` |
| **Decoy PIN (leurre)** | Unlocks a **separate** SQLCipher database and ephemeral decoy identity seed; UI looks normal | `securityVault.ts`, `dbManager.ts` |
| **Duress PIN (contrainte)** | Slot holds **no** DB key — match runs **emergency purge** | `securityVault.ts` → `executeDuressPurge` |
| **Separate decoy DB** | Zero cross-references with the primary vault profile | `src/services/database/dbManager.ts` |
| **Fake seeded conversations** | First decoy open seeds 2–3 harmless chats (notes / market / tips-style peers) | `seedDecoyContentIfNeeded` in `dbManager.ts` |
| **Shake-to-wipe** | Opt-in accelerometer on lock screen → duress purge (native / Expo Go if sensors; **not** web) | `LockScreen.tsx`, vault options |
| **Emergency purge** | Disconnect relay, clear circuits, destroy vault DBs, wipe wrap keys / identity / SecureStore slots, clear memory stores; optional `BackHandler.exitApp()` | `executeDuressPurge` |

PIN slots are stored under **opaque** SecureStore keys (`ox.vault.slot.a/b/c.v1`) so labels do not advertise primary/decoy/duress. Unlock tries slots in a roughly constant-time fashion.

**Platform note:** Without SQLCipher (web / Expo Go), decoy DB and wipe guarantees are **degraded / limited**. Full leurre stack expects a **native prebuild** (`npx expo prebuild` + `expo run:android|ios`).

---

## Security limitations

| Topic | Reality in this codebase |
|-------|---------------------------|
| **E2EE content** | Real AES-GCM for messages/media vs passive network & keyless relay |
| **Onion ≠ Tor** | Custom 3-hop WS; often single-process in dev; deterministic public hop seeds in relay code |
| **PFS** | Weak — DM root tied to long-term identity + retained epoch keyring |
| **Web / Expo Go** | No SQLCipher; web SecureStore = localStorage; Expo Go: no native WebRTC media |
| **Mailbox subscribe** | By fingerprint without Ed25519 ownership proof (metadata/timing observable) |
| **Moderation reports** | Relay may receive plaintext `messageBody` on that path |
| **Out of scope** | Memory forensics on unlocked device, malware/root, global traffic correlation, external cameras |

Platform matrix (summary):

| Control | Web | Expo Go | Native prebuild |
|---------|-----|---------|-----------------|
| Message E2EE | Yes | Yes | Yes |
| Onion 3-hop WS | Yes | Yes | Yes |
| SQLCipher | No → memory | No → memory | Yes |
| SecureStore HW | No (localStorage) | Yes | Yes |
| FLAG_SECURE | No | Partial | Yes |
| Shake-to-wipe | No | Possible | Yes (opt-in) |
| Decoy / duress vault | Degraded | Limited | Primary / decoy / duress |
| WebRTC media | Browser OK | Signaling only | Yes |

---

## Tech stack

| Layer | Stack |
|-------|--------|
| App | Expo SDK **54**, React Native, TypeScript, React 19 |
| Crypto | `@noble/curves`, `@noble/ciphers`, `@noble/hashes`, `@scure/bip39`, `expo-crypto` |
| Storage | `expo-sqlite` (SQLCipher), `expo-secure-store`, SecureStore wrappers |
| Network | Custom WS client · onion · Train & Wagons · optional `tor-proxy` (Orbot) |
| Relay | Node **Fastify** + `@fastify/websocket` (`relay/`) |
| Calls | `react-native-webrtc` (native) · TURN relay-only |
| UI | Dark premium theme · Lucide icons · Protocoles / sécurité screens |

---

## Quick start

### 1. Relay (terminal A)

```bash
npm run relay:install
npm run relay:start
```

Listens on `0.0.0.0:8787` (`/ws`). Startup prints the LAN URL for devices.

- **Web / simulator:** `ws://localhost:8787/ws` (auto)
- **Phone:** packager LAN IP, or set `expo.extra.relayWsUrl` in `app.json` (e.g. `ws://192.168.1.171:8787/ws`)

### 2. App — Metro (terminal B)

```bash
npm install
npm run typecheck   # optional
npx expo start -c   # Expo Go: npm run start:go
# Dev client (recommended for SQLCipher / WebRTC):
npm run start:dev
```

### 3. Android native / Galaxy S25 (recommended hardened profile)

```powershell
# From repo root — set JAVA_HOME + Android SDK for the session:
. .\scripts\android-env.ps1

npm run relay:start          # other terminal
npm run start:dev
npm run android              # or: npx expo run:android
# First time / after plugin changes:
npm run prebuild:android
```

USB reverse (Metro + relay + TURN):

```bash
npm run adb:reverse
```

Full Windows + S25 Ultra runbook: [`docs/DEV_CLIENT_ANDROID_S25.md`](docs/DEV_CLIENT_ANDROID_S25.md).

### 4. iOS (macOS)

```bash
npx expo prebuild
npx expo run:ios
```

### Calls / TURN

Without a working TURN server, signaling can succeed while media fails (`iceTransportPolicy: relay`). See `app.json` → `expo.extra` TURN flags; replace demo credentials for production.

---

## Documentation

| Doc | Purpose |
|-----|---------|
| [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) | Threat model, code inventory, gaps, P0–P2 hardening roadmap |
| [`docs/DEV_CLIENT_ANDROID_S25.md`](docs/DEV_CLIENT_ANDROID_S25.md) | Android Studio / JAVA_HOME / Galaxy S25 Ultra development build |
| [`modules/tor-proxy/README.md`](modules/tor-proxy/README.md) | Orbot detection & SOCKS probe (does **not** embed libtor) |
| In-app **Protocoles** | Dual-mode honest inventory (`src/screens/SecurityProtocolsScreen.tsx`) |

---

## Project layout (high level)

```
src/crypto/           Identity, fingerprints, signing
src/network/          Onion, circuit, WS, Train & Wagons, Tor facade
src/groups/           Sender Keys / DM roots & epochs
src/services/security Vault PIN, key rotation, media validation
src/services/media/   OXMEDIA hermetic pipeline
src/services/database SQLCipher vault manager + decoy seed
src/storage/          SecureStore, SQLCipher open/refuse
src/screens/          Chat, vault, Protocoles, security settings
relay/                Fastify WS relay + onion unwrap + mailbox
modules/tor-proxy/    Orbot / SOCKS assist (optional)
docs/                 Security brief + Android runbook
scripts/android-env.ps1
```

---

## License

See [`LICENSE`](LICENSE) in the repository. Confirm/update the copyright holder before publishing a public release if the file still reflects an upstream Expo template.

---

*Claims in this README are intended to match the audited codebase. If behavior changes, update this file and the Protocoles screen together.*
