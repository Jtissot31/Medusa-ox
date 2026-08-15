# MEDUSA OX

> **FR (résumé)** — Messagerie **chiffrée** (data only, sans SMS). E2EE réel : **Double Ratchet hybride PQ** (X25519 + ML-KEM-768) sur les DM live ; groupes Sender Keys ; oignon maison 3 hops + leurres (PIN primaire / decoy / contrainte). Alias **OX-** à index aveugle HMAC, Mode fantôme. Ce n’est **pas** Signal Protocol ni Tor Browser. Détail ci-dessous.

**Encrypted messaging over data — no SMS / OTP.** Expo SDK 54 + a local Fastify WebSocket relay. Content is end-to-end encrypted so a network observer (or a relay without your keys) cannot read plaintext. Metadata, timing, sizes, and fingerprints remain observable.

**Repo:** [github.com/Jtissot31/Medusa-ox](https://github.com/Jtissot31/Medusa-ox)

**Branche unique :** `main` uniquement. Ne pas créer/pousser `master`.

**Docs rapides :** **[Parcours E2E d’un message (crypto)](docs/MESSAGE_E2E_CRYPTO_PATH.md)** — trace live saisie → chiffrement → oignon → WS → decrypt → UI. · **[Audit tests / protocoles / deps](docs/PROTOCOL_AND_DEPS_VERIFICATION.md)** — ce qui a été testé, comment, résultats.

---

## Parcours E2E d’un message (crypto)

**→ [docs/MESSAGE_E2E_CRYPTO_PATH.md](docs/MESSAGE_E2E_CRYPTO_PATH.md)** — chemin crypto DM live (evidence-based, références fichier/ligne).

---

## Audit tests, protocoles et dépendances

**→ [docs/PROTOCOL_AND_DEPS_VERIFICATION.md](docs/PROTOCOL_AND_DEPS_VERIFICATION.md)** — inventaire des checks exécutés (commandes, suites, smoke, typecheck, audit code), compteurs pass/fail/skip, matrice protocoles, libs crypto (Expo SDK 54).

---

## Table of contents

1. [Parcours E2E d’un message (crypto)](#parcours-e2e-dun-message-crypto)
2. [Audit tests, protocoles et dépendances](#audit-tests-protocoles-et-dépendances)
3. [What it is](#what-it-is)
4. [Features](#features)
5. [Protocol stack](#protocol-stack)
6. [OX- alias & blind index](#ox--alias--blind-index)
7. [Double ratchet / PQ hybrid](#double-ratchet--pq-hybrid)
8. [Onion vs Tor](#onion-vs-tor)
9. [Train & wagons](#train--wagons)
10. [Messaging, media, friends, calls](#messaging-media-friends-calls)
11. [Leurre / duress / deniability](#leurre--duress--deniability)
12. [Relay (Fastify)](#relay-fastify)
13. [What it is NOT](#what-it-is-not)
14. [Web vs Expo Go vs Native](#web-vs-expo-go-vs-native)
15. [Quick start](#quick-start)
16. [État actuel (août 2026)](#état-actuel-août-2026)
17. [Documentation](#documentation)
    - **[Parcours E2E d’un message (crypto)](#parcours-e2e-crypto)** → [`docs/MESSAGE_E2E_CRYPTO_PATH.md`](docs/MESSAGE_E2E_CRYPTO_PATH.md)
    - **[Audit tests / protocoles / deps](#audit-protocoles-deps)** → [`docs/PROTOCOL_AND_DEPS_VERIFICATION.md`](docs/PROTOCOL_AND_DEPS_VERIFICATION.md)
18. [Project layout](#project-layout)
19. [Analyse approfondie (audit code live)](#analyse-approfondie-audit-code-live)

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
| **E2EE DMs** | **Live:** hybrid PQ Double Ratchet (X25519 + ML-KEM-768) via `pqDmSession` + `messaging.ts`. Legacy dmCrypto (ECDH root + epochs) for bootstrap / migration until `session_init`. Friend accept required before chat. |
| **Groups** | Sender Keys (HMAC chain → AES-GCM). Used when `conversation.kind === 'group'`. |
| **Identity** | BIP-39 → Argon2id → Ed25519 / X25519. Network id `ox:` + SHA-256(Ed25519 public key). |
| **Alias OX-** | Local handle `OX-XXX-XXX` (or custom). HMAC-SHA256 blind index on the relay. **Mode fantôme** (PAUSED): client unsub + relay drop enqueue. |
| **Transport** | Custom 3-hop onion over one WebSocket process. `forward_ack` + ping/reconnect retry. Optional Tor/Orbot on native (not web). Train & wagons 2048-byte padding. |
| **Media** | OXMEDIA:2 (strip metadata, chunk AES-GCM, keys in E2EE chat). **Vault:** sanitize always ON + fail-closed (`VaultImportDispatcher`); video = atom remux (no ffmpeg). Legacy OXMEDIA:1 still parsed. |
| **Calls** | Signaling AES-GCM under the DM root. Media = WebRTC (native prebuild / web browser). Expo Go: signaling only. Default ICE policy is `all`, not TURN-only. |
| **Vault** | SQLCipher + SecureStore on native. Primary / decoy / duress PINs. Unlock: PIN + 3-of-12 word guard; Argon2id KDF; scrambled LockScreen keypad; wipe at 5 failures. |
| **UI defenses** | Hold-to-reveal; FLAG_SECURE (native); optional shake-to-wipe. |
| **PQ double ratchet** | **Production DM path** (`encryptPqRatchetDm` / `decryptPqRatchetDm`). Not Signal Protocol (no X3DH / prekeys). |

In-app inventory (FR): **Protocoles** (`SecurityProtocolsScreen`) and **Analyse approfondie** (`SecurityDeepAnalysisScreen`). Those screens list the PQ Double Ratchet as **Actif — câblé aux DM live**. This README mirrors the same analysis below.

---

## Protocol stack

Everything below is **in this repo**. The **Status** column is the honest part.

| Feature | Algorithm | Status | Platform notes |
|---------|-----------|--------|----------------|
| Recovery phrase | BIP-39, 12 words (~128-bit) | **Live** | English wordlist `@scure/bip39` |
| Identity KDF | Argon2id t=2, m=16 MiB, p=1, dkLen=32, salt `MEDUSA-OX-IDENTITY-v1` | **Live** | Tuned for mobile JS; weak phrases stay weak |
| Identity keys | Ed25519 seed = Argon2 output; X25519 via Montgomery form | **Live** | |
| Network id | `ox:` + SHA-256(Ed25519 public key) | **Live** | Not derived from phone/email |
| **DM live (PQ ratchet)** | X25519 + ML-KEM-768 → HKDF combiner → chain keys → AES-GCM or XChaCha20 | **Live production path** | `messaging.ts` → `pqDmSession` → `encryptPqRatchetDm` / `decryptPqRatchetDm`. Init on friend accept |
| DM bootstrap / migration | X25519 ECDH → HKDF `MEDUSA-OX-DM-ROOT-v1` → epochs → AES-GCM | **Live fallback** | `dmCrypto.ts` until peer exchanges hybrid `session_init` |
| Group Sender Keys | HMAC-SHA256 chain → message key → AES-GCM | **Live for groups** | Deterministic nonce; no skipped-key catch-up |
| Friend gate | Local friend graph; handshake before DM text | **Live** | Control messages (friend / epoch) can send before accept |
| Onion 3-hop | Per hop: ephemeral X25519 + HKDF `MEDUSA-OX-ONION-v1` + AES-GCM | **Live, in-process on the local relay** | Same process unwraps entry/middle/exit. **Not** Tor. Dev hop keys are deterministic public seeds |
| Onion ACK | `sendOnionAwaitAck` + ping/pong + reconnect retry | **Live** | Contact path waits for `forward_ack` |
| Relay migration (`OnionRouter`) | Signed `relay_migration` + requeue | **Code exists** | `start()` is not on the app send path; wipe calls `stop()` |
| Tor / Orbot | Detect Orbot, probe SOCKS 9050/9150, optional VPN | **Optional native** | **Web unsupported.** RN WebSocket cannot attach a SOCKS agent; without Orbot VPN, traffic is direct LAN + custom onion |
| Train & wagons | 2048-byte AES-GCM envelopes, ~500 ms foreground metronome | **Live** (starts with vault / hub) | Dummy wagons discarded in RAM. Outer wagon key = SHA-256 of a public label (shared with this relay) |
| OX- blind index | HMAC-SHA256(key = server salt, message = lowercase alias) | **Live** | Relay never stores plaintext alias. Knowing the alias still lets you recompute the index |
| Alias ownership | Ed25519 over `MEDUSA-OX-ALIAS-OWNERSHIP-v1:blindIndex:STATUS` | **Live** | Register / toggle / delete |
| Mode fantôme | Alias status `PAUSED`; client unsub + `isAliasMailboxActive` drops enqueue | **Live** | ACK still sent (no paused-vs-missing leak). WS may stay open |
| OXMEDIA:2 | Metadata strip → chunk AES-GCM → blob; keys in chat E2EE | **Live** | Video/DOCX strip is best-effort (no ffmpeg) |
| Media vault | `VaultImportDispatcher` sanitize **always ON**, fail-closed | **Live** | Atom remux for video; sandbox overwrite wipe ≠ flash erase |
| SQLCipher | expo-sqlite `useSQLCipher` + 256-bit wrap key | **Native prebuild only** | Refused on web and Expo Go (memory Maps) |
| SecureStore | Keychain / Keystore | **Native / Expo Go** | Web = localStorage |
| Vault PIN wrap | Argon2id v2 (m=4 MiB, t=1) + pepper → AES-GCM; legacy PBKDF2 still opens | **Live** | Opaque slots `ox.vault.slot.a/b/c.v1`. Word guard 3-of-12. Wipe @ 5 fails. LockScreen keypad always scrambled |
| Call signaling | AES-GCM under DM root | **Live** | Relay sees recipient fingerprint + opaque ciphertext |
| Call media | DTLS-SRTP via WebRTC | **Native + web** | Expo Go: no `react-native-webrtc`. Default `iceTransportPolicy: all` |

Main code: `src/crypto/`, `src/network/` (incl. `pqDmSession.ts`, `messaging.ts`), `src/groups/senderKeys.ts`, `src/services/security/`, `src/services/media/`, `src/vault/`, `src/storage/`, `relay/`.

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

**Mode fantôme (Ghost Mode):** toggle `ACTIVE` ↔ `PAUSED` on relay + device. While PAUSED, the app unsubscribes from the alias mailbox (`setBlindIndexes([])`) and the relay **drops enqueue** via `isAliasMailboxActive` while still sending `forward_ack` (same observable result as an empty mailbox — does not leak paused vs missing). Conversations already accepted stay. This is **not** network disappearance: the WebSocket may remain open.

**Local profile:** SecureStore (`OX_ALIAS_PROFILE`). Legacy `@` aliases are migrated to a new `OX-` mint.

---

## Double ratchet / PQ hybrid

**Production 1-1 DMs use this.** `src/network/messaging.ts` → `prepareOutboundDmCrypto` / `tryDecryptInboundPqDm` in `pqDmSession.ts` → `encryptPqRatchetDm` / `decryptPqRatchetDm`. Wire format `pq-double-ratchet-v1`. Sessions are created at friend accept (`handshakeSignaling` + hybrid `session_init`). Legacy `dmCrypto` (ECDH root + epochs) remains for bootstrap / migration until both peers have exchanged hybrid inits.

**Status:** **Actif — live DM path.** This is **not** Signal Protocol (no X3DH, no Signed PreKeys, no prekey bundles).

| Piece | Detail |
|-------|--------|
| Location | `src/crypto/pq-double-ratchet/` + `src/network/pqDmSession.ts` |
| Hybrid KEX | Ephemeral X25519 ECDH + **ML-KEM-768** encapsulation (`@noble/post-quantum`) |
| Combiner | `Combined_Secret = HKDF-Extract(salt, SS_X25519 \|\| SS_ML-KEM768)` (`KDF.ts` `combineHybridSecrets`) |
| Root / chains | `deriveRootAndChainKeys` then symmetric ratchet `ratchetChainKey` (MESSAGE / NEXT HKDF infos) |
| Body cipher | AES-GCM **or** XChaCha20-Poly1305 |
| Wire | `pq-double-ratchet-v1` — `session_init` then `message` with `n` / `pn` / hybrid header / body |
| Skipped keys | Max 1000, TTL 7 days (`MAX_SKIPPED_MESSAGE_KEYS`, `SKIPPED_KEY_MAX_AGE_MS`) |
| Persistence | SecureStore prefix `ox.pq.ratchet.v1.{conversationId}` ; `wipeState` on emergency wipe / duress |
| Tests | `__tests__/pq-double-ratchet.test.ts` — `npm run test:pq-ratchet` |

**What it improves:** stronger per-message PFS / partial post-compromise on established DM bodies; hybrid KEX resistance to a future CRQC on the ECDH part alone.

**What it does not fix:** onion-in-one-process, HMAC alias limitations, mailbox subscribe-without-proof, plaintext moderation reports, ICE `all`, public Train wagon key, Tor absence, web/Expo Go storage, FLAG_SECURE vs a camera, malware / RAM dump. Groups remain Sender Keys. Migration windows still use dmCrypto epochs.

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

1. **Preferred path:** hybrid PQ Double Ratchet after friend accept + `session_init` exchange (`pqDmSession.ts`).
2. **Fallback / migration:** shared root = X25519 ECDH + HKDF (`MEDUSA-OX-DM-ROOT-v1`) with session epochs (`dmCrypto.ts`) until both peers advertise hybrid inits.
3. Rotation helpers do **not** rotate the long-term identity (that would break fingerprints / QR / friends).
4. Compromising the identity X25519 secret still matters for **pre-migration** roots and for any peer still on dmCrypto. Established ratchet sessions have stronger chain PFS.

### Groups

Same onion delivery; payload sealed once with the sender’s chain key, copied to each peer. No Signal-style skipped-message catch-up.

### Media (OXMEDIA:2 + vault)

Chat: strip metadata → chunk AES-GCM → ciphertext on `PUT /media-blobs/:id` (or inline) → body is `OXMEDIA:2:` + JSON **keys only**. Vault: **always-on** sanitize via `VaultImportDispatcher` (fail-closed on residue); video = ISO BMFF atom remux (not ffmpeg); secure wipe = sandbox overwrite, not flash erase. Legacy `OXMEDIA:1:` still opens.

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
| “Like Signal Protocol” | No X3DH, no Signed PreKeys. Live DMs are a **custom hybrid PQ Double Ratchet**, not libsignal. |
| “Like Tor Browser” | Custom 3-hop WS onion in one process. Tor is optional Orbot on native, absent on web. |
| “100% anonymous” | Metadata, timing, sizes, fingerprints, mailbox subscribe-without-proof remain observable. |
| “Perfect forward secrecy everywhere” | Stronger on established PQ sessions; **weak** on dmCrypto migration / identity-tied roots / retained epoch keyring. |
| “Relay cannot see aliases” | It cannot see **plaintext** aliases. It **does** store HMAC indexes, public keys, and sealed blobs. Guessing the alias recovers the index. |
| “Safe if the phone is rooted / malware” | Out of scope — OS compromise wins. |
| “Video metadata fully erased” | Vault fail-closed where possible; chat/video strip is atom remux best-effort — **not** ffmpeg re-encode. |

Honest threat model: [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md).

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

## État actuel (août 2026)

Mises à jour importantes présentes dans ce dépôt (code + docs), pas du marketing :

| Sujet | Ce qui a changé |
|-------|-----------------|
| **DM E2E** | Double Ratchet hybride PQ (X25519 + ML-KEM-768) = chemin live via `messaging.ts` → `pqDmSession` ; `dmCrypto` = repli migration |
| **Doc crypto DM** | Nouveau [`docs/MESSAGE_E2E_CRYPTO_PATH.md`](docs/MESSAGE_E2E_CRYPTO_PATH.md) — trace saisie → chiffrement → oignon → WS → decrypt → UI |
| **Audit tests / protocoles** | [`docs/PROTOCOL_AND_DEPS_VERIFICATION.md`](docs/PROTOCOL_AND_DEPS_VERIFICATION.md) — 61/61 unit + typecheck + smoke oignon + matrice câblage + libs |
| **Audit / brief** | [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) aligné (oignon in-process, wipe@5, Ghost Mode drop enqueue, PQ live) |
| **Protocoles UI** | Catalogues `protocolCatalog` / défenses ; écrans détail + Analyse approfondie honnêtes (≠ Signal / ≠ Tor) |
| **Relay** | `forward_ack` + retry ping/reconnect ; demandes contact durcies ; Ghost Mode `isAliasMailboxActive` drop enqueue ; note relais stale |
| **Vault médias** | Sanitize **always-on** fail-closed (`VaultImportDispatcher`) ; toggle strip retiré ; grille Fichiers `numColumns` corrigée (liste 1 / grille N) |
| **Coffre / lock** | PIN Argon2id v2 + word guard 3/12 ; pavé embrouillé ; wipe@5 (`PIN_FAIL_WIPE_AT`) |
| **Alias OX-** | Pad / settings / blind index HMAC ; Mode fantôme PAUSED |
| **Tests** | Suite `__tests__/` (PQ ratchet, alias, PIN, vault sanitize, word guard, …) |

Inventaire in-app : **Profil → Protocoles** et **Analyse approfondie**. Miroir README : [§ Analyse approfondie](#analyse-approfondie-audit-code-live).

---

## Documentation

<a id="parcours-e2e-crypto"></a>

### Parcours E2E d’un message (crypto)

**Start here for the live DM crypto path.**  
[`docs/MESSAGE_E2E_CRYPTO_PATH.md`](docs/MESSAGE_E2E_CRYPTO_PATH.md) — saisie → chiffrement PQ/classic → oignon → WebSocket → decrypt → UI (evidence-based, file/line references).

<a id="audit-protocoles-deps"></a>

### Audit tests, protocoles et dépendances

**What was tested, how, and the results.**  
[`docs/PROTOCOL_AND_DEPS_VERIFICATION.md`](docs/PROTOCOL_AND_DEPS_VERIFICATION.md) — `npm test` (61/61), typecheck app+relay, smoke oignon, protocol wiring matrix, crypto dependency audit (Expo SDK 54).

| Doc | Purpose |
|-----|---------|
| [`docs/PROTOCOL_AND_DEPS_VERIFICATION.md`](docs/PROTOCOL_AND_DEPS_VERIFICATION.md) | Audit exécuté : commandes, suites, smoke, typecheck, matrice protocoles, libs |
| [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md) | Threat model, inventory, gaps, hardening roadmap |
| [`docs/MESSAGE_E2E_CRYPTO_PATH.md`](docs/MESSAGE_E2E_CRYPTO_PATH.md) | Trace E2E DM (saisie → PQ/classic → oignon → WS → decrypt → UI), evidence-based |
| [`docs/DEV_CLIENT_ANDROID_S25.md`](docs/DEV_CLIENT_ANDROID_S25.md) | Android Studio / JAVA_HOME / Galaxy S25 Ultra |
| [`modules/tor-proxy/README.md`](modules/tor-proxy/README.md) | Orbot / SOCKS (does **not** embed libtor) |
| In-app **Protocoles** | Dual-mode inventory (`src/screens/SecurityProtocolsScreen.tsx`) |
| In-app **Analyse approfondie** | Full threat analysis (`src/screens/SecurityDeepAnalysisScreen.tsx`) — mirrored in [§ Analyse approfondie](#analyse-approfondie-audit-code-live) |
| In-app **Protocol / Defense detail** | `ProtocolDetailScreen`, `DefenseDetailScreen` + `protocolCatalog.ts` / `defenseCatalog.ts` |
| Tests | `__tests__/` — PQ DM, alias blind index, PIN wipe policy, vault sanitize |

---

## Project layout

```
src/crypto/              Identity, fingerprints, signing
src/crypto/alias/        OX- format, HMAC blind index, ownership signatures
src/crypto/pq-double-ratchet/  Hybrid PQ Double Ratchet (live DM path)
src/network/             Onion wrap, circuit, WS, Train & wagons, Tor facade
src/network/pqDmSession.ts     Ratchet session store + messaging bridge
src/network/OnionRouter.ts     Migration helper (not the send path)
src/groups/              Sender Keys / DM roots & epochs (groups + migration)
src/services/api/        AliasService → relay /alias/*
src/services/security    Vault PIN (Argon2id), word guard, emergency wipe
src/services/media/      OXMEDIA hermetic pipeline
src/vault/               Media vault import / sanitize always-on / folders
src/services/database    SQLCipher vault + decoy seed
src/storage/             SecureStore, SQLCipher
src/screens/             Chat, vault, Protocoles, Analyse approfondie, Alias (Mode fantôme)
relay/                   Fastify WS relay + aliasRegistry (Ghost Mode drop enqueue)
modules/tor-proxy/       Orbot / SOCKS assist
docs/                    Security brief, DM E2E crypto path, Android runbook
```

---

## Analyse approfondie (audit code live)

> Miroir de l’écran in-app **Analyse approfondie** (`src/screens/SecurityDeepAnalysisScreen.tsx`), Profil → Protocoles, et `SecurityProtocolsScreen`. Date d’audit : **août 2026**. Règle : tout claim trace vers un fichier. **Ne pas** vendre Signal Protocol, X3DH, Tor Browser, ou anonymat 100 %. Le Double Ratchet PQ **est** le chemin DM live.

Objectif = **maximiser le coût** pour un adversaire sous un modèle explicite — pas l’impossibilité d’interception.

### Verdict en une phrase

Les DM 1-1 de production passent par un **Double Ratchet hybride PQ** (X25519 + ML-KEM-768) via `messaging.ts` → `pqDmSession.ts`. `dmCrypto` (ECDH + époques) reste en **repli migration**. Ce n’est **pas** Signal Protocol. L’oignon reste **in-process** ; Tor = Orbot optionnel ; le coffre médias strip **toujours ON** (fail-closed).

### 1. Systèmes & protocoles (live)

| Mécanisme | Technique | Statut honnête |
|-----------|-----------|----------------|
| BIP-39 → Argon2id → Ed25519 | 12 mots, Argon2id t=2 m=16 MiB, id `ox:`+SHA-256 | **Actif** — KDF volontairement « mobile-faible » |
| **DM live (PQ ratchet)** | `pq-double-ratchet-v1` · X25519 + ML-KEM-768 · AES-GCM / XChaCha20 | **Actif** — `messaging.ts` → `encryptPqRatchetDm` / `decryptPqRatchetDm`. Init à l’acceptation d’ami |
| DM bootstrap / migration | X25519 ECDH → HKDF → époques → AES-GCM (`dmCrypto.ts`) | **Actif en repli** jusqu’à `session_init` hybride — PFS **faible** sur ce chemin |
| Sender Keys | HMAC-SHA256 chain → AES-GCM, nonce déterministe | **Actif — groupes seulement**. Pas de skipped-key catch-up. Pas Signal. |
| Oignon 3 hops | 3× (X25519 éphémère + HKDF ONION + AES-GCM) | **Actif** — unwrap **dans un seul process Fastify**. Seeds hop souvent publics. **≠ Tor** |
| Onion ACK | `sendOnionAwaitAck` + ping / reconnect | **Actif** — contact n’est pas marqué envoyé sans `forward_ack` |
| Tor | Orbot / SOCKS · `modules/tor-proxy` · pas de libtor | **Web : non.** Expo Go : module absent. Natif : optionnel |
| Train & wagons | 2048 octets / ~500 ms | **Actif**. Uniformise les **tailles**, pas le timing. Clé wagon = hash d’un label **public** |
| Alias OX- | HMAC-SHA256(sel serveur, alias lowercase) | **Actif**. Sel **pas** par utilisateur. Alias connu ⇒ index recalculable |
| Mode fantôme | `PAUSED` ; unsub client + `isAliasMailboxActive` drop enqueue | **Actif client + relais**. ACK sans fuite paused vs absent. WS peut rester ouvert |
| Mailbox ami | Onion vers index HMAC ; accept = clés + init ratchet | **Actif**. Subscribe fingerprint **sans** preuve Ed25519 |
| OXMEDIA:2 + vault | Strip chat ; vault sanitize **always-on** fail-closed | **Actif**. Vidéo = remux atomes (pas ffmpeg). Wipe = overwrite sandbox |
| SQLCipher / SecureStore / PIN | Argon2id PIN v2 · word guard 3/12 · wipe@5 · pavé embrouillé | **Natif prebuild** pour SQLCipher. Web SecureStore = localStorage |
| FLAG_SECURE / hold-to-reveal | Masques JS ; FLAG Android ; flou iOS | **Partiel**. Web stub. Caméra externe / OS rooté hors scope |
| VoIP | Signalisation AES-GCM. ICE `all` par défaut | Expo Go : signalisation seule. Host/srflx **autorisés** → fuite IP possible |

### 2. Double Ratchet PQ — chemin live

```
src/network/messaging.ts
  → prepareOutboundDmCrypto / tryDecryptInboundPqDm   (pqDmSession.ts)
  → encryptPqRatchetDm / decryptPqRatchetDm           (pq-double-ratchet/)
```

1. KEX hybride : ECDH X25519 **et** encapsulation ML-KEM-768.
2. Combiner : `Combined_Secret = HKDF-Extract(salt, SS_X25519 || SS_ML-KEM768)`.
3. Chaînes send/recv + skipped keys (max 1000, TTL 7 j).
4. Wire `pq-double-ratchet-v1` : `session_init` puis `message { n, pn, header, body }`.
5. Emergency wipe / duress → `wipeState` des sessions indexées.

**Ce que le ratchet apporte :** PFS / PCS partielle sur sessions établies ; résistance quantique sur le KEX hybride (ML-KEM-768).

**Ce que le ratchet ne corrige pas :** oignon in-process, HMAC d’alias, seal = f(alias), subscribe sans preuve, reports plaintext, ICE `all`, Train clé publique, Tor absent, SQLCipher web/Go, caméra / malware. Groupes = Sender Keys.

### 3. Failles / angles d’attaque

| # | Angle | Domaine | Détail code-backed |
|---|--------|---------|-------------------|
| 1 | Relais malice / oignon 1 process | Anonymat | `processOnionCircuit` unwrap 3 hops dans **un** Fastify. Seeds hop publics |
| 2 | Mailbox sans preuve | Anonymat | `subscribe` par fingerprint sans challenge Ed25519 |
| 3 | Migration dmCrypto / keyring | Crypto | Racines legacy re-dérivables ; ~64 époques peuvent rester |
| 4 | HMAC alias + seal | Anonymat | Sel de protocole. Seal demandes ≈ `HKDF(SHA-256("seal:" + alias))` |
| 5 | Ghost Mode ≠ disparition | Relais | Drop enqueue OK ; WS / timing peuvent rester visibles |
| 6 | Train | Anonymat | Tailles uniformes ; timing corrélable ; clé wagon publique |
| 7 | VoIP ICE `all` | Anonymat | host/srflx → fuite IP malgré signalisation AES-GCM |
| 8 | SecureStore web | Local | localStorage, pas Keychain |
| 9 | Pas SQLCipher web/Go | Local | Historique mémoire ; leurre / duress limités |
| 10 | `ws://` | Relais | Contenu E2EE opaque ; métadonnées / MitM LAN |
| 11 | Reports modération | Relais | `POST /moderation/report` stocke **`messageBody` en clair** |
| 12 | Strip vidéo / wipe | Local | Atom remux ≠ ffmpeg ; wipe sandbox ≠ flash erase |
| 13 | Session ouverte | Local | UI lisible. RAM / cold boot hors portée Hermes |

### 4. Solutions P0–P2

#### P0 — haut ROI

| ID | Tâche | Gap |
|----|-------|-----|
| **P0.1** | Auth subscribe mailbox (Ed25519 sur nonce relais) | Observateur qui poll les fingerprints |
| **P0.2** | Reports sans plaintext | Opérateur lit `messageBody` |
| **P0.3** | Seeds relais non déterministes + `wss` + pinning | Clés hop dérivables + MitM `ws://` |
| **P0.4** | Seal contact ≠ f(alias seul) — ECDH sous blind index | Alias connu ⇒ ouvrir les demandes |
| **P0.5** | Honnêteté Expo Go + bannières vault | Confusion Go/natif |
| **P0.6** | Aligner claims marketing restants | Ne pas vendre Signal / Tor-grade / Enclave magique |

#### P1 — mois

| ID | Tâche | Notes |
|----|-------|-------|
| **P1.1** | Durcir migration dmCrypto → PQ (timeout / re-handshake) | PQ déjà live |
| **P1.2** | Ne plus archiver N époques (ou sceller l’historique) | Trade-off lecture offline |
| **P1.3–4** | Argon2id plus fort natif ; entry≠middle≠exit multi-host | Toujours ≠ Tor |
| **P1.5–7** | Tor/SOCKS réel ; `iceTransportPolicy: relay` ; TURN prod | RN WS ≠ SOCKS seul |
| **P1.8** | Sender Keys : fenêtre skipped keys | Groupes seulement |

#### P2 — long terme

| ID | Tâche | Limite |
|----|-------|--------|
| **P2.1** | Évaluer lib Signal ou MLS | Gros rewrite — ne pas bricoler |
| **P2.2** | Tor / Snowflake **optionnel** | Métadonnées app restent |
| **P2.4** | Sealed sender / min. métadonnées | Design protocol |
| **P2.6** | Isolate secrets hors JS | Limites Hermes |

`npx expo prebuild && npx expo run:android|ios` achète SQLCipher, FLAG_SECURE, WebRTC média, Orbot **optionnel**. Ça n’achète **ni** Tor-grade, **ni** Signal Protocol (X3DH). Le ratchet PQ est **déjà** sur les DM.

### 5. Matrice forensic & espionnage

| Attaque | Aujourd’hui (web / Expo Go) | Après durcissement / natif | Piste |
|---------|----------------------------|----------------------------|-------|
| Écoute Wi‑Fi (contenu) | **Protégé** (AES-GCM / ratchet) | Protégé | wss pour les meta |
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
| Compromis identité LT | **Partiel** (ratchet live · legacy migration) | Durcir migration P1.1 | Signal/MLS P2.1 si rewrite |
| Coercition PIN | **Partiel** (sans SQLCipher) | Principal / leurre / duress + wipe@5 | Shake natif |
| Malware / root | **Non couvert** | Non couvert | Hors portée app |

### 6. Modèle de menace (honnête)

**Dans le scope :** observateur réseau passif, relais curieux **sans** clés user, extraction disque verrouillé (**natif**), shoulder surfing basique, coercition légère (PIN leurre / duress / wipe@5).

**Hors scope :** labo mémoire, malware/root, adversaire Tor-grade, caméra externe, anonymat absolu.

**Max réaliste :** E2EE contenu (PQ ratchet sur DM établis) + (après durcissement) coffre SQLCipher, auth mailbox, reports sans clair, oignon multi-op — jamais « 100 % anonyme / ininterceptable ».

Écran in-app : Profil → **Analyse approfondie**. Inventaire : Profil → expander **Protocoles** et **Protocoles de sécurité**. Brief IA : [`docs/SECURITY_HARDENING_BRIEF_FOR_AI.md`](docs/SECURITY_HARDENING_BRIEF_FOR_AI.md).

---

## License

See [`LICENSE`](LICENSE). Confirm the copyright holder before a public release if it still reflects an upstream Expo template.

---

*README claims should match the live send/receive path. PQ Double Ratchet = production DMs; dmCrypto = migration / bootstrap only.*