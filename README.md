# MEDUSA OX

> **FR (résumé)** — Messagerie **chiffrée** (data only, sans SMS). E2EE réel (AES-256-GCM) + oignon maison 3 hops + leurres (PIN primaire / decoy / contrainte). Alias **OX-** à index aveugle HMAC, Mode fantôme. Un module **double ratchet hybride PQ** existe dans le repo mais **n’est pas** le chemin DM de production. Ce n’est **pas** Signal Protocol ni Tor Browser. Détail ci-dessous.

**Encrypted messaging over data — no SMS / OTP.** Expo SDK 54 + a local Fastify WebSocket relay. Content is end-to-end encrypted so a network observer (or a relay without your keys) cannot read plaintext. Metadata, timing, sizes, and fingerprints remain observable.

**Repo:** [github.com/Jtissot31/Medusa-ox](https://github.com/Jtissot31/Medusa-ox)

---

## Table of contents

1. [What it is](#what-it-is)
2. [Features](#features)
3. [Protocol stack](#protocol-stack)
4. [OX- alias & blind index](#ox--alias--blind-index)
5. [Double ratchet / PQ hybrid](#double-ratchet--pq-hybrid)
6. [Onion vs Tor](#onion-vs-tor)
7. [Train & wagons](#train--wagons)
8. [Messaging, media, friends, calls](#messaging-media-friends-calls)
9. [Leurre / duress / deniability](#leurre--duress--deniability)
10. [Relay (Fastify)](#relay-fastify)
11. [What it is NOT](#what-it-is-not)
12. [Web vs Expo Go vs Native](#web-vs-expo-go-vs-native)
13. [Quick start](#quick-start)
14. [Documentation](#documentation)
15. [Project layout](#project-layout)

---

## What it is

MEDUSA OX is a **private messenger** (UI in French) for:

- End-to-end encrypted DMs, groups, and media
- Optional traffic obfuscation (custom onion hops + Train & wagons padding)
- Contact discovery via **OX-** aliases (relay stores a blind index, not the alias text)
- A **vault** with primary / decoy / duress PINs (full stack on native prebuild)

You create an identity from a BIP-39 mnemonic. Messages go through a WebSocket relay; the app encrypts before sending. On a **native prebuild**, the local database is SQLCipher-protected and can open a separate “decoy” world under a second PIN.

---

## Features

| Area | What exists in code |
|------|---------------------|
| **E2EE DMs** | X25519 ECDH → HKDF DM root → epoch keys → AES-256-GCM. Friend accept required before chat. |
| **Groups** | Sender Keys (HMAC chain → AES-GCM). Used when `conversation.kind === 'group'`. |
| **Identity** | BIP-39 → Argon2id → Ed25519 / X25519. Network id `ox:` + SHA-256(Ed25519 public key). |
| **Alias OX-** | Local handle `OX-XXX-XXX` (or custom). HMAC-SHA256 blind index on the relay. **Mode fantôme** (PAUSED). |
| **Transport** | Custom 3-hop onion over one WebSocket process. Optional Tor/Orbot on native (not web). Train & wagons 2048-byte padding. |
| **Media** | OXMEDIA:2 (strip metadata, chunk AES-GCM, keys in E2EE chat; ciphertext on relay blob store or inline). Legacy OXMEDIA:1 still parsed. |
| **Calls** | Signaling AES-GCM under the DM root. Media = WebRTC (native prebuild / web browser). Expo Go: signaling only. Default ICE policy is `all`, not TURN-only. |
| **Vault** | SQLCipher + SecureStore on native. Primary / decoy / duress PINs. |
| **UI defenses** | Hold-to-reveal; FLAG_SECURE (native); optional shake-to-wipe. |
| **PQ double ratchet** | Module + tests + encrypt/decrypt hooks. **Not** wired into `messaging.ts`. |

In-app inventory (FR): **Protocoles** (`SecurityProtocolsScreen`). That screen can lag the code (it still describes the older SHA-256 pepper alias). This README follows the live modules.

---

## Protocol stack

Everything below is **in this repo**. The **Status** column is the honest part.

| Feature | Algorithm | Status | Platform notes |
|---------|-----------|--------|----------------|
| Recovery phrase | BIP-39, 12 words (~128-bit) | **Live** | English wordlist `@scure/bip39` |
| Identity KDF | Argon2id t=2, m=16 MiB, p=1, dkLen=32, salt `MEDUSA-OX-IDENTITY-v1` | **Live** | Tuned for mobile JS; weak phrases stay weak |
| Identity keys | Ed25519 seed = Argon2 output; X25519 via Montgomery form | **Live** | |
| Network id | `ox:` + SHA-256(Ed25519 public key) | **Live** | Not derived from phone/email |
| DM root | X25519 ECDH → HKDF-SHA256 `MEDUSA-OX-DM-ROOT-v1` | **Live production path** | Root is a function of long-term identity + `conversationId` |
| DM epochs | HKDF(root, `epoch:N`, `MEDUSA-OX-DM-EPOCH-v1`) | **Live** | Old epochs kept locally (~64) to read history — **weak PFS** |
| DM body | AES-256-GCM, random 12-byte nonce | **Live** | `src/network/dmCrypto.ts` |
| Group Sender Keys | HMAC-SHA256 chain → message key → AES-GCM | **Live for groups** | Deterministic nonce from conversation + message number; no skipped-key catch-up |
| Friend gate | Local friend graph; handshake before DM text | **Live** | Control messages (friend / epoch) can send before accept |
| Onion 3-hop | Per hop: ephemeral X25519 + HKDF `MEDUSA-OX-ONION-v1` + AES-GCM | **Live, in-process on the local relay** | Same process unwraps entry/middle/exit. **Not** Tor. Dev hop keys are deterministic public seeds |
| Relay migration (`OnionRouter`) | Signed `relay_migration` + requeue | **Code exists** | `start()` is not on the app send path; wipe calls `stop()` |
| Tor / Orbot | Detect Orbot, probe SOCKS 9050/9150, optional VPN | **Optional native** | **Web unsupported.** RN WebSocket cannot attach a SOCKS agent; without Orbot VPN, traffic is direct LAN + custom onion |
| Train & wagons | 2048-byte AES-GCM envelopes, ~500 ms foreground metronome | **Live** (starts with vault / hub) | Dummy wagons discarded in RAM. Outer wagon key = SHA-256 of a public label (shared with this relay) |
| OX- blind index | HMAC-SHA256(key = server salt, message = lowercase alias) | **Live** | Relay never stores plaintext alias. Knowing the alias still lets you recompute the index |
| Alias ownership | Ed25519 over `MEDUSA-OX-ALIAS-OWNERSHIP-v1:blindIndex:STATUS` | **Live** | Register / toggle / delete |
| Mode fantôme | Alias status `PAUSED`; client unsubscribes from alias mailbox | **Live** | Relay helper `isAliasMailboxActive` is **not** wired into onion delivery — sealed requests can still enqueue |
| OXMEDIA:2 | Metadata strip → chunk AES-GCM → blob; keys in chat E2EE | **Live** | Video/DOCX strip is best-effort (no ffmpeg) |
| SQLCipher | expo-sqlite `useSQLCipher` + 256-bit wrap key | **Native prebuild only** | Refused on web and Expo Go (memory Maps) |
| SecureStore | Keychain / Keystore | **Native / Expo Go** | Web = localStorage |
| Vault PIN wrap | PBKDF2-SHA256 (120k) → AES-GCM; slots `ox.vault.slot.a/b/c.v1` | **Live** | Opaque slot names (not “primary/decoy/duress”) |
| Call signaling | AES-GCM under DM root | **Live** | Relay sees recipient fingerprint + opaque ciphertext |
| Call media | DTLS-SRTP via WebRTC | **Native + web** | Expo Go: no `react-native-webrtc`. Default `iceTransportPolicy: all` |
| PQ double ratchet | X25519 + ML-KEM-768; AES-GCM or XChaCha20 | **Module + unit tests** | **Not** the production DM path (see below) |

Main code: `src/crypto/`, `src/network/`, `src/groups/senderKeys.ts`, `src/services/security/`, `src/services/media/`, `src/storage/`, `relay/`.

---

## OX- alias & blind index

Public handle format (canonical uppercase):

- Random mint: `OX-XXX-XXX` (two 3-digit groups)
- Custom: `OX-` + alphanumeric segments, length 6–20 (e.g. `OX-VIP-99`)
- Input `@foo` is normalized to `OX-FOO`

**Blind index (live):**

```
HMAC-SHA256(key = server salt, message = utf8(alias.toLowerCase()))
→ 64 hex chars
```

Salt comes from `GET /alias/salt` (`OX_ALIAS_SERVER_SALT` on the relay, otherwise `MEDUSA-OX-ALIAS-SERVER-SALT-v1`). The client never POSTs the plaintext alias. The registry maps **BlindIndex → pending mailbox id** plus the owner’s Ed25519 public key and `ACTIVE` | `PAUSED`.

**Ownership:** Ed25519 signature of `MEDUSA-OX-ALIAS-OWNERSHIP-v1:{blindIndex}:{ACTIVE|PAUSED}`. Regeneration signs `MEDUSA-OX-ALIAS-REGEN-v1:{old}:{new}` and drops the old index.

**Invitation / QR:** `oxalias:{OX-ALIAS}:{first 16 hex of blind index}`. The QR **does** contain the alias string (for in-person scan). Digital lookup uses the HMAC index.

**Contact request path:** onion to the **blind-index mailbox** (not the recipient IP). Inner request is sealed with a key derived from the target alias (`HKDF(SHA-256("seal:" + alias), MEDUSA-OX-CONTACT-SEAL-v1)`). Anyone who **knows or guesses the alias** can recompute the index and open those sealed requests. Accept exchanges X25519/Ed25519 public keys and provisions the DM root. Refuse/ignore is local — no network confirmation.

**Mode fantôme (Ghost Mode):** toggle `ACTIVE` ↔ `PAUSED` on relay + device. While PAUSED, the app unsubscribes from the alias mailbox (`setBlindIndexes([])`) so live “Demandes reçues” stop. The relay does **not** currently drop onion deliveries to a PAUSED index (`isAliasMailboxActive` is unused on the forward path), so blobs can still sit in the in-memory mailbox until reactivation.

**Local profile:** SecureStore (`OX_ALIAS_PROFILE`). Legacy `@` aliases are migrated to a new `OX-` mint.

---

## Double ratchet / PQ hybrid

**Production DMs do not use this.** `src/network/messaging.ts` seals with `encryptDmPayload` / epoch keys. There is no import of `encryptPqRatchetDm` or `isPqRatchetEnvelope` on that path.

What **does** exist:

| Piece | Detail |
|-------|--------|
| Location | `src/crypto/pq-double-ratchet/` |
| Hybrid | Ephemeral X25519 ECDH + **ML-KEM-768** (`@noble/post-quantum`) |
| Body cipher | AES-GCM or XChaCha20-Poly1305 |
| Wire | `pq-double-ratchet-v1` envelope (`session_init` / `message` with `n` / `pn` / skipped keys) |
| Hooks | `encryptPqRatchetDm` / `decryptPqRatchetDm` / `isPqRatchetEnvelope` — parallel API, documented as not replacing Phase 3 dmCrypto |
| Persistence | Ratchet state can be saved; emergency wipe zeros it if present |
| Tests | `npm run test:pq-ratchet` |

Until `messaging.ts` (or an equivalent send/ingest path) actually wraps/unwraps `pq-double-ratchet-v1`, shipped chats are still **ECDH root + epochs**, not a Double Ratchet and not PQ-hybrid.

---

## Onion vs Tor

Two different layers. Do not conflate them.

### Custom onion (always used for message forward)

Client wraps three AES-GCM layers (`src/network/onion.ts`) for **entry → middle → exit**. The local Fastify relay unwraps all three **in one process** (`processOnionCircuit`). Hop X25519 secrets are `SHA-256("MEDUSA-OX-RELAY-{ENTRY|MIDDLE|EXIT}-v1")` — anyone with the source can derive them. This hides layers in the protocol sense; it is **not** a Tor-grade multi-operator circuit.

`OnionRouter.ts` can switch WebSocket URL on a signed `relay_migration` and requeue pending cells. That helper is **not** what `sendConversationMessage` uses today.

### Tor / Orbot (optional, native only)

`src/network/tor` + `modules/tor-proxy`:

- **Web:** explicitly unsupported (`Tor non supporté sur web`).
- **Expo Go:** the native `tor-proxy` module is not in Expo Go.
- **Native:** probe Orbot / SOCKS; or set `expo.extra.torOrbotVpn` / in-app “Activer Tor (Orbot)”.
- This module **does not embed libtor**. React Native `WebSocket` cannot take a SOCKS agent; full SOCKS tunneling is not the default path. Without Orbot VPN, the app uses **direct LAN WS + custom onion**.

UI copy in code: “Tor 3-hop when available” — never “untraceable”.

---

## Train & wagons

Traffic shaping, **not** a substitute for E2EE.

- **Wagon:** exactly 2048 bytes = nonce(12) + AES-GCM covering a 2020-byte plaintext (type + length + payload + random pad).
- Type `0x00` dummy / `0x01` real. Dummies are decrypted, detected, zeroized in RAM — not written to the mailbox.
- **Train:** metronome ~500 ms in foreground, ~45 s in background (`ObfuscatedTransport`).
- Auto-start: `ensureDecoyTrafficStarted()` from `ConversationsHub` when the vault is open.
- Relay: `wagon_frame` WS message; dummy = no disk; real inner JSON is re-handled (`onion_forward`, `ping`, …).
- Default wagon AES key = SHA-256(`MEDUSA-OX-TRAIN-WAGON-v1`), shared with this monorepo relay. Comment in code: production should negotiate ECDH — **that negotiation is not implemented**.

---

## Messaging, media, friends, calls

### DMs

1. Shared root = X25519 ECDH + HKDF (`MEDUSA-OX-DM-ROOT-v1`).
2. Outbound uses the current **session epoch**; inbound tries `keyEpoch` then a local keyring (including epoch 0).
3. Rotation (`keyRotation.ts`) does **not** rotate the long-term identity (that would break fingerprints / QR / friends).
4. Compromising the identity X25519 secret + knowing `conversationId` / peer keys re-derives historical roots. Epochs help against *some* later compromise of *only* an epoch key, not against identity-key compromise.

### Groups

Same onion delivery; payload sealed once with the sender’s chain key, copied to each peer. No Signal-style skipped-message catch-up.

### Media (OXMEDIA:2)

Strip metadata → chunk AES-GCM → ciphertext on `PUT /media-blobs/:id` (or inline fallback) → chat body is `OXMEDIA:2:` + JSON **keys only**. Decrypt in RAM. Legacy `OXMEDIA:1:` still opens.

### Friend requests / pending mailbox

Two related flows:

- **Alias contact request** → onion to blind-index mailbox → pending list (“Demandes reçues”).
- **In-chat friend control** (`request` / `accept`) over an existing DM envelope. Chat list hides non-friends. Refuse is silent.

Relay mailbox: in-memory store-and-forward of **sealed JSON only**, cap 200 blobs per key. Subscribe with fingerprint and optional blind indexes. **Subscribe is not Ed25519-authenticated** — a third party who knows a fingerprint can observe delivery timing/volume.

### Calls

Signaling: `{ ciphertextHex, nonceHex }` to a fingerprint (`call_signal`). SDP/ICE live inside AES-GCM under the DM root. Media: `react-native-webrtc` on native prebuild; browser WebRTC on web; Expo Go has no native media. Default ICE is `all` (host/srflx allowed) plus optional public TURN via `expo.extra` — **not** TURN-relay-only unless you set `iceTransportPolicy: relay`. Configure TURN in `app.json` → `expo.extra` (do not commit real credentials).

---

## Leurre / duress / deniability

For **light coercion** on a **native** build with SQLCipher. Not a guarantee against a forensic lab or malware.

| Mechanism | What it is for | What happens |
|-----------|----------------|--------------|
| **Primary PIN** | Real vault | Opens the real SQLCipher DB + real identity |
| **Decoy PIN (leurre)** | Believable “clean” phone | Separate DB + ephemeral decoy identity; UI looks normal |
| **Duress PIN (contrainte)** | Panic / forced unlock | **No** DB key — emergency purge |
| **Fake chats** | Make decoy look used | First decoy open seeds 2–3 harmless conversations |
| **Shake-to-wipe** | Opt-in panic | Lock-screen accelerometer → same purge (not web) |
| **Emergency purge** | Wipe under pressure | Disconnect relay, destroy vault DBs, wipe keys / SecureStore / PQ ratchet state if any, clear memory; may exit |

PIN slots use **opaque** SecureStore names (`ox.vault.slot.a/b/c.v1`). Unlock tries all slots; the UI does not hint which PIN matched.

**FR:** PIN primaire = vrai coffre. PIN leurre = fausse base + fausse identité. PIN contrainte = purge d’urgence.

**Platform:** Web / Expo Go have **no SQLCipher** — decoy DB and wipe guarantees are limited. Full leurre stack needs `npx expo prebuild` + native run.

---

## Relay (Fastify)

Local process, default `0.0.0.0:8787`. Dev-oriented (one process, `ws://`, in-memory maps).

| HTTP | Role |
|------|------|
| `GET /health` | Liveness + hop list |
| `GET /directory` | Public hop ids + X25519 pubs + `wsUrl` |
| `PUT/GET /media-blobs/:id` | Opaque ciphertext staging (no MediaKey) |
| `GET /alias/salt` | HMAC salt |
| `GET /alias/stats` | Registry counts |
| `POST /alias/register` | Blind index + Ed25519 proof |
| `POST /alias/toggle` | ACTIVE / PAUSED (Mode fantôme) |
| `POST /alias/regenerate` | Replace index |
| `POST /alias/delete` | Drop index |
| `POST /moderation/report` | Stub — stores reporter fields including **plaintext `messageBody`** |
| `GET/POST /moderation/banned` | Ban list by fingerprint only |

| WebSocket `/ws` | Role |
|-----------------|------|
| `subscribe` | Mailbox: fingerprint + optional `blindIndexes` |
| `onion_forward` | 3-hop unwrap in-process → enqueue sealed blob |
| `call_signal` | Opaque call ciphertext to a fingerprint |
| `wagon_frame` | Train & wagons |
| `ping` / `pong` | Keep-alive |

---

## What it is NOT

| Claim people might assume | Reality |
|---------------------------|---------|
| “Like Signal Protocol” | No X3DH, no Signed PreKeys. Production DMs are ECDH + epochs. PQ Double Ratchet is a **side module**, not the chat path. |
| “Like Tor Browser” | Custom 3-hop WS onion in one process. Tor is optional Orbot on native, absent on web. |
| “100% anonymous” | Metadata, timing, sizes, fingerprints, mailbox subscribe-without-proof remain observable. |
| “Strong forward secrecy” | Weak — long-term identity + retained epoch keyring. |
| “Relay cannot see aliases” | It cannot see **plaintext** aliases. It **does** store HMAC indexes, public keys, and sealed blobs. Guessing the alias recovers the index. |
| “Safe if the phone is rooted / malware” | Out of scope — OS compromise wins. |

Honest threat model: [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) (some alias lines there still describe the older SHA-256 pepper; live code is HMAC-SHA256 as above).

---

## Web vs Expo Go vs Native

| Control | Web | Expo Go | Native prebuild |
|---------|-----|---------|-----------------|
| Message E2EE | Yes | Yes | Yes |
| Onion 3-hop WS | Yes | Yes | Yes |
| OX- alias / HMAC mailbox | Yes | Yes | Yes |
| PQ ratchet module | Code/tests | Code/tests | Same — still not production DM |
| SQLCipher vault | No (memory) | No (memory) | Yes |
| SecureStore (HW) | No (localStorage) | Yes | Yes |
| FLAG_SECURE | No | Partial | Yes |
| Shake-to-wipe | No | Possible | Yes (opt-in) |
| Decoy / duress | Degraded | Limited | Full stack |
| Tor / Orbot | **Unsupported** | No native module | Probe / VPN assist |
| WebRTC media | Browser OK | Signaling only | Yes + ICE/TURN from config |

**Recommendation:** use a **dev client / native build** for vault, leurre, Orbot, and real calls.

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
# Hardened features (SQLCipher / WebRTC / tor-proxy):
npm run start:dev
```

Optional tests: `npm test` (includes alias HMAC + PQ ratchet). PQ only: `npm run test:pq-ratchet`.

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

Without reachable ICE/TURN, signaling can succeed while media fails. Default policy is `all` (not relay-only). Configure TURN under `app.json` → `expo.extra`.

---

## Documentation

| Doc | Purpose |
|-----|---------|
| [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) | Threat model, inventory, gaps, hardening roadmap |
| [`docs/DEV_CLIENT_ANDROID_S25.md`](docs/DEV_CLIENT_ANDROID_S25.md) | Android Studio / JAVA_HOME / Galaxy S25 Ultra |
| [`modules/tor-proxy/README.md`](modules/tor-proxy/README.md) | Orbot / SOCKS (does **not** embed libtor) |
| In-app **Protocoles** | Dual-mode inventory (`src/screens/SecurityProtocolsScreen.tsx`) — verify against this README if they disagree |

---

## Project layout

```
src/crypto/              Identity, fingerprints, signing
src/crypto/alias/        OX- format, HMAC blind index, ownership signatures
src/crypto/pq-double-ratchet/  Parallel PQ hybrid ratchet (not production DM)
src/network/             Onion wrap, circuit, WS, Train & wagons, Tor facade
src/network/OnionRouter.ts     Migration helper (not the send path)
src/groups/              Sender Keys / DM roots & epochs
src/services/api/        AliasService → relay /alias/*
src/services/security    Vault PIN, key rotation, emergency wipe
src/services/media/      OXMEDIA hermetic pipeline
src/services/database    SQLCipher vault + decoy seed
src/storage/             SecureStore, SQLCipher
src/screens/             Chat, vault, Protocoles, Alias (Mode fantôme)
relay/                   Fastify WS relay + aliasRegistry
modules/tor-proxy/       Orbot / SOCKS assist
docs/                    Security brief + Android runbook
```

---

## License

See [`LICENSE`](LICENSE). Confirm the copyright holder before a public release if it still reflects an upstream Expo template.

---

*README claims should match the live send/receive path, not wishlists. The PQ ratchet module is documented here because it exists — not because chats use it yet.*
