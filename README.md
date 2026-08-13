# MEDUSA OX

> **FR (resume)** — Messagerie **chiffree** (data only, sans SMS). Crypto E2EE + onion + leurres (PIN primaire / decoy / contrainte). Ce n’est **pas** Signal Protocol ni Tor Browser. Detail ci-dessous en anglais, organise pour lire vite.

**Encrypted messaging over data — no SMS / OTP.** Built with Expo SDK 54 and a local Fastify WebSocket relay. Content is end-to-end encrypted so a network observer (or a relay without your keys) cannot read plaintext.

**Repo:** [github.com/Jtissot31/Medusa-ox](https://github.com/Jtissot31/Medusa-ox)

---

## Table of contents

1. [What it is](#what-it-is)
2. [Features](#features)
3. [Encryption & protocols](#encryption--protocols)
4. [Leurre / duress / deniability](#leurre--duress--deniability)
5. [What it is NOT](#what-it-is-not)
6. [Web vs Expo Go vs Native](#web-vs-expo-go-vs-native)
7. [Quick start](#quick-start)
8. [Documentation](#documentation)
9. [Project layout](#project-layout)

---

## What it is

MEDUSA OX is a **private messenger** for people who want:

- End-to-end encrypted chats and media
- Optional traffic obfuscation (onion hops + padding)
- A **vault** with primary / decoy / duress PINs (on native builds)

You create an identity from a BIP-39 mnemonic. Messages go through a WebSocket relay; the app encrypts before sending. On a **native prebuild**, the local database is SQLCipher-protected and can open a separate "decoy" world under a second PIN.

---

## Features

- **E2EE DMs & groups** — AES-256-GCM; group Sender Keys
- **Identity** — BIP-39 to Argon2id to Ed25519 / X25519; network id `ox:` + fingerprint
- **Transport** — Custom 3-hop onion over WebSocket; optional Tor (Orbot); Train & Wagons padding
- **Media** — OXMEDIA pipeline (strip metadata, chunk encrypt, E2EE envelope)
- **Calls** — Encrypted signaling + WebRTC (TURN relay-only on native)
- **Vault** — SQLCipher + SecureStore; Primary / Decoy / Duress PINs
- **UI defenses** — Hold-to-reveal; FLAG_SECURE (native); optional shake-to-wipe
- **Contacts** — Blind-index aliases (relay never stores plaintext aliases)

In-app inventory (FR, honest dual mode): **Protocoles** screen (`SecurityProtocolsScreen`).

---

## Encryption & protocols

Simple view first, then a bit of tech. Everything listed is **implemented in this repo**.

| Name | What it does (plain) | Technical detail |
|------|----------------------|------------------|
| **BIP-39** | Your recovery phrase (12 words) | ~128-bit entropy to seed material |
| **Argon2id** | Hardens the phrase into a key | t=2, m=16 MiB, p=1, dkLen=32; salt `MEDUSA-OX-IDENTITY-v1` |
| **Ed25519** | Signs / proves identity | Identity seed = Argon2 output |
| **X25519** | Shared secrets for encryption | ECDH from Ed25519 seed (Montgomery form) |
| **Network id** | Public handle on the network | `ox:` + SHA-256(Ed25519 public key) |
| **AES-256-GCM** | Encrypts message bodies | Random 12-byte nonce for DMs |
| **DM root + epochs** | Per-friend chat keys; rotate over time | X25519 ECDH then HKDF; epochs via HKDF (`epoch:N`) — **weak PFS**, not Double Ratchet |
| **Sender Keys** | Group chat encryption | Per-member HMAC chain to message key to AES-GCM (Signal-style, not full Signal) |
| **Friend handshake** | Must accept before DM/calls | Onion + blind mailbox; keys exchanged on accept |
| **Onion (3-hop)** | Hides path inside the app relay hops | Ephemeral X25519 + HKDF `MEDUSA-OX-ONION-v1` + AES-GCM per layer. **Not** Tor |
| **Tor (optional)** | Extra SOCKS hop if Orbot is available | Via `modules/tor-proxy`; otherwise stub / LAN + custom onion |
| **Train & Wagons** | Pads traffic so sizes look similar | ~500 ms metronome; 2048-byte AES-GCM envelopes; dummy wagons = random padding |
| **Blind-index** | Lookup contacts without exposing aliases | `SHA-256(pepper || 0x00 || alias)` |
| **OXMEDIA** | Encrypts photos/files after stripping metadata | Chunk AES-GCM + `OXMEDIA:2:` envelope inside chat E2EE |
| **SQLCipher** | Encrypts the local database (native) | 256-bit wrap key; refused on web / Expo Go (memory Maps) |
| **SecureStore** | Stores wrap keys / PIN slots | Native Keychain/Keystore; web = localStorage |
| **Vault PIN wrap** | PIN unlocks DB keys | PBKDF2-SHA256 (~120k) then AES-GCM wrap; opaque slots `ox.vault.slot.a/b/c.v1` |
| **Call signaling** | Encrypts call setup | AES-GCM under DM root; media = DTLS-SRTP + TURN only |

Main code areas: `src/crypto/`, `src/network/`, `src/groups/senderKeys.ts`, `src/services/security/`, `src/services/media/`, `src/storage/`.

---

## Leurre / duress / deniability

For **light coercion** on a **native** build with SQLCipher. Not a guarantee against a forensic lab or malware.

| Mechanism | What it is for (plain) | What happens |
|-----------|------------------------|--------------|
| **Primary PIN** | Your real vault | Opens the real SQLCipher DB + real identity |
| **Decoy PIN (leurre)** | A believable "clean" phone | Opens a **separate** DB + ephemeral decoy identity; UI looks normal |
| **Duress PIN (contrainte)** | Panic / forced unlock | **No** DB key — runs **emergency purge** |
| **Decoy DB** | Isolation | No cross-links to the primary vault |
| **Fake chats** | Make decoy look used | First decoy open seeds 2–3 harmless conversations |
| **Shake-to-wipe** | Quick panic (opt-in) | Lock screen accelerometer to same purge (native / Expo Go if sensors; not web) |
| **Emergency purge** | Wipe under pressure | Disconnect relay, destroy vault DBs, wipe keys / SecureStore, clear memory; may exit app |

PIN slots use **opaque** SecureStore names so labels do not say primary/decoy/duress.

**FR:** PIN primaire = vrai coffre. PIN leurre = fausse base + fausse identite. PIN contrainte = purge d’urgence. Shake-to-wipe = option de purge rapide.

**Platform note:** Web / Expo Go have **no SQLCipher** — decoy DB and wipe guarantees are limited. Full leurre stack needs `npx expo prebuild` + native run.

---

## What it is NOT

| Claim people might assume | Reality |
|---------------------------|---------|
| "Like Signal Protocol" | No X3DH / Double Ratchet / Signed PreKeys |
| "Like Tor Browser" | Custom 3-hop WS onion; Tor is optional and incomplete without Orbot |
| "100% anonymous" | Metadata, timing, sizes, fingerprints remain observable |
| "Strong forward secrecy" | Weak — long-term identity + retained epoch keyring |
| "Safe if the phone is rooted / malware" | Out of scope — OS compromise wins |

Honest threat model: [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md).

---

## Web vs Expo Go vs Native

| Control | Web | Expo Go | Native prebuild |
|---------|-----|---------|-----------------|
| Message E2EE | Yes | Yes | Yes |
| Onion 3-hop WS | Yes | Yes | Yes |
| SQLCipher vault | No (memory) | No (memory) | Yes |
| SecureStore (HW) | No (localStorage) | Yes | Yes |
| FLAG_SECURE | No | Partial | Yes |
| Shake-to-wipe | No | Possible | Yes (opt-in) |
| Decoy / duress | Degraded | Limited | Full stack |
| WebRTC media | Browser OK | Signaling only | Yes + TURN |

**Recommendation:** use a **dev client / native build** for vault, leurre, and real calls.

---

## Quick start

### 1. Start the relay (terminal A)

```bash
npm run relay:install
npm run relay:start
```

Listens on `0.0.0.0:8787` (`/ws`). Startup prints the LAN URL.

- **Web / simulator:** `ws://localhost:8787/ws`
- **Phone:** set `expo.extra.relayWsUrl` in `app.json` (e.g. `ws://192.168.x.x:8787/ws`)

### 2. Start the app (terminal B)

```bash
npm install
npm run typecheck   # optional
npx expo start -c   # or: npm run start:go
# Hardened features (SQLCipher / WebRTC):
npm run start:dev
```

### 3. Android native (recommended)

```powershell
. .\scripts\android-env.ps1
npm run relay:start    # other terminal
npm run start:dev
npm run android
# First time / after plugin changes:
npm run prebuild:android
npm run adb:reverse    # Metro + relay + TURN
```

Runbook: [`docs/DEV_CLIENT_ANDROID_S25.md`](docs/DEV_CLIENT_ANDROID_S25.md).

### 4. iOS (macOS)

```bash
npx expo prebuild
npx expo run:ios
```

### Calls / TURN

Without a working TURN server, signaling can succeed while media fails (`iceTransportPolicy: relay`). Configure TURN under `app.json` then `expo.extra`.

---

## Documentation

| Doc | Purpose |
|-----|---------|
| [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) | Threat model, inventory, gaps, hardening roadmap |
| [`docs/DEV_CLIENT_ANDROID_S25.md`](docs/DEV_CLIENT_ANDROID_S25.md) | Android Studio / JAVA_HOME / Galaxy S25 Ultra |
| [`modules/tor-proxy/README.md`](modules/tor-proxy/README.md) | Orbot / SOCKS (does **not** embed libtor) |
| In-app **Protocoles** | Dual-mode inventory (`src/screens/SecurityProtocolsScreen.tsx`) |

---

## Project layout

```
src/crypto/            Identity, fingerprints, signing
src/network/           Onion, circuit, WS, Train & Wagons, Tor facade
src/groups/            Sender Keys / DM roots & epochs
src/services/security  Vault PIN, key rotation
src/services/media/    OXMEDIA hermetic pipeline
src/services/database  SQLCipher vault + decoy seed
src/storage/           SecureStore, SQLCipher
src/screens/           Chat, vault, Protocoles
relay/                 Fastify WS relay
modules/tor-proxy/     Orbot / SOCKS assist
docs/                  Security brief + Android runbook
```

---

## License

See [`LICENSE`](LICENSE). Confirm the copyright holder before a public release if it still reflects an upstream Expo template.

---

*README claims should match the code and the Protocoles screen. Update both when behavior changes.*