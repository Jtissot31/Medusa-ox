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
16. [Analyse approfondie (audit code live)](#analyse-approfondie-audit-code-live)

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

In-app inventory (FR): **Protocoles** (`SecurityProtocolsScreen`) and **Analyse approfondie** (`SecurityDeepAnalysisScreen`). Those screens now list the PQ Double Ratchet module as **présent / tests OK / non câblé**. This README mirrors the same analysis below.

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

**Production DMs do not use this.** `src/network/messaging.ts` seals with `encryptDmPayload` / epoch keys (`src/network/dmCrypto.ts`). There is **no** import of `encryptPqRatchetDm`, `decryptPqRatchetDm`, or `isPqRatchetEnvelope` on that path. Emergency wipe can zero ratchet state *if it existed*; the chat path does not create it.

**Status:** module present · unit tests pass · **not used for live 1-1 DMs** (parallèle / non câblé). This is **not** Signal Protocol (no X3DH, no Signed PreKeys, no prekey bundles).

What **does** exist:

| Piece | Detail |
|-------|--------|
| Location | `src/crypto/pq-double-ratchet/` |
| Hybrid KEX | Ephemeral X25519 ECDH + **ML-KEM-768** encapsulation (`@noble/post-quantum`) |
| Combiner | `Combined_Secret = HKDF-Extract(salt, SS_X25519 \|\| SS_ML-KEM768)` (`KDF.ts` `combineHybridSecrets`) |
| Root / chains | `deriveRootAndChainKeys` then symmetric ratchet `ratchetChainKey` (MESSAGE / NEXT HKDF infos) |
| Body cipher | AES-GCM **or** XChaCha20-Poly1305 |
| Wire | `pq-double-ratchet-v1` — `session_init` then `message` with `n` / `pn` / hybrid header / body |
| Skipped keys | Max 1000, TTL 7 days (`MAX_SKIPPED_MESSAGE_KEYS`, `SKIPPED_KEY_MAX_AGE_MS`) |
| Hooks | `encryptPqRatchetDm` / `decryptPqRatchetDm` / `isPqRatchetEnvelope` — parallel API, documented as **not** replacing Phase 3 dmCrypto |
| Persistence | SecureStore prefix `ox.pq.ratchet.v1.{conversationId}` ; `wipeState` |
| Tests | `__tests__/pq-double-ratchet.test.ts` — `npm run test:pq-ratchet` |

Until `messaging.ts` (or an equivalent send/ingest path) actually wraps/unwraps `pq-double-ratchet-v1`, shipped chats are still **ECDH root + epochs**, not a Double Ratchet and not PQ-hybrid.

**If it were wired**, it would improve per-message PFS / post-compromise on the DM body. It would **not** fix: onion-in-one-process, HMAC alias limitations, mailbox subscribe-without-proof, plaintext moderation reports, ICE `all`, public Train wagon key, Tor absence, web/Expo Go storage, FLAG_SECURE vs a camera, malware / RAM dump. Groups would still be Sender Keys.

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
| In-app **Protocoles** | Dual-mode inventory (`src/screens/SecurityProtocolsScreen.tsx`) |
| In-app **Analyse approfondie** | Full threat analysis (`src/screens/SecurityDeepAnalysisScreen.tsx`) — mirrored in [§ Analyse approfondie](#analyse-approfondie-audit-code-live) |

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
src/screens/             Chat, vault, Protocoles, Analyse approfondie, Alias (Mode fantôme)
relay/                   Fastify WS relay + aliasRegistry
modules/tor-proxy/       Orbot / SOCKS assist
docs/                    Security brief + Android runbook
```

---

## Analyse approfondie (audit code live)

> Miroir de l’écran in-app **Analyse approfondie** (`src/screens/SecurityDeepAnalysisScreen.tsx`), Profil → Protocoles, et `SecurityProtocolsScreen`. Date d’audit : **août 2026**. Règle : tout claim trace vers un fichier. **Ne pas** vendre Signal Protocol, X3DH, Double Ratchet live, Tor Browser, ou anonymat 100 %.

Objectif = **maximiser le coût** pour un adversaire sous un modèle explicite — pas l’impossibilité d’interception.

### Verdict en une phrase

Les DM de production sont **Phase 3 dmCrypto** (X25519 ECDH → HKDF époques → AES-256-GCM). Un **Double Ratchet hybride PQ** (X25519 + ML-KEM-768) existe dans `src/crypto/pq-double-ratchet/`, les tests passent, **`messaging.ts` ne l’importe pas**. Statut : **module parallèle / non câblé**.

### 1. Systèmes & protocoles (live)

| Mécanisme | Technique | Statut honnête |
|-----------|-----------|----------------|
| BIP-39 → Argon2id → Ed25519 | 12 mots, Argon2id t=2 m=16 MiB, id `ox:`+SHA-256 | **Actif** — KDF volontairement « mobile-faible » |
| **DM live** | X25519 ECDH → HKDF `MEDUSA-OX-DM-ROOT-v1` → époques → AES-256-GCM nonce 12 | **Actif** — `messaging.ts` → `dmCrypto.ts`. PFS **faible** (racine = f(identité, conversationId) ; ~64 époques gardées) |
| **Double Ratchet hybride PQ** | `pq-double-ratchet-v1` · X25519 + ML-KEM-768 · combiner ci-dessous | **Parallèle** — code + tests · **pas** les DM 1-1 live |
| Sender Keys | HMAC-SHA256 chain → AES-GCM, nonce déterministe | **Actif — groupes seulement**. Pas de skipped-key catch-up. Pas Signal. |
| Oignon 3 hops | 3× (X25519 éphémère + HKDF ONION + AES-GCM) | **Actif** — unwrap **dans un seul process Fastify**. Seeds hop souvent `SHA-256("MEDUSA-OX-RELAY-…")` publics. **≠ Tor** |
| Tor | Orbot / SOCKS 9050–9150 · `modules/tor-proxy` · pas de libtor | **Web : non supporté.** Expo Go : module absent. Natif : optionnel. RN WebSocket ≠ agent SOCKS |
| Train & wagons | 2048 octets / ~500 ms, AES-GCM, dummy ou réel | **Actif** dès coffre ouvert. Uniformise les **tailles**, pas le timing. Clé wagon défaut = SHA-256 d’un label **public** |
| Alias OX- | HMAC-SHA256(sel serveur, alias lowercase) | **Actif**. Sel **pas** par utilisateur (`GET /alias/salt`). Connaître l’alias recalcule l’index |
| Mode fantôme | `PAUSED` ; client unsub mailbox | **Actif côté client**. `isAliasMailboxActive` **non** branché sur `onion_forward` → blobs encore enfilables |
| Mailbox ami | Onion vers index HMAC ; accept = X25519 + racine DM | **Actif**. Subscribe par fingerprint **sans** preuve Ed25519 |
| OXMEDIA:2 | Strip EXIF → chunks AES-GCM → clés dans le chat | **Actif** (+ legacy v1). Vidéo/DOCX best-effort (pas ffmpeg) |
| SQLCipher / SecureStore / PIN | 3 slots opaques, principal / leurre / duress | **Natif prebuild**. Web/Expo Go : SQLCipher refusé. Web SecureStore = localStorage |
| FLAG_SECURE / hold-to-reveal | Masques JS ~140 ms ; FLAG Android ; flou iOS | **Partiel**. Web stub. Caméra externe / OS rooté hors scope |
| VoIP | Signalisation AES-GCM sous racine DM. ICE `all` par défaut | Expo Go : signalisation seule. Host/srflx **autorisés** → fuite IP possible. TURN optionnel, **pas** relay-only sauf config |

### 2. Double Ratchet PQ — architecture vs chat live

#### Chemin live (ce que tes DM font vraiment)

```
src/network/messaging.ts
  → encryptDmForSend / decrypt
  → encryptDmPayload / decryptDmPayload   (src/network/dmCrypto.ts)
```

Aucun import de `encryptPqRatchetDm`, `decryptPqRatchetDm`, `isPqRatchetEnvelope`. `EmergencyWipe` peut appeler `wipeState` **si** un état ratchet existait ; le composer n’en crée pas.

#### Architecture du module (présent, hors send path)

Fichiers : `KDF.ts`, `PQCryptoPrimitives.ts`, `DoubleRatchetEngine.ts`, `RatchetState.ts`, `PayloadSchema.ts`.

1. KEX hybride éphémère : ECDH X25519 **et** encapsulation ML-KEM-768 vers la clé longue durée distante.
2. Combiner :

```
Combined_Secret = HKDF-Extract(salt, SS_X25519 || SS_ML-KEM768)
```

(`combineHybridSecrets` dans `KDF.ts`.)

3. `deriveRootAndChainKeys` puis ratchet symétrique `ratchetChainKey` (infos `MEDUSA-OX-PQ-RATCHET-MSG-v1` / `NEXT-v1`).
4. Wire `pq-double-ratchet-v1` : `session_init` puis `message { n, pn, header, body }`.
5. Corps : AES-GCM **ou** XChaCha20-Poly1305.
6. Skipped keys : max **1000**, TTL **7 jours**.
7. Hooks d’intégration (volontairement parallèles à dmCrypto) : `encryptPqRatchetDm` / `decryptPqRatchetDm` / `isPqRatchetEnvelope`.
8. Tests : `__tests__/pq-double-ratchet.test.ts` (Alice/Bob two-way, skipped keys, wipe, etc.).

Ce n’est **pas** le Signal Protocol (pas de X3DH, pas de Signed PreKeys, pas de prekey bundle).

#### Ce que le ratchet corrigerait (s’il était câblé)

- PFS plus forte : un compromis d’une clé de message / chaîne ne rejoue pas tout l’historique.
- Post-compromise partielle via DH ratchet + ML-KEM.
- Messages hors-ordre (skipped keys).
- Résistance quantique **sur le KEX hybride** (ML-KEM-768) — pas une magie contre les métadonnées relais.

#### Ce que le ratchet ne corrige pas

Oignon in-process, HMAC d’alias, seal = f(alias), subscribe mailbox sans preuve, reports plaintext, ICE `all`, Train clé publique, Tor absent, SQLCipher web/Go, FLAG_SECURE vs caméra, malware / RAM dump. Les **groupes** resteraient Sender Keys.

Câbler = **breaking protocol** (enveloppes incompatibles avec dmCrypto). Roadmap : **P1.1**.

### 3. Failles / angles d’attaque

| # | Angle | Domaine | Détail code-backed |
|---|--------|---------|-------------------|
| 1 | Relais malice / oignon 1 process | Anonymat | `processOnionCircuit` unwrap 3 hops dans **un** Fastify. Seeds `SHA256("MEDUSA-OX-RELAY-{ENTRY\|MIDDLE\|EXIT}-v1")` publics |
| 2 | Mailbox sans preuve | Anonymat | `subscribe` par fingerprint, pas de challenge Ed25519 → timing / volume observables |
| 3 | PFS faible | Crypto | Racine DM re-dérivable si `x25519SecretKey` + `conversationId` connus. Keyring d’époques ≠ Double Ratchet |
| 4 | HMAC alias | Anonymat | Sel de protocole, pas par user. Deviner `OX-XXX-XXX` recalcule l’index. Seal demandes ≈ `HKDF(SHA-256("seal:" + alias))` |
| 5 | Ghost Mode incomplet | Relais | Client unsub OK ; relais n’ignore pas `onion_forward` vers un index PAUSED |
| 6 | Train | Anonymat | Tailles uniformes ; timing corrélable ; clé wagon = hash d’un label public |
| 7 | VoIP ICE `all` | Anonymat | host/srflx autorisés → fuite IP malgré signalisation AES-GCM |
| 8 | SecureStore web | Local | localStorage, pas Keychain |
| 9 | Pas SQLCipher web/Go | Local | Historique mémoire ; leurre / duress limités |
| 10 | `ws://` | Relais | Contenu E2EE opaque ; métadonnées / MitM LAN |
| 11 | Reports modération | Relais | `POST /moderation/report` stocke **`messageBody` en clair** |
| 12 | QR / shoulder | UI | Invite = capability. Hold-to-reveal ≠ caméra externe |
| 13 | Session ouverte | Local | UI lisible. RAM / cold boot hors portée Hermes |

### 4. Solutions P0–P2

#### P0 — haut ROI (semaines)

| ID | Tâche | Gap |
|----|-------|-----|
| **P0.1** | Auth subscribe mailbox (Ed25519 sur nonce relais) | Observateur qui poll les fingerprints |
| **P0.2** | Reports sans plaintext (hash / excerpt / ciphertext) | Opérateur lit `messageBody` |
| **P0.3** | Seeds relais non déterministes + `wss` + pinning | Clés hop dérivables du repo + MitM `ws://` |
| **P0.4** | Seal contact ≠ f(alias seul) — ECDH sous blind index | Alias connu ⇒ ouvrir les demandes |
| **P0.5** | Honnêteté Expo Go + brancher `isAliasMailboxActive` sur `onion_forward` | Confusion Go/natif ; Ghost Mode trou relais |
| **P0.6** | Aligner claims UI / `goldenRules.ts` sur `messaging.ts` | Ne pas vendre ratchet live / Enclave magique |

#### P1 — mois

| ID | Tâche | Notes |
|----|-------|-------|
| **P1.1** | **Câbler** le Double Ratchet PQ dans `messaging.ts` | Le module est déjà écrit. Breaking. Pas un faux X3DH |
| **P1.2** | Ne plus archiver N époques (ou sceller l’historique) | Trade-off lecture offline |
| **P1.3–4** | Argon2id plus fort natif ; entry≠middle≠exit multi-host | Toujours ≠ Tor |
| **P1.5–7** | Tor/SOCKS réel ; `iceTransportPolicy: relay` ; TURN prod | RN WS ne parle pas SOCKS tout seul |
| **P1.8** | Sender Keys : fenêtre skipped keys | Groupes seulement |

#### P2 — long terme

| ID | Tâche | Limite |
|----|-------|--------|
| **P2.1** | Évaluer lib Signal ou MLS | Gros rewrite — ne pas bricoler |
| **P2.2** | Tor / Snowflake **optionnel** | Métadonnées app restent |
| **P2.4** | Sealed sender / min. métadonnées | Design protocol |
| **P2.6** | Isolate secrets hors JS | Limites Hermes |

`npx expo prebuild && npx expo run:android|ios` achète SQLCipher, FLAG_SECURE, WebRTC média, Orbot **optionnel**. Ça n’achète **ni** Tor-grade, **ni** Signal Protocol, **ni** le câblage du ratchet PQ.

### 5. Matrice forensic & espionnage

| Attaque | Aujourd’hui (web / Expo Go) | Après durcissement / natif | Piste |
|---------|----------------------------|----------------------------|-------|
| Écoute Wi‑Fi (contenu) | **Protégé** (AES-GCM) | Protégé | wss pour les meta |
| Relais curieux | **Partiel** (pas le plaintext E2EE ; meta + reports + unwrap in-process) | Partiel | P0.2, P0.1, sealed sender P2 |
| Oignon 3 hops in-process | **Non couvert** | Partiel si multi-host P1.4 | ≠ Tor consensus |
| Corrélation timing multi-AS | **Non couvert** | Non couvert | Tor optionnel P2 — jamais 100 % |
| Alias OX- connu | **Partiel** (HMAC + seal) | P0.4 proposé | Sel par user insuffisant sans ECDH |
| Disque verrouillé | **Non couvert** (pas SQLCipher) | **Partiel** (SQLCipher + SecureStore) | Prebuild obligatoire |
| Forensics RAM / cold boot | **Non couvert** | Non couvert | Isolate secrets P2.6 |
| Shoulder / capture OS | **Partiel** (hold-to-reveal) | Partiel + FLAG_SECURE | Caméra externe hors scope |
| VoIP fuite IP | **Partiel** (ICE `all`) | relay-only + TURN | P1.7 |
| MITM `ws://` | **Partiel** | wss + pinning P0.3 | Refuser `ws://` hors dev |
| Mailbox metadata | **Non couvert** | Auth Ed25519 P0.1 | PoW P1.6 |
| Compromis identité LT | **Non couvert** (racines re-dérivables) | Câbler ratchet P1.1 | Signal/MLS P2.1 si rewrite |
| Coercition PIN | **Partiel** (sans SQLCipher) | Principal / leurre / duress | Shake natif |
| Malware / root | **Non couvert** | Non couvert | Hors portée app |

### 6. Modèle de menace (honnête)

**Dans le scope :** observateur réseau passif, relais curieux **sans** clés user, extraction disque verrouillé (**natif**), shoulder surfing basique, coercition légère (PIN leurre / duress).

**Hors scope :** labo mémoire, malware/root, adversaire Tor-grade, caméra externe, anonymat absolu.

**Max réaliste :** E2EE contenu + (après durcissement) coffre SQLCipher, auth mailbox, reports sans clair, oignon multi-op, PFS via ratchet **câblé** — jamais « 100 % anonyme / ininterceptable ».

Écran in-app : Profil → **Analyse approfondie**. Inventaire : Profil → expander **Protocoles** et **Protocoles de sécurité**. Brief IA : [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) (certaines lignes alias du brief peuvent encore citer l’ancien pepper SHA-256 ; le code live est HMAC-SHA256 comme ci-dessus).

---

## License

See [`LICENSE`](LICENSE). Confirm the copyright holder before a public release if it still reflects an upstream Expo template.

---

*README claims should match the live send/receive path, not wishlists. The PQ ratchet module is documented here because it exists — not because chats use it yet.*
