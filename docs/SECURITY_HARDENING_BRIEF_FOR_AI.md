# MEDUSA OX — Brief de durcissement sécurité (pour IA d’implémentation)

**Repo :** `C:\Users\emime\Projects\medusa-ox`  
**Date d’audit code :** 2026-08-12  
**Stack :** Expo SDK 54 · React Native · TypeScript · relais Node local  
**UI produit alignée :** `src/screens/SecurityProtocolsScreen.tsx` (toggle *Aujourd’hui web/Expo Go* ↔ *Build natif prebuild*)

> **Règle absolue pour toute IA :** ne pas inventer Signal Protocol, X3DH, Double Ratchet, Tor, Secure Enclave obligatoire, ou anonymat « 100 % ». Tout claim doit tracer vers un fichier. Objectif = **maximiser le coût** pour un adversaire sous un modèle explicite — pas l’impossibilité d’interception.

---

## 1. Executive summary

MEDUSA OX est une messagerie **data-only** (pas d’OTP SMS / Twilio) avec :

- Identité **BIP-39 → Argon2id → Ed25519** (+ X25519 dérivé) ;
- Contenu **AES-256-GCM** (DM, groupes style Sender Keys, médias OXMEDIA, vault PIN) ;
- Transport **oignon maison 3 hops** sur **WebSocket** (≠ Tor) ;
- Découverte contact par **alias à index aveugle SHA-256** ;
- Coffre local **SQLCipher** + **SecureStore** (natif) ; dégradé web / Expo Go.

**Posture réelle aujourd’hui :** chiffrement de bout en bout **réel** pour le contenu message/média face à un observateur réseau passif et face à un relais qui ne détient pas les clés utilisateur. En revanche :

- Ce n’est **pas** Signal Protocol ;
- L’oignon 3 hops en dev est **simulation in-process** (seeds déterministes publics) ;
- La **PFS est faible** (racine DM liée à l’identité longue durée + keyring d’époques) ;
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
| Coercition légère | PIN leurre / contrainte (natif + SQLCipher) |

### 2.2 Hors scope (ne pas promettre)

- Labo forensics mémoire (appareil déverrouillé, dump RAM, cold boot) ;
- Malware / root / jailbreak / OS hostile ;
- Adversaire réseau mondial Tor-grade (corrélation timing multi-AS) ;
- Caméra externe filmant l’écran ;
- Compromission des clés d’identité longue durée **et** conservation des époques locales ;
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
| DM AES-GCM | `src/network/dmCrypto.ts` |
| Racine DM / époques / Sender Keys | `src/groups/senderKeys.ts` |
| Envoi / portes ami | `src/network/messaging.ts` |
| Rotation époques | `src/services/security/keyRotation.ts` |
| Contrôle epoch | `src/services/security/keyEpochControl.ts` (si présent) |

### 3.3 Oignon + réseau

| Rôle | Fichiers |
|------|----------|
| Couches oignon client | `src/network/onion.ts` |
| Circuit 3 hops | `src/network/circuit.ts` |
| Directory | `src/network/directory.ts` |
| Config WS / Expo Go LAN | `src/network/config.ts` |
| WebSocket client | `src/network/websocket.ts` |
| Relais | `relay/src/index.ts`, `relay/src/onion.ts`, `relay/src/keys.ts`, `relay/src/mailbox.ts` |

### 3.4 Vault / PIN / DB

| Rôle | Fichiers |
|------|----------|
| SQLCipher open/refuse | `src/storage/sqlcipher.ts`, `src/services/database/dbManager.ts` |
| Wrap key | `src/storage/dbKey.ts` |
| Fallback mémoire Expo Go | `src/storage/conversationMemory.ts` |
| Vault PIN / leurre / duress | `src/services/security/securityVault.ts` |
| UI lock / shake | `src/screens/LockScreen.tsx`, `src/screens/SecuritySettingsScreen.tsx` |
| Gate | `src/screens/VaultGateScreen.tsx` |

### 3.5 Médias

| Rôle | Fichiers |
|------|----------|
| OXMEDIA hermétique | `src/services/media/hermeticMediaMessage.ts`, `streamingMediaCipher.ts`, `hermeticPipeline.ts` |
| Strip EXIF | `src/services/media/metadataStripper.ts` |
| Validation | `src/services/security/mediaValidator.ts`, `safeMediaDecoder.ts` |
| Coffre médias | `src/vault/mediaCrypto.ts`, `mediaVault.ts`, `mediaMemory.ts` |

### 3.6 Friends / alias / invites

| Rôle | Fichiers |
|------|----------|
| Blind index alias | `src/services/contactService.ts` |
| Handshake E2EE | `src/services/handshakeSignaling.ts` |
| Graphe amis | `src/friends/*` |
| QR / tokens | `src/invites/*` |

### 3.7 Appels

| Rôle | Fichiers |
|------|----------|
| Signalisation E2EE | `src/services/callSignaling.ts` |
| Plateforme WebRTC | `src/services/webrtcPlatform.native.ts`, `.web.ts` |
| Service | `src/services/webrtcService.ts` |
| TURN | `src/services/turnConfig.ts` |

### 3.8 Protection écran / visuelle

| Rôle | Fichiers |
|------|----------|
| FLAG_SECURE | `src/security/screenProtection.ts` (+ `.web.ts` stub) |
| Hook | `src/security/useScreenSecurity.ts` |
| Détection capture | `src/services/security/screenCaptureDetector.ts` |
| Overlay / sensors | `src/hooks/useVisualProtection.ts` |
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
| Profil statut SQLCipher | `src/screens/ProfileScreen.tsx` |

---

## 4. Protocoles réellement utilisés (code-backed)

### 4.1 Présents

| Mécanisme | Détail technique | Où |
|-----------|------------------|-----|
| BIP-39 | 12 mots, 128 bits, wordlist EN `@scure/bip39` | `mnemonic.ts` |
| Argon2id | t=2, m=16 MiB, p=1, dkLen=32, salt `MEDUSA-OX-IDENTITY-v1` | `keygen.ts` |
| Ed25519 | seed = sortie Argon2 ; signatures | `keygen.ts`, `sign.ts` |
| X25519 | `toMontgomerySecret(ed25519Seed)` | `keygen.ts` |
| Network ID | `ox:` + SHA-256(pubkey Ed25519) | `fingerprint.ts` |
| DM root | ECDH X25519 → HKDF-SHA256 (`MEDUSA-OX-DM-ROOT-v1`) | `senderKeys.ts` |
| DM epoch | HKDF(root, `epoch:N`, `MEDUSA-OX-DM-EPOCH-v1`) ; anciennes gardées | `senderKeys.ts`, `keyRotation.ts` |
| DM cipher | AES-256-GCM, nonce 12 aléatoire | `dmCrypto.ts` |
| Sender Keys | HMAC-SHA256 chain → message key ; nonce déterministe SHA-256 prefix | `senderKeys.ts` |
| Oignon | 3× (X25519 éphémère + HKDF `MEDUSA-OX-ONION-v1` + AES-GCM) | `onion.ts` |
| Alias blind | SHA-256(pepper ‖ 0x00 ‖ alias), pepper `MEDUSA-OX-ALIAS-BLIND-v1` | `contactService.ts` |
| Vault PIN | PBKDF2-SHA256 ~120k → AES-GCM wrap ; 3 slots SecureStore | `securityVault.ts` |
| SQLCipher | expo-sqlite `useSQLCipher` + wrap key 256-bit | `sqlcipher.ts` |
| SecureStore | Keychain/Keystore `WHEN_UNLOCKED_THIS_DEVICE_ONLY` | `secureStore.ts` |
| OXMEDIA:2 | clé média éphémère + chunks AES-GCM ; enveloppe dans chat E2EE | `services/media/*` |
| Appels | signalisation AES-GCM sous racine DM ; média DTLS-SRTP (stack WebRTC) | `callSignaling.ts`, WebRTC |
| Screen | `expo-screen-capture` FLAG_SECURE / iOS capture shield | `screenProtection.ts` |

### 4.2 Explicitement **absents** (ne pas « upgrader » silencieusement)

- Signal Protocol / **X3DH** / **Double Ratchet** / Signed PreKeys / prekey bundles ;
- **Tor** / obfs4 / directory consensus / multi-relay indépendants ;
- PFS forte per-message (ratchet) ;
- Sender Key catch-up / skipped keys hors-séquence ;
- Preuve de possession Ed25519 au `subscribe` mailbox ;
- Strip vidéo/DOCX parfait (pas de ffmpeg) ;
- `mlock` / wipe mémoire OS ;
- Secure Enclave **obligatoire** à chaque lecture SecureStore (seed v2 = device-bound sans `requireAuthentication` per-get).

---

## 5. Matrice d’évaluation : Web / Expo Go vs Build natif (prebuild)

| Contrôle | Web | Expo Go | Native prebuild (`expo prebuild` + `run:*`) |
|----------|-----|---------|-----------------------------------------------|
| E2EE AES-GCM messages | Oui | Oui | Oui |
| Oignon 3 hops WS | Oui (localhost) | Oui (LAN) | Oui |
| SQLCipher | **Refusé** → mémoire | **Refusé** → mémoire | **Actif** |
| SecureStore HW | **Non** (localStorage) | **Oui** Keychain/Keystore | **Oui** |
| Biométrie session | Non (unlock free) | Oui si hardware | Oui si hardware |
| FLAG_SECURE / capture | **Non** (stub) | Partiel / quirks module | **Actif** si module OK |
| Hold-to-reveal / masques JS | Oui | Oui | Oui (+ native) |
| Shake-to-wipe | **Non** | Possible (accel) | Oui si option |
| Vault PIN leurre DB | Dégradé | Limité sans SQLCipher | Principal / leurre / contrainte |
| WebRTC média VoIP | Navigateur OK | **Non** (signalisation seule) | **Oui** `react-native-webrtc` |
| Push wake appel | N/A | Stub | Améliorable hors Expo Go |
| IAP réel | Non | Mock | StoreKit / Play |

**Commandes natif :**

```bash
npx expo prebuild
npx expo run:android   # ou run:ios sur macOS
```

---

## 6. Surfaces d’attaque & faiblesses connues

### 6.1 Réseau / relais

1. **Seeds relais déterministes** `SHA256("MEDUSA-OX-RELAY-{ENTRY|MIDDLE|EXIT}-v1")` dans `relay/src/keys.ts` — toute personne avec le code dérive les clés privées des hops.
2. **Unwrap in-process** des 3 hops (`relay/src/index.ts`) — oignon cosmétique en monolithe.
3. **`ws://` non forcé `wss://`** — MITM transport possible sur LAN hostile (contenu E2EE opaque, métadonnées non).
4. **Subscribe mailbox par fingerprint sans preuve** — un tiers peut s’abonner et observer timing/volume des blobs.
5. **TURN démo** credentials (`turnConfig.ts`) — environnement prod doit les remplacer.

### 6.2 Crypto / PFS

6. **Racine DM = f(identité long-terme, conversationId)** — compromission de `x25519SecretKey` ⇒ re-dérivation des racines historiques (si pairs connus).
7. **Keyring d’époques** (`previousEpochs`, cap ~64) — rotation ≠ forward secrecy Signal.
8. **Argon2id mobile-faible** (16 MiB / t=2) — accélère brute-force offline de phrases faibles.
9. **Sender Keys** : pas de catch-up ; nonce déterministe OK si `msgNum` unique, fragile si divergence d’état / replay.

### 6.3 Alias / discovery

10. **Pepper public** — blind index recalculable si alias connu/deviné.
11. **Seal demande contact dérivé de l’alias** (`handshakeSignaling.ts`) — connaître l’alias ⇒ potentiellement déchiffrer les demandes.

### 6.4 Local / forensics

12. Web / Expo Go : historique **non SQLCipher**.
13. `wipeBytes` JS best-effort ; caches image / GC hors contrôle.
14. Session seed en RAM jusqu’au lock.
15. Appareil déverrouillé + session ouverte = lecture UI.

### 6.5 Médias / UI

16. Vidéo / DOCX strip **best-effort** sans ffmpeg.
17. QR invite = **capability** (token + clés) — logs, clipboard, screenshots.
18. Hold-to-reveal / FLAG_SECURE ≠ caméra externe.

### 6.6 Modération

19. **`messageBody` en clair** dans les reports relais — contredit le modèle « serveur ne voit jamais le texte » pour ce chemin.

### 6.7 Documentation trompeuse potentielle

20. `goldenRules.ts` peut sur-vendre Secure Enclave / biometric-gated — **source de vérité** = `secureStore.ts` + `identityStore.ts`.

---

## 7. Protections déjà présentes vs gaps

### Présent (à préserver)

- E2EE contenu (AES-GCM) + auth intégrée ;
- Pas de dépendance SMS ;
- Index aveugle alias (pas de map alias clair sur relais) ;
- Portes DM / appels tant que pas « amis » ;
- OXMEDIA : clés dans canal E2EE, blob opaque côté relais ;
- Profil leurre / duress (natif) ;
- Refuse SQLCipher plutôt que SQLite clair en Expo Go ;
- Inventaire UI honnête dual-mode ;
- TURN relay-only (pas de P2P STUN) pour limiter fuite IP directe.

### Gaps prioritaires

| Gap | Impact |
|-----|--------|
| Oignon mono-opérateur + seeds publics | Anonymat réseau faible |
| Pas d’auth mailbox | Corrélation / DoS / eavesdrop metadata |
| PFS faible | Compromis identité = historique |
| Reports plaintext | Fuite contenu via modération |
| Seal = f(alias) | Discovery hostile si alias faible |
| Web/Expo Go storage | Fuite locale facile |
| Pas Tor / pas multi-hop réel | Corrélation AS possible |
| Argon2 faible | Offline attack sur mnemonic |

---

## 8. Roadmap de durcissement (P0 / P1 / P2)

> Cadre : « Augmenter le coût pour adversaire X sous modèle Y ». Rien n’est 100 % anonyme ni ininterceptable.

### P0 — Correctifs à haut ROI (semaines)

| ID | Tâche | Adversaire / modèle | Fichiers cibles |
|----|-------|---------------------|-----------------|
| P0.1 | **Auth subscribe mailbox** : challenge Ed25519 (sig sur nonce relais) avant delivery | Observateur qui poll les fingerprints | `websocket.ts`, `relay/src/index.ts` |
| P0.2 | **Reports modération chiffrés** ou redactés (hash / excerpt côté client, pas `messageBody` clair) | Opérateur relais | `moderation/report.ts`, `relay/src/index.ts` |
| P0.3 | **Seeds relais non déterministes** en prod + documenter que le monolithe ≠ multi-op ; option `wss://` + pinning | MITM / lecteur du repo | `relay/src/keys.ts`, `config.ts` |
| P0.4 | **Seal contact ≠ f(alias seul)** : ECDH vers clé publiée sous blind index, ou OP RF opaque | Qui connaît/devine l’alias | `handshakeSignaling.ts`, `contactService.ts` |
| P0.5 | **Garde-fous runtime** : bannière / blocage soft si `appOwnership === 'expo'` pour features « coffre » ; CTA prebuild | User confond Expo Go et natif | `VaultGateScreen`, `SecurityProtocolsScreen` (déjà partiel) |
| P0.6 | Aligner `goldenRules.ts` sur SecureStore réel (pas de claim Enclave faux) | Confusion audit | `goldenRules.ts` |

### P1 — Renforcement crypto / anonymat (mois)

| ID | Tâche | Notes honnêtes |
|----|-------|----------------|
| P1.1 | **Ratchet DM** (au minimum : ephemerals per-message ou chain ratchet) | Breaking protocol ; viser coût post-compromise — pas « Signal compatible » sauf design complet |
| P1.2 | **Ne plus garder N époques indéfiniment** ou sceller l’historique sous clé distincte rotative | Trade-off UX lecture offline |
| P1.3 | **Argon2id plus fort** sur build natif (↑ m/t) + migration versionnée | Mobile battery/time |
| P1.4 | **Déploiement multi-process / multi-host** entry≠middle≠exit, clés distinctes, directory authentifié | Premier pas vers anonymat réseau réel ; **toujours ≠ Tor** |
| P1.5 | Padding / size buckets messages | Coût corrélation tailles |
| P1.6 | Rate-limit + proof-of-work léger sur subscribe / media upload | DoS relais |
| P1.7 | Remplacer credentials TURN démo ; rotation | Prod |
| P1.8 | Sender Keys : skipped keys window bornée | Sync groupes |

### P2 — Durcissement avancé / long terme

| ID | Tâche | Limite scientifique |
|----|-------|---------------------|
| P2.1 | Évaluer adoption **Signal Protocol** (lib signal) ou MLS | Gros rewrite ; ne pas bricoler un faux Double Ratchet |
| P2.2 | Transport via Tor / Snowflake **en option** | Métadonnées app toujours ; UX + légal |
| P2.3 | Re-encode vidéo ffmpeg / MediaCodec pipeline | Binaire natif lourd |
| P2.4 | Sealed sender / metadata minimization relais | Design protocol |
| P2.5 | Attestation device / SafetyNet-like | Contournable ; privacy trade-off |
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
- [ ] Accept handshake ouvre toujours racine DM.

### P0.5 Expo Go honesty
- [ ] UI SQLCipher = indisponible Expo Go ;
- [ ] Toggle Protocoles : mode current vs native cohérent ;
- [ ] Appel Expo Go : message « média indisponible ».

### P1.1 Ratchet (quand implémenté)
- [ ] Compromis clé époque N ne déchiffre pas messages N+k (définition écrite dans le design) ;
- [ ] Interop A/B deux clients ;
- [ ] Vectors de test hex figés.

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

**Ce que prebuild n’achète pas :** Tor, Signal Protocol, PFS magique, immunité malware, multi-opérateurs oignon, strip vidéo parfait.

---

## 11. Différentiel résumé (pour l’utilisateur)

| | Aujourd’hui (web / Expo Go) | Build natif (prebuild) |
|--|----------------------------|-------------------------|
| Contenu E2EE | Oui | Oui |
| SQLCipher | Non | Oui |
| SecureStore HW | Web non / Expo Go oui | Oui |
| FLAG_SECURE | Web non / Expo Go partiel | Oui |
| Shake-to-wipe | Web non | Oui |
| VoIP média | Web oui / Expo Go non | Oui |
| Oignon ≠ Tor | Oui | Oui (inchangé) |
| Pas Signal / PFS faible | Oui | Oui (inchangé) |
| Mémoire / OS hostile | Non couvert | Non couvert |

---

## 12. Checklist rapide pour une IA qui code

1. Lire ce brief + `SecurityProtocolsScreen.tsx` + fichiers listés §3.  
2. Ne pas merger un « faux Signal ».  
3. Toute PR P0 doit inclure tests §9.  
4. Documenter breaking changes protocol (`v=` directory, enveloppes).  
5. Mettre à jour la matrice UI native vs current si le comportement change.  
6. Rester honnête dans les strings FR (Money coPilot / ton existant).

---

*Fin du brief. Source de vérité = le dépôt au commit audit ; re-vérifier les chemins avant d’implémenter.*
