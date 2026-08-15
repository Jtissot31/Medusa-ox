# MEDUSA OX — Brief de durcissement sécurité (pour IA d’implémentation)

**Repo :** `C:\Users\emime\Projects\medusa-ox`  
**Date d’audit code :** 2026-08-15  
**Stack :** Expo SDK 54 · React Native · TypeScript · relais Node local (Fastify)  
**UI produit alignée :** `SecurityProtocolsScreen.tsx` · `SecurityDeepAnalysisScreen.tsx` · `protocolCatalog.ts` · README § Analyse approfondie

> **Règle absolue pour toute IA :** ne pas inventer Signal Protocol, X3DH, Tor Browser, Secure Enclave obligatoire, ou anonymat « 100 % ». Le **Double Ratchet hybride PQ est câblé** aux DM live (`messaging.ts` → `pqDmSession`) — ne pas le décrire comme « module parallèle ». Ce n’est **pas** libsignal. Tout claim doit tracer vers un fichier. Objectif = **maximiser le coût** pour un adversaire sous un modèle explicite — pas l’impossibilité d’interception.

---

## 1. Executive summary

MEDUSA OX est une messagerie **data-only** (pas d’OTP SMS / Twilio) avec :

- Identité **BIP-39 → Argon2id → Ed25519** (+ X25519 dérivé) ;
- **DM live = Double Ratchet hybride PQ** (X25519 + ML-KEM-768) ; `dmCrypto` en repli migration ; groupes **Sender Keys** ; médias / vault **AES-256-GCM** ;
- Transport **oignon maison 3 hops** sur **WebSocket** (≠ Tor) + Train & wagons ; `forward_ack` durci (ping / reconnect) ;
- Découverte contact par **alias OX- à index aveugle HMAC-SHA256** ; Ghost Mode PAUSED = unsub client + **drop enqueue** relais ;
- Coffre local **SQLCipher** + **SecureStore** (natif) ; PIN **Argon2id** + word guard + wipe@5 ; vault médias sanitize **always-on** fail-closed ;
- Dégradé web / Expo Go (pas SQLCipher).

**Posture réelle aujourd’hui :** chiffrement de bout en bout **réel** pour le contenu message/média face à un observateur réseau passif et face à un relais qui ne détient pas les clés utilisateur. En revanche :

- Ce n’est **pas** Signal Protocol (pas de X3DH / prekeys) ;
- L’oignon 3 hops de **ce relais** est **toujours unwrap in-process** (`processOnionCircuit` dans un seul Fastify ; seeds déterministes publics en dev) — pas de multi-nœud Tor ;
- PFS **forte sur sessions PQ établies** ; **faible** sur le chemin migration dmCrypto / keyring d’époques ;
- ICE VoIP = `all` par défaut (fuite IP possible) — **pas** relay-only ;
- Web / Expo Go **refusent SQLCipher** ; Expo Go **n’a pas** le média WebRTC natif ;
- Forensics mémoire, OS compromis, téléphone déjà déverrouillé = **hors portée app**.

---

## 2. Threat model

### 2.1 Dans le scope (protections ciblées)

| Adversaire | Objectif app (réaliste) |
|------------|-------------------------|
| Observateur Wi‑Fi / opérateur | Ne pas lire le plaintext message/média |
| Opérateur de relais « curieux » | Ne pas obtenir le contenu E2EE ; limiter le texte d’alias stocké |
| Relais hop intermédiaire (si un jour séparé) | Une seule couche oignon visible |
| Extraction disque téléphone verrouillé (natif) | Historique en SQLCipher + secrets en Keychain/Keystore |
| Shoulder surfing / capture OS basique (natif) | Hold-to-reveal + FLAG_SECURE / App Switcher blur |
| Coercition légère | PIN leurre / contrainte + wipe@5 (natif + SQLCipher) |

### 2.2 Hors scope (ne pas promettre)

- Labo forensics mémoire (appareil déverrouillé, dump RAM, cold boot) ;
- Malware / root / jailbreak / OS hostile ;
- Adversaire réseau mondial Tor-grade (corrélation timing multi-AS) ;
- Caméra externe filmant l’écran ;
- Compromission des clés d’identité longue durée **pendant** une fenêtre migration dmCrypto ;
- Anonymat absolu (metadata, timing, tailles, fingerprints toujours exposables).

### 2.3 Hypothèses actuelles du code

- Clients honnêtes sur le protocole crypto (pas de backdoor client) ;
- Entropy RNG plateforme (`expo-crypto` / Web Crypto) fiable ;
- Relais de **développement** = un seul process de confiance limitée (pas multi-opérateurs).

---

## 3. Architecture inventory (chemins)

### 3.1 Identité

| Rôle | Fichiers |
|------|----------|
| BIP-39 12 mots | `src/crypto/mnemonic.ts` |
| Argon2id → seed | `src/crypto/keygen.ts` (`ARGON2_IDENTITY`: t=2, m=16384, p=1) |
| Fingerprint `ox:`+SHA-256 | `src/crypto/fingerprint.ts` |
| Persist / session | `src/crypto/identityStore.ts` |
| Wipe best-effort | `src/crypto/bytes.ts` (`wipeBytes` = `fill(0)`) |
| SecureStore native | `src/storage/secureStore.ts` |
| SecureStore web | `src/storage/secureStore.web.ts` (localStorage) |
| Biométrie session | `src/storage/biometricLock.ts` (+ `.web.ts`) |

### 3.2 Messaging E2EE

| Rôle | Fichiers |
|------|----------|
| **DM live PQ ratchet** | `src/crypto/pq-double-ratchet/*`, `src/network/pqDmSession.ts` |
| Envoi / portes ami | `src/network/messaging.ts` |
| DM legacy / migration | `src/network/dmCrypto.ts` |
| Racine DM / époques / Sender Keys | `src/groups/senderKeys.ts` |
| Handshake + session_init | `src/services/handshakeSignaling.ts` |
| Rotation époques | `src/services/security/keyRotation.ts` |

### 3.3 Oignon + réseau

| Rôle | Fichiers |
|------|----------|
| Couches oignon client | `src/network/onion.ts` |
| Circuit 3 hops | `src/network/circuit.ts` |
| WebSocket + `sendOnionAwaitAck` | `src/network/websocket.ts` |
| Relais | `relay/src/index.ts`, `relay/src/onion.ts`, `relay/src/keys.ts`, `relay/src/mailbox.ts`, `relay/src/aliasRegistry.ts` |
| Tor facade | `src/network/tor/*`, `modules/tor-proxy` |
| Train & wagons | `src/network/` obfuscated transport |

### 3.4 Vault / PIN / DB

| Rôle | Fichiers |
|------|----------|
| SQLCipher open/refuse | `src/storage/sqlcipher.ts`, `src/services/database/dbManager.ts` |
| Vault PIN Argon2id / legacy PBKDF2 | `src/services/security/securityVault.ts`, `vaultPinKdf.ts` |
| Word guard | `src/services/security/wordGuard.ts` |
| Wipe@5 | `src/services/security/pinAttemptGuard.ts` (`PIN_FAIL_WIPE_AT = 5`) |
| UI lock | `src/screens/LockScreen.tsx` (pavé toujours embrouillé) |

### 3.5 Médias

| Rôle | Fichiers |
|------|----------|
| OXMEDIA hermétique | `src/services/media/hermeticMediaMessage.ts`, `streamingMediaCipher.ts` |
| Strip EXIF / chat | `src/services/media/metadataStripper.ts` |
| Coffre sanitize always-on | `src/vault/import/VaultImportDispatcher.ts`, `src/vault/sanitize/*` |
| Coffre médias | `src/vault/mediaCrypto.ts`, `mediaVault.ts` |

### 3.6 Friends / alias / invites

| Rôle | Fichiers |
|------|----------|
| Blind index HMAC | `src/crypto/alias/AliasManager.ts` (`computeBlindIndex`) |
| AliasService / Ghost Mode | `src/services/api/` + relay `aliasRegistry` |
| Handshake E2EE | `src/services/handshakeSignaling.ts` |
| Graphe amis | `src/friends/*` |

### 3.7 Appels

| Rôle | Fichiers |
|------|----------|
| Signalisation E2EE | `src/services/callSignaling.ts` |
| WebRTC | `src/services/webrtcPlatform.native.ts`, `.web.ts`, `webrtcService.ts` |
| TURN | `src/services/turnConfig.ts` — ICE défaut **`all`**, pas relay-only |

### 3.8 Protection écran / visuelle

| Rôle | Fichiers |
|------|----------|
| FLAG_SECURE | `src/security/screenProtection.ts` (+ `.web.ts` stub) |
| Hook | `src/security/useScreenSecurity.ts` |
| Règles produit | `src/security/goldenRules.ts` (**croiser** avec SecureStore réel) |

### 3.9 Modération (surface sensible)

| Rôle | Fichiers |
|------|----------|
| Report client | `src/moderation/report.ts` |
| Endpoint relais | `relay/src/index.ts` (`/moderation/report` — **plaintext `messageBody`**) |

### 3.10 UI inventaire

| Rôle | Fichiers |
|------|----------|
| Protocoles (FR, dual mode) | `src/screens/SecurityProtocolsScreen.tsx` |
| Analyse approfondie | `src/screens/SecurityDeepAnalysisScreen.tsx` |
| Catalog détails | `src/security/protocolCatalog.ts`, `defenseCatalog.ts` |
| Miroir docs | `README.md` § Analyse approfondie |

---

## 4. Protocoles réellement utilisés (code-backed)

### 4.1 Présents

| Mécanisme | Détail technique | Où |
|-----------|------------------|-----|
| BIP-39 | 12 mots, 128 bits, wordlist EN `@scure/bip39` | `mnemonic.ts` |
| Argon2id identité | t=2, m=16 MiB, p=1, dkLen=32, salt `MEDUSA-OX-IDENTITY-v1` | `keygen.ts` |
| Ed25519 / X25519 | seed = sortie Argon2 ; Montgomery | `keygen.ts`, `sign.ts` |
| Network ID | `ox:` + SHA-256(pubkey Ed25519) | `fingerprint.ts` |
| **DM PQ Double Ratchet** | X25519 + ML-KEM-768 · combiner HKDF · chaînes · skipped keys | `pq-double-ratchet/`, `pqDmSession.ts`, `messaging.ts` |
| DM bootstrap / migration | ECDH → HKDF `MEDUSA-OX-DM-ROOT-v1` → époques → AES-GCM | `dmCrypto.ts`, `senderKeys.ts` |
| Sender Keys | HMAC-SHA256 chain → message key | `senderKeys.ts` (groupes) |
| Oignon | 3× (X25519 éphémère + HKDF ONION + AES-GCM) | `onion.ts`, `relay` |
| Onion ACK | `forward_ack` + ping/reconnect | `websocket.ts` |
| Alias blind | HMAC-SHA256(sel serveur, alias lowercase) | `AliasManager.ts`, `aliasRegistry.ts` |
| Ghost Mode | PAUSED → unsub + `isAliasMailboxActive` drop enqueue | `relay/src/index.ts` |
| Vault PIN | Argon2id v2 (m=4 MiB, t=1) + pepper ; legacy PBKDF2 | `securityVault.ts`, `vaultPinKdf.ts` |
| Word guard / wipe@5 | 3-of-12 ; `PIN_FAIL_WIPE_AT = 5` | `wordGuard.ts`, `pinAttemptGuard.ts` |
| SQLCipher / SecureStore | useSQLCipher + wrap key ; Keychain/Keystore | `sqlcipher.ts`, `secureStore.ts` |
| OXMEDIA:2 + vault | Strip chat ; VaultImportDispatcher always-on fail-closed | `services/media/*`, `vault/` |
| Appels | signalisation AES-GCM ; média DTLS-SRTP ; ICE `all` | `callSignaling.ts`, WebRTC |
| Screen | `expo-screen-capture` FLAG_SECURE / iOS capture shield | `screenProtection.ts` |
| Train & wagons | 2048 o / 500 ms | obfuscated transport |

### 4.2 Explicitement **absents** (ne pas « upgrader » silencieusement)

- Signal Protocol / **X3DH** / Signed PreKeys / prekey bundles / libsignal ;
- **Tor** embarqué / obfs4 / directory consensus / multi-relay indépendants (Orbot optionnel seulement) ;
- Sender Key catch-up / skipped keys hors-séquence (groupes) ;
- Preuve de possession Ed25519 au `subscribe` mailbox ;
- Strip vidéo parfait via ffmpeg (atom remux seulement) ;
- `mlock` / wipe flash OS ;
- ICE **relay-only** par défaut ;
- Secure Enclave **obligatoire** à chaque lecture SecureStore.

---

## 5. Matrice d’évaluation : Web / Expo Go vs Build natif (prebuild)

| Contrôle | Web | Expo Go | Native prebuild (`expo prebuild` + `run:*`) |
|----------|-----|---------|-----------------------------------------------|
| E2EE PQ ratchet DM | Oui | Oui | Oui |
| Oignon 3 hops WS | Oui (localhost) | Oui (LAN) | Oui |
| SQLCipher | **Refusé** → mémoire | **Refusé** → mémoire | **Actif** |
| SecureStore HW | **Non** (localStorage) | **Oui** Keychain/Keystore | **Oui** |
| Biométrie session | Non (unlock free) | Oui si hardware | Oui si hardware |
| FLAG_SECURE / capture | **Non** (stub) | Partiel / quirks module | **Actif** si module OK |
| Hold-to-reveal / masques JS | Oui | Oui | Oui (+ native) |
| Shake-to-wipe | **Non** | Possible (accel) | Oui si option |
| Vault PIN leurre DB | Dégradé | Limité sans SQLCipher | Principal / leurre / contrainte |
| Vault sanitize always-on | Oui | Oui | Oui |
| WebRTC média VoIP | Navigateur OK | **Non** (signalisation seule) | **Oui** `react-native-webrtc` |
| ICE policy | `all` (défaut) | `all` | `all` sauf config relay |
| Tor / Orbot | Non | Non | Optionnel |

**Commandes natif :**

```bash
npx expo prebuild
npx expo run:android   # ou run:ios sur macOS
```

---

## 6. Surfaces d’attaque & faiblesses connues

### 6.1 Réseau / relais

1. **Seeds relais déterministes** `SHA256("MEDUSA-OX-RELAY-{ENTRY|MIDDLE|EXIT}-v1")` — toute personne avec le code dérive les clés des hops.
2. **Unwrap in-process** des 3 hops — oignon cosmétique en monolithe.
3. **`ws://` non forcé `wss://`** — MITM transport possible sur LAN hostile (contenu E2EE opaque, métadonnées non).
4. **Subscribe mailbox par fingerprint sans preuve** — un tiers peut s’abonner et observer timing/volume.
5. **TURN démo** credentials — prod doit les remplacer. ICE défaut = **`all`** (fuite IP).

### 6.2 Crypto / PFS

6. **Sessions PQ établies** : PFS / PCS partielle via ratchet — OK.
7. **Migration dmCrypto** : racine = f(identité LT, conversationId) ; keyring ~64 époques — PFS faible sur ce chemin.
8. **Argon2id identité mobile-faible** (16 MiB / t=2) — accélère brute-force offline de phrases faibles.
9. **Sender Keys** : pas de catch-up ; nonce déterministe fragile si divergence d’état.

### 6.3 Alias / discovery

10. **Sel HMAC public** (protocole) — blind index recalculable si alias connu/deviné.
11. **Seal demande contact dérivé de l’alias** — connaître l’alias ⇒ potentiellement déchiffrer les demandes.
12. **Ghost Mode** drop enqueue OK — ce n’est pas une disparition (WS / timing).

### 6.4 Local / forensics

13. Web / Expo Go : historique **non SQLCipher**.
14. `wipeBytes` JS best-effort ; wipe vault = overwrite sandbox ≠ flash erase.
15. Session seed en RAM jusqu’au lock ; appareil déverrouillé = lecture UI.

### 6.5 Médias / UI

16. Vidéo strip = remux atomes best-effort / fail-closed vault — pas ffmpeg.
17. QR invite = **capability** (token + clés).
18. Hold-to-reveal / FLAG_SECURE ≠ caméra externe.

### 6.6 Modération

19. **`messageBody` en clair** dans les reports relais.

### 6.7 Documentation

20. Aligner `goldenRules.ts` / marketing restant sur SecureStore réel + claims PQ live (pas Signal).

---

## 7. Protections déjà présentes vs gaps

### Présent (à préserver)

- E2EE contenu : **PQ Double Ratchet** sur DM établis + AES-GCM ailleurs ;
- Pas de dépendance SMS ;
- Index aveugle alias HMAC + Ghost Mode drop enqueue ;
- Portes DM / appels tant que pas « amis » ;
- OXMEDIA : clés dans canal E2EE ; vault sanitize always-on ;
- Profil leurre / duress + wipe@5 + word guard (natif) ;
- Refuse SQLCipher plutôt que SQLite clair en Expo Go ;
- Inventaire UI honnête dual-mode ;
- `forward_ack` durci sur envois oignon contact.

### Gaps prioritaires

| Gap | Impact |
|-----|--------|
| Oignon mono-opérateur + seeds publics | Anonymat réseau faible |
| Pas d’auth mailbox | Corrélation / DoS / eavesdrop metadata |
| Migration dmCrypto / époques | Compromis identité = historique pré-ratchet |
| Reports plaintext | Fuite contenu via modération |
| Seal = f(alias) | Discovery hostile si alias faible |
| ICE `all` | Fuite IP VoIP |
| Web/Expo Go storage | Fuite locale facile |
| Pas Tor / pas multi-hop réel | Corrélation AS possible |
| Argon2 identité / PIN légers | Offline attack sur secrets faibles |

---

## 8. Roadmap de durcissement (P0 / P1 / P2)

> Cadre : « Augmenter le coût pour adversaire X sous modèle Y ». Rien n’est 100 % anonyme ni ininterceptable.

### P0 — Correctifs à haut ROI (semaines)

| ID | Tâche | Adversaire / modèle | Fichiers cibles |
|----|-------|---------------------|-----------------|
| P0.1 | **Auth subscribe mailbox** : challenge Ed25519 (sig sur nonce relais) avant delivery | Observateur qui poll les fingerprints | `websocket.ts`, `relay/src/index.ts` |
| P0.2 | **Reports modération chiffrés** ou redactés | Opérateur relais | `moderation/report.ts`, `relay/src/index.ts` |
| P0.3 | **Seeds relais non déterministes** + `wss://` + pinning | MITM / lecteur du repo | `relay/src/keys.ts`, `config.ts` |
| P0.4 | **Seal contact ≠ f(alias seul)** : ECDH sous blind index | Qui connaît/devine l’alias | `handshakeSignaling.ts` |
| P0.5 | **Garde-fous Expo Go** : bannière vault ; CTA prebuild | User confond Go et natif | `VaultGateScreen`, Protocoles |
| P0.6 | Aligner `goldenRules.ts` / claims restants (pas Signal / Enclave faux) | Confusion audit | `goldenRules.ts` |

### P1 — Renforcement crypto / anonymat (mois)

| ID | Tâche | Notes honnêtes |
|----|-------|----------------|
| P1.1 | **Durcir migration dmCrypto → PQ** (timeout / re-handshake) | PQ déjà live — pas un faux X3DH |
| P1.2 | **Ne plus garder N époques** ou sceller l’historique | Trade-off UX lecture offline |
| P1.3 | **Argon2id plus fort** natif (identité + PIN) | Mobile battery/time |
| P1.4 | **Multi-host** entry≠middle≠exit | Toujours ≠ Tor |
| P1.5 | Padding / size buckets messages | Coût corrélation tailles |
| P1.6 | Rate-limit + PoW léger sur subscribe / media | DoS relais |
| P1.7 | ICE `relay` + TURN prod | Remplacer credentials démo |
| P1.8 | Sender Keys : skipped keys window | Sync groupes |

### P2 — Durcissement avancé / long terme

| ID | Tâche | Limite scientifique |
|----|-------|---------------------|
| P2.1 | Évaluer **Signal Protocol** (lib signal) ou MLS | Gros rewrite |
| P2.2 | Tor / Snowflake **en option** | Métadonnées app restent |
| P2.3 | Re-encode vidéo ffmpeg / MediaCodec | Binaire natif lourd |
| P2.4 | Sealed sender / metadata minimization | Design protocol |
| P2.5 | Attestation device | Contournable |
| P2.6 | Wipe mémoire natif / isolate secrets hors JS | Hermes limits |

---

## 9. Acceptance tests (par item)

### P0.1 Auth mailbox
- [ ] Subscribe sans signature → rejeté ;
- [ ] Subscribe avec sig valide fingerprint → delivery OK ;
- [ ] Replay nonce → rejeté ;
- [ ] Client legacy clairement versionné / refusé.

### P0.2 Reports
- [ ] Payload relais ne contient plus le plaintext message ;
- [ ] Client peut toujours signaler (ID message + hash ou ciphertext) ;
- [ ] Test unitaire parse refuse `messageBody` clair.

### P0.3 Relais keys / wss
- [ ] `NODE_ENV=production` refuse seeds `MEDUSA-OX-RELAY-*-v1` hardcodés ;
- [ ] Directory expose pubkeys ≠ dérivables du label public ;
- [ ] Client refuse `ws://` hors dev flag.

### P0.4 Contact seal
- [ ] Connaissance alias seule ≠ déchiffrement demande ;
- [ ] Blind index toujours stable pour discovery ;
- [ ] Accept handshake ouvre toujours session PQ / racine DM.

### P0.5 Expo Go honesty
- [ ] UI SQLCipher = indisponible Expo Go ;
- [ ] Toggle Protocoles : mode current vs native cohérent ;
- [ ] Appel Expo Go : message « média indisponible ».

### P1.1 Migration PQ
- [ ] Peer sans `session_init` migre ou timeout documenté ;
- [ ] Compromis chaîne ratchet N ne déchiffre pas N+k (définition écrite) ;
- [ ] Vectors de test hex figés (`test:pq-ratchet`).

### Matrice plateforme (régression)
- [ ] Web : pas de crash SecureStore / screen ;
- [ ] Expo Go : refuse open SQLCipher (`reason === 'expo-go'`) ;
- [ ] Prebuild : `dbStatus.ok`, `screen.nativeReady`, WebRTC media track non-null (avec TURN).

---

## 10. Notes build natif (prebuild / dev client)

**Pourquoi prebuild est requis pour le profil « durci local » :**

| Module | Raison |
|--------|--------|
| `expo-sqlite` + SQLCipher | Binaire natif ; **bloqué** si `Constants.appOwnership === 'expo'` |
| `react-native-webrtc` | **Absent** d’Expo Go |
| `expo-screen-capture` | Meilleur sur binaire dédié (FLAG_SECURE fiable) |
| `expo-iap` | Achats réels |

**Procédure :**

```bash
npm install
npx expo prebuild
npx expo run:android
# ou
npx expo run:ios
```

Relais local :

```bash
npm run relay:install
npm run relay:start
```

Typecheck :

```bash
npm run typecheck
npm run relay:typecheck
```

**Ce que prebuild n’achète pas :** Tor-grade, Signal Protocol (X3DH), immunité malware, multi-opérateurs oignon, strip vidéo ffmpeg, ICE relay-only automatique.

---

## 11. Différentiel résumé (pour l’utilisateur)

| | Aujourd’hui (web / Expo Go) | Build natif (prebuild) |
|--|----------------------------|-------------------------|
| Contenu E2EE (PQ DM) | Oui | Oui |
| SQLCipher | Non | Oui |
| SecureStore HW | Web non / Expo Go oui | Oui |
| FLAG_SECURE | Web non / Expo Go partiel | Oui |
| Shake-to-wipe / wipe@5 | Wipe@5 oui · shake web non | Oui |
| VoIP média | Web oui / Expo Go non | Oui |
| ICE `all` (fuite IP possible) | Oui | Oui sauf config relay |
| Oignon ≠ Tor | Oui | Oui (inchangé) |
| Pas Signal (X3DH) | Oui | Oui |
| Mémoire / OS hostile | Non couvert | Non couvert |

---

## 12. Checklist rapide pour une IA qui code

1. Lire ce brief + `SecurityProtocolsScreen.tsx` + `SecurityDeepAnalysisScreen.tsx` + fichiers listés §3.  
2. Ne pas merger un « faux Signal » — le PQ ratchet custom est déjà live.  
3. Toute PR P0 doit inclure tests §9.  
4. Documenter breaking changes protocol (`v=` directory, enveloppes).  
5. Mettre à jour Protocoles / Analyse / README si le comportement change.  
6. Rester honnête dans les strings FR (pas d’anonymat 100 %, pas Tor Browser).

---

*Fin du brief. Source de vérité = le dépôt au commit audit ; re-vérifier les chemins avant d’implémenter.*
