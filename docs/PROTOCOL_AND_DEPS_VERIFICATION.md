# Audit tests, protocoles et dépendances

**Date :** 2026-08-15  
**Branche :** `main`  
**Doc canonique :** ce fichier (`docs/PROTOCOL_AND_DEPS_VERIFICATION.md`)  
**Méthode :** exécution réelle des commandes + lecture de code ; **aucun résultat inventé**.

---

## Résumé exécutif

| Catégorie | Résultat |
|-----------|----------|
| Unit tests (`npm test`) | **72 pass / 0 fail / 0 skip** (26 suites) |
| Typecheck app | **PASS** |
| Typecheck relay | **PASS** |
| Smoke oignon | **PASS** |
| Audit câblage protocoles | **Câblés** (voir §3) |
| Audit libs crypto | **OK** — aucune inventée ; Expo SDK **54** aligné |

**Verdict :** tout ce qui a été exécuté passe. Protocoles majeurs présents et branchés. Couverture unitaire étendue (Ghost, Train/wagons, `delivery_ack`). Lacunes restantes honnêtes = Tor device / SQLCipher runtime / oignon hors smoke.

---

## 1. Tout ce qui a été testé — comment — résultats

### 1.1 Checks exécutés (commandes)

| # | Quoi | Comment (commande) | Résultat | Compteurs |
|---|------|--------------------|----------|-----------|
| A | Suite unitaire app | `npm test` → `tsx --test __tests__/**/*.test.ts` | **PASS** | tests **72** · suites **26** · fail **0** · cancelled **0** · skipped **0** · todo **0** |
| B | Typecheck TypeScript (app) | `npm run typecheck` → `tsc --noEmit` | **PASS** | exit 0 |
| C | Typecheck TypeScript (relay) | `npm run typecheck --prefix relay` | **PASS** | exit 0 |
| D | Smoke circuit oignon | `node relay/scripts/smoke-onion.mjs` (relais déjà sur `127.0.0.1:8787`) | **PASS** | `forward_ack` entry→middle→exit · 1 delivery · `OK smoke onion` |
| E | Audit câblage protocoles | Lecture code vs `protocolCatalog` + chemins live | **N/A (audit)** | matrice §3 |
| F | Audit imports / deps crypto | `package.json` + scan `from '…'` | **N/A (audit)** | 0 module inventé · table §4 |

### 1.2 Suites unitaires (détail de A)

| Suite (nom TAP) | Fichier | Tests | Pass | Fail | Skip | Comment testé |
|-----------------|---------|------:|-----:|-----:|-----:|---------------|
| ox-alias | `alias-blind-index.test.ts` | 7 | 7 | 0 | 0 | HMAC blind index, ownership, regen |
| alias handshake session | `alias-handshake-session.test.ts` | 4 | 4 | 0 | 0 | conversation id + ECDH DM root |
| delivery_ack PQ preferred | `delivery-ack.test.ts` | 2 | 2 | 0 | 0 | ack PQ + fallback dmCrypto migrate |
| Ghost Mode client unsubscribe | `ghost-mode.test.ts` | 1 | 1 | 0 | 0 | PAUSED → indexes `[]` (contrat unsub) |
| Ghost Mode relay drop enqueue | `ghost-mode.test.ts` | 1 | 1 | 0 | 0 | `isAliasMailboxActive` ACTIVE/PAUSED |
| ObfuscatedTransport wagon crypto | `obfuscated-transport.test.ts` | 4 | 4 | 0 | 0 | pack/unpack 2048, interop relay |
| ObfuscatedTransport queue / metronome | `obfuscated-transport.test.ts` | 3 | 3 | 0 | 0 | enqueue limit, real→dummy beat, drop |
| oxAliasPad | `ox-alias-pad.test.ts` | 4 | 4 | 0 | 0 | format / backspace pad UI |
| lockoutUntilForFailCount + backoff + auth error | `pin-attempt-guard.test.ts` | 4 | 4 | 0 | 0 | wipe threshold 5, backoff expo |
| pq-dm messaging wire | `pq-dm-messaging.test.ts` | 1 | 1 | 0 | 0 | envelope `pq-double-ratchet-v1` |
| pq-double-ratchet | `pq-double-ratchet.test.ts` | 4 | 4 | 0 | 0 | 2-way, OOO, tamper, wipeState |
| pqRatchetRole + friend-accept + migration + tamper + classic GCM | `pq-protocol-e2e.test.ts` | 7 | 7 | 0 | 0 | chemin messaging / session |
| shuffleNumpadDigits | `secure-numpad-shuffle.test.ts` | 2 | 2 | 0 | 0 | permutation pavé |
| detectVaultImportKind + purge + audio + OOXML + Ogg | `vault-import-sanitize.test.ts` | 21 | 21 | 0 | 0 | sanitize / fail-closed gates |
| vaultPinKdf | `vault-pin-kdf.test.ts` | 3 | 3 | 0 | 0 | params Argon2id + dual-read |
| wordGuard | `word-guard.test.ts` | 5 | 5 | 0 | 0 | banque FR 12 mots / hash set |

**Sous-total unitaires : 72 pass / 0 fail / 0 skip.**

Nouveaux depuis audit 61 : `delivery-ack`, `ghost-mode`, `obfuscated-transport` (+ stubs RN pour Node).

### 1.3 Non exécuté / hors périmètre (honnête)

| Élément | Pourquoi pas exécuté | Impact |
|---------|----------------------|--------|
| Tests device / Expo Go / prebuild natif | Pas d’appareil / build dans cette session | SQLCipher runtime non prouvé ici |
| Suite Tor / Orbot | Orbot + build natif requis | Tor reste « optionnel » documenté seulement |
| Unit test oignon wrap (hors smoke) | Smoke seul | Pas de filet unitaire onion wrap |
| `ensureDecoyTrafficStarted` E2E UI | Pas de runner RN | Câblé dans ConversationsHub ; unit = ObfuscatedTransport |

**Aucun test n’a échoué.** Les lignes ci-dessus sont des **absences**, pas des fails.

---

## 2. Comment relancer (reproductibilité)

```bash
# Depuis la racine du dépôt (branche main)
npm test
npm run typecheck
npm run typecheck --prefix relay

# Relais doit répondre sur :8787 (ex. npm run relay:start dans un autre terminal)
node relay/scripts/smoke-onion.mjs
# équivalent : npm run smoke --prefix relay
```

---

## 3. Matrice protocoles (claims → live wiring)

Légende : **Present** = `protocolCatalog` (ou claim voisin). **Wired** = chemin code live. **Tested** = couvert par `npm test` et/ou smoke de cette session.

| Protocole / claim | Present | Wired | Tested | Preuves / notes |
|-------------------|---------|-------|--------|-----------------|
| **PQ Double Ratchet (X25519 + ML-KEM-768)** | Oui | Oui | Oui (unit) | `src/crypto/pq-double-ratchet/*` ; DM via `messaging.ts` / `pqDmSession`. Suites pq-* |
| **Onion (3 hops WS, unwrap in-process)** | Oui | Oui | Smoke oui / unit non | `src/network/onion.ts` ; smoke **PASS** |
| **Alias blind index (HMAC-SHA256)** | Oui | Oui | Oui (unit) | Client + `relay/src/aliasRegistry.ts` |
| **Ghost Mode (PAUSED)** | Oui | Oui | Oui (unit) | Client unsub contrat + `isAliasMailboxActive` drop enqueue |
| **Vault sanitize always-on** | Oui | Oui | Oui (unit partiel) | `vault-import-sanitize.test.ts` |
| **PIN Argon2id + wipe@5** | Oui | Oui | Partiel | Policy/KDF testés ; pas d’E2E wipe |
| **delivery_ack chemin PQ** | Oui | Oui | Oui (unit) | `delivery-ack.test.ts` — PQ preferred + classic migrate |
| **Decoy / Train & wagons** | Oui | Oui | Oui (unit) | `ObfuscatedTransport` + vault `ensureDecoyTrafficStarted` + WS `startTransport` |
| **Tor optionnel seulement** | Oui | Oui (optionnel) | Non | `tor-proxy` ; WS sans SOCKS agent |

### Double-check session (écarts fermés / restants)

1. **`ensureDecoyTrafficStarted` branché** — `ConversationsHub` après `loadIdentity` ; WS `onopen` → `startTransport` (idempotent). Catalog / goldenRules / UI alignés.
2. **`delivery_ack` PQ** — code live + unit tests (préféré PQ, fallback dmCrypto).
3. **Ghost / Train** — unit tests ajoutés. Tor / oignon unitaire / SQLCipher runtime : toujours hors périmètre.
4. **`goldenRules.ts`** — mis à jour : DM hybrides X25519 + ML-KEM-768 ; dmCrypto = migration ; oignon WS live (≠ Tor).
5. **SQLCipher** — configuré (`useSQLCipher: true`) — runtime natif non validé ici.

---

## 4. Audit bibliothèques

### Imports inventés ?

Scan `from '…'` sous `src/`, `__tests__/`, `relay/src/`, `relay/scripts/` : **aucun module hors** `package.json` / builtins / Expo / `@noble` / `@scure` / deps relay. Stubs de test : `__tests__/stubs/{react-native,expo-crypto}.mjs` (Node only).

| Claim « package » | Réalité installée | Status |
|-------------------|-------------------|--------|
| Argon2id | `@noble/hashes` → `argon2.js` | **OK** |
| ML-KEM-768 | `@noble/post-quantum` → `ml-kem.js` | **OK** |
| SQLCipher | `expo-sqlite` + `useSQLCipher: true` | **OK** |
| Tor | `tor-proxy` (`file:./modules/tor-proxy`) | **OK** |

### Table deps crypto / sécurité

| Package | Version lock | Utilisé où | Status |
|---------|--------------|------------|--------|
| `@noble/ciphers` | 2.3.0 | AES-GCM, XChaCha20 | **OK** |
| `@noble/curves` | 2.3.0 | X25519 | **OK** |
| `@noble/ed25519` | 3.1.0 | Identité / signatures | **OK** |
| `@noble/hashes` | 2.3.0 | SHA-256, HMAC, HKDF, Argon2id, PBKDF2 | **OK** |
| `@noble/post-quantum` | 0.7.0 | ML-KEM-768 | **OK / risk faible** (pré-1.0) |
| `@scure/bip39` | 2.3.0 | Mnemonic | **OK** |
| `expo-crypto` | 15.0.9 | RNG / helpers SDK 54 | **OK** |
| `expo-secure-store` | 15.0.8 | Secrets | **OK** |
| `expo-sqlite` | 16.0.10 | SQLCipher natif si binaire | **OK** (conditionnel) |
| `react-native-get-random-values` | 1.11.0 | CSPRNG polyfill | **OK** |
| `tor-proxy` | 0.1.0 local | Orbot / SOCKS probe | **OK** |
| Relay `@noble/ciphers|curves|hashes` | 2.3.0 | Oignon / wagon / alias | **OK** |

### Expo SDK 54 (AGENTS.md)

| Élément | Valeur | Alignement |
|---------|--------|------------|
| `expo` | 54.0.36 | **Oui** |
| `react` / `react-native` | 19.1.0 / 0.81.5 | Cohérent Expo 54 |
| `babel-preset-expo` | ~54.0.10 | **Oui** |

Docs Expo : https://docs.expo.dev/versions/v54.0.0/

---

## 5. Verdict final

- **Checks exécutés : 100 % pass** (72/72 unit + 2 typechecks + smoke oignon).
- **Protocoles majeurs : présents et câblés** ; Ghost / Train / `delivery_ack` désormais unit-testés.
- **Libs : réelles, non inventées** ; Expo 54 OK.
- **Prêt commit** — non poussé (demande utilisateur).

---

*Audit agent — session 2026-08-15 (suite Lead Security : goldenRules + decoy wiring + tests).*
