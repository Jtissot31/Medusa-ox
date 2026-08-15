# Parcours E2E d’un message DM — MEDUSA OX

Document d’audit **strictement fondé sur le code source actuel** du dépôt.  
Périmètre : messages privés 1-1 (DM). Les groupes (Sender Keys) sont mentionnés seulement quand le même fichier les croise.

**Sources principales :**  
`src/screens/ConversationDetailScreen.tsx` → `src/network/messaging.ts` → `src/network/pqDmSession.ts` / `src/network/dmCrypto.ts` → `src/crypto/pq-double-ratchet/*` → `src/network/onion.ts` → `src/network/websocket.ts` → `relay/src/index.ts` (`processOnionCircuit`) → retour inbound via `src/services/relayIngest.ts`.

**Non-revendications (absences vérifiées) :**
- Pas de protocole Signal (pas de X3DH / prekeys dans ce chemin).
- Pas de Tor Browser ; le WebSocket DM n’ouvre **pas** de tunnel SOCKS5.
- Pas d’API `mlock` / Secure Enclave pour isoler le texte du message.
- Les strings JS (Hermes) ne peuvent pas être effacées de façon cryptographique du GC ; le code fait un *best-effort* (`wipeBytes` sur `Uint8Array`, clear d’état UI).

---

## 1. PHASE CHIFFREMENT ET ENVOI (Outbound)

### Étape 1 — Saisie et Isolation

| Élément | Preuve code |
|--------|-------------|
| **Fichier UI** | `src/screens/ConversationDetailScreen.tsx` |
| **État** | `const [draft, setDraft] = useState('')` — chaîne JS React classique |
| **Envoi** | `onSend` → `sendConversationMessage(identity, conversationId, draft.trim())` puis `setDraft('')` |
| **Isolation** | **Aucune.** Pas de Secure Enclave, pas de `mlock`, pas de buffer isolé. Le texte est une `string` JS (Hermes / V8). |

Dans `sendConversationMessage` (`src/network/messaging.ts`) :
1. Le plaintext est aussi passé tel quel à `msgRepo.insertMessage({ … body: text … })` **avant** le chiffrement réseau (historique local en clair côté coffre messages).
2. `const plaintext = utf8(text)` produit un `Uint8Array` via `TextEncoder` (`src/crypto/bytes.ts` → `utf8`).

`wipeBytes` (`src/crypto/bytes.ts`) ne s’applique qu’aux `Uint8Array` (`bytes.fill(0)`). Commentaire explicite : *« JS strings cannot be wiped »*. Le `draft` React et le `body` stocké restent des strings.

---

### Étape 2 — Dérivation de Clé et Ratchet

Point d’entrée : `sendConversationMessage` → branche `conversation.kind === 'dm'` → `prepareOutboundDmCrypto` (`src/network/pqDmSession.ts`).

#### Chemin A — Double Ratchet hybride PQ (chemin live préféré)

`prepareOutboundDmCrypto` :
1. `ensurePqRatchetSession` charge ou crée l’état ratchet (`loadRatchetState` / `createInitiatorSession` / `createResponderSession`).
2. Si l’état existe → `encryptPqRatchetDm(state, text)` (`DoubleRatchetEngine.ts`).
3. Sinon → mode **`dm-crypto-migrate`** (voir chemin B).

**Rôle initiator/responder (migration) :** `pqRatchetRole` compare les fingerprints (sans préfixe `ox:`) — le plus petit lexicographique est initiator.  
**Exception friend-accept :** à l’acceptation d’ami, l’accepter est forcé initiator via `establishPqRatchetAsInitiator` ; le premier message PQ entrant sans état local récupère en responder via `establishResponderForInboundPq` (clés hybrides pending), **sans** réinventer le rôle FP.

**Opérations crypto du ratchet d’envoi** (`performHybridRatchetSend` / `encryptMessage`) :

| Opération | Module | Appel exact |
|-----------|--------|-------------|
| Génération paire hybride | `@noble/curves/ed25519.js` `x25519` + `@noble/post-quantum/ml-kem.js` `ml_kem768.keygen` | `generateHybridKeyPair` |
| DH éphémère | `x25519.getSharedSecret(ephSecret, remote.x25519PublicKey)` | `performHybridRatchetSend` |
| KEM PQ | `ml_kem768.encapsulate(remote.mlKemPublicKey, …)` | idem |
| Combiner | `HKDF-Extract(salt, SS_X25519 \|\| SS_ML-KEM768)` via `@noble/hashes/hkdf.js` `extract` + `sha256` | `combineHybridSecrets` (`KDF.ts`) |
| Root + chain | `HKDF-Extract(combined, currentRoot)` puis `HKDF-Expand` infos `MEDUSA-OX-PQ-RATCHET-ROOT-v1` / `…-CHAIN-v1` | `deriveRootAndChainKeys` |
| Message key | HKDF full sur chain key, infos `MEDUSA-OX-PQ-RATCHET-MSG-v1` / `…-NEXT-v1` | `ratchetChainKey` |
| Persist | SecureStore / fallback | `persistRatchetState` → `saveRatchetState` |

Skipped keys : max **1000**, TTL **7 jours** (`MAX_SKIPPED_MESSAGE_KEYS`, `SKIPPED_KEY_MAX_AGE_MS` dans `RatchetState.ts`).

**Cipher suite par défaut à l’init :** `'aes-gcm'` (`createInitiatorSession` / `sessionInitFromPair`). `'xchacha20'` est accepté sur le wire (`isUsableSessionInit`) mais le chemin d’établissement courant annonce `aes-gcm`.

#### Chemin B — Repli classic `dmCrypto` (migration)

Si `ensurePqRatchetSession` renvoie `null` (pas encore de `session_init` pair) :
- Mode `dm-crypto-migrate` : on publie `pqSessionInit` (pubs hybrides locales) et le corps est scellé en classic.
- Racine : `deriveDmRootKey(identity.x25519SecretKey, peer.x25519PublicKeyHex, conversationId)` dans `src/groups/senderKeys.ts` :
  - `x25519.getSharedSecret`
  - `hkdf(sha256, shared, utf8(conversationId), utf8('MEDUSA-OX-DM-ROOT-v1'), 32)`
- Époque : `deriveDmEpochKey(root, epoch)` — epoch 0 = copie de la racine ; sinon HKDF info `MEDUSA-OX-DM-EPOCH-v1`, salt `epoch:N`.
- `encryptDmForSend` → `encryptDmPayload(epochKey, plaintext)`.

---

### Étape 3 — Chiffrement Actuel

#### PQ (`encryptPqRatchetDm` → `encryptMessage` → `encryptWithMessageKey`)

- **AES-GCM** : `@noble/ciphers/aes.js` `gcm(messageKey, iv)` — nonce 12 octets (`randomBytes` `@noble/hashes/utils.js`).
- **XChaCha20-Poly1305** (si `state.cipher === 'xchacha20'`) : `@noble/ciphers/chacha.js` `xchacha20poly1305` — nonce 24 octets.

Wire envelope :
```ts
{ protocol: 'pq-double-ratchet-v1', wireJson: <JSON payload kind:message> }
```
Sur `SealedMessageEnvelope` : `ciphertextHex` / `nonceHex` = placeholders `'00'` (`PQ_RATCHET_PLACEHOLDER_*`) ; le vrai AEAD est dans `pqRatchet.wireJson`.

#### Classic (`encryptDmPayload`)

- Uniquement **AES-256-GCM** (`gcm` `@noble/ciphers/aes.js`), nonce 12 octets.
- Pas de XChaCha sur ce chemin.

Après scellement : `wipeKey(root)` / wipe des clés d’époque (buffers) — **pas** wipe de la string `text`.

---

### Étape 4 — Transit Réseau

1. **`wrapOnionPacket(circuit, peer.fingerprint, envelope)`** (`src/network/onion.ts`)  
   Trois couches `sealLayer` :
   - Éphémère : `expo-crypto` `getRandomBytesAsync(32)` + `x25519.getPublicKey` / `getSharedSecret`
   - Clé couche : `hkdf(sha256, shared, undefined, utf8('MEDUSA-OX-ONION-v1'), 32)`
   - AEAD : `gcm(key, nonce12).encrypt(JSON.stringify(OnionPlain))`
   - Ordre : exit → middle → entry (emballage)

2. **`client.sendOnionAwaitAck(cell)`** (`src/network/websocket.ts`)  
   - Envoie `{ type: 'onion_forward', cell }` via **`sendControlJson`** → `this.ws.send(JSON.stringify(obj))` **en clair sur le WebSocket**.
   - **Ne passe pas** par `ObfuscatedTransport` / Train & wagons (réservé à `sendRawJson` quand le wagon tient).
   - Attend `forward_ack` (timeout, ping, un retry reconnect).

3. **Relais** `relay/src/index.ts` → `processOnionCircuit(entryCell)` :
   - Unwrap entry → middle → exit **dans le même process Fastify** (`unwrapOnionLayer` × 3).
   - Commentaire code : *« Simulate entry → middle → exit unwrap chain in-process »*.
   - Exit : `enqueueSealed` + push `delivery` au destinataire ; ACK `forward_ack` avec hops.

4. **Tor / SOCKS**  
   - `ensureCircuitAndConnect` / `RelayWebSocketClient.connect` appellent `getTorProxy().bootstrap()` en best-effort.
   - Socket : `new WebSocket(getRelayWsUrl())` — URL directe.
   - Message UI TorProxy : *« WS sans tunnel SOCKS »*.
   - **Conclusion :** le chemin d’envoi DM oignon **n’utilise pas** Tor SOCKS5. Un VPN Orbot transparent (OS) pourrait encapsuler le trafic sans que le code WS le configure.

5. **Train & wagons** (`ObfuscatedTransport`) : AES-GCM 2048 octets, clé défaut `SHA-256('MEDUSA-OX-TRAIN-WAGON-v1')`. **Hors chemin critique** de `onion_forward` (contrôle JSON immédiat).

---

## 2. PHASE RÉCEPTION ET DÉCHIFFREMENT (Inbound)

### Étape 1 — Réception Socket

1. Relais pousse des frames `delivery` avec `blobs` (`websocket.ts` parse `type === 'delivery'`).
2. UI / host : `ConversationDetailScreen`, `ConversationsHub`, `IncomingCallHost`, etc. → `ingestRelayDeliveries` (`src/services/relayIngest.ts`).
3. Filtrage : call_signal, handshake, delivery_ack séparés ; le reste → `ingestDeliveryBlobs`.
4. `ingestDeliveryBlobs` sérialise via `ingestChain` (anti-course PQ).
5. `parseSealedEnvelope(blob.sealedEnvelopeJson)` (`onion.ts`) — validation structurelle `v === 1`, présence PQ ou ciphertext/nonce.

Blocklist : `isBlocked` / `isBlockedCached` — drop silencieux.

---

### Étape 2 — Validation et Intégrité

| Contrôle | Où | Effet |
|----------|-----|--------|
| Identité conversation DM | `assertDmConversationIdentity` + `deterministicDmConversationId` | Échec → `IDENTITY_RESYNC_FR` |
| Heal membres / clés | `ensureInboundDmConversation` | Met à jour X25519 peer depuis envelope |
| `pqSessionInit` | `isUsableSessionInit` + `notePeerSessionInit` | Persiste pubs hybrides peer |
| Envelope PQ | `isPqRatchetEnvelope` (`protocol === 'pq-double-ratchet-v1'`) | Branche decrypt PQ |
| AEAD | `gcm.decrypt` / `xchacha20poly1305.decrypt` | Tag GCM / Poly1305 — échec = throw |
| Duplicate / skip | « Message déjà traité ou clé expirée » | Drop bénin (`isBenignDuplicateDecrypt`) |
| Classic multi-époque | `decryptDmWithKeyring` + `decryptionEpochCandidates` | Essaie époques jusqu’à succès |

Le relais **ne valide pas** l’intégrité E2EE : il ne voit que l’enveloppe scellée opaque après unwrap oignon.

---

### Étape 3 — Déchiffrement en Mémoire

Ordre dans `ingestDeliveryBlobsUnlocked` (DM) :

1. **`tryDecryptInboundPqDm`** (`pqDmSession.ts`)  
   - Si pas d’enveloppe PQ → `null` (repli classic), éventuellement establish ratchet pour le prochain outbound.  
   - Si PQ sans état local → `establishResponderForInboundPq`.  
   - `decryptPqRatchetDm` → `decryptMessage` → `decryptWithMessageKey` → `TextDecoder` → **string** `body`.  
   - Buffer plaintext `Uint8Array` wipe via `wipeBytes(pt)` après decode ; la **string** retournée n’est pas wipeable.

2. **Sinon classic** : `deriveDmRootKey` + `decryptDmWithKeyring` → `decryptDmPayload` (`gcm.decrypt`) → `body = new TextDecoder().decode(pt)`.  
   Wipe de `root` / epoch keys ; pas de wipe de `body` string.

3. Persist : `msgRepo.insertMessage({ body, … })` — plaintext en SQLCipher **ou** mémoire (`src/messages/repository.ts`).

4. Accusé : `sendDeliveryAck` — sur **DM**, préfère le ratchet PQ actif (`prepareOutboundDmCrypto` / `encryptPqRatchetDm`) ; classic `encryptDmPayload` en migration. Sur **groupe**, classic uniquement (pas de session PQ sur l’id groupe).

---

### Étape 4 — Affichage et Nettoyage

| Aspect | Réalité code |
|--------|----------------|
| Affichage | `ConversationDetailScreen` liste `m.body` via `messageBodyForDisplay` → `TgMessageBubble` → `HoldToRevealMessage` |
| Hold-to-reveal | Overlay / animation Reanimated (`revealProgress` 0→1). **Masque UI uniquement** — le plaintext reste dans le modèle `ChatMessage.body` et en base **tant que l’écran est au premier plan** |
| Fermeture / arrière-plan | `purgeSensitiveUiState` : `setDraft('')`, remask reveal, `setMessages([])` au **unmount** et sur `AppState` `background` / `inactive`. Au retour `active`, `reload()` restaure l’historique depuis le dépôt. **Limitation** : les strings JS déjà allouées ne sont pas wipeables du GC Hermes |
| Éphémère | `eraseAt` + `purgeExpired` / timer UI — suppression logique de lignes, **pas** wipe RAM OS |
| `wipeState` ratchet | Existe pour zéroïser l’état crypto (EmergencyWipe / erreurs sync) — **pas** appelé à la fermeture du chat pour le texte |
| Transit crypto | Buffers `Uint8Array` plaintext / clés d’époque wipe via `wipeBytes` après encrypt/decrypt sur les chemins DM / ack / groupe |

**Verdict Étape 4 :** purge d’état UI (draft + buffers messages affichés) à la fermeture / arrière-plan — **implémentée** ; wipe OS-grade des strings JS — **impossible / non revendiqué**.

---

## 3. INDEX DES DÉPENDANCES CRYPTOGRAPHIQUES

Fonctions / primitives tierces effectivement importées sur le chemin message (et oignon associé).

| Opération | Fichier appelant | Module d’origine | Symbole |
|-----------|------------------|------------------|---------|
| AES-GCM encrypt/decrypt (PQ message) | `src/crypto/pq-double-ratchet/PQCryptoPrimitives.ts` | `@noble/ciphers/aes.js` | `gcm` |
| XChaCha20-Poly1305 (PQ option) | idem | `@noble/ciphers/chacha.js` | `xchacha20poly1305` |
| X25519 keygen / ECDH (PQ) | idem | `@noble/curves/ed25519.js` | `x25519.getPublicKey`, `getSharedSecret` |
| ML-KEM-768 keygen / encap / decap | idem | `@noble/post-quantum/ml-kem.js` | `ml_kem768` |
| Random bytes (Noble) | idem | `@noble/hashes/utils.js` | `randomBytes` |
| HKDF Extract/Expand/full (PQ KDF) | `src/crypto/pq-double-ratchet/KDF.ts` | `@noble/hashes/hkdf.js` | `extract`, `expand`, `hkdf` |
| SHA-256 / SHA-512 (HKDF hash) | idem | `@noble/hashes/sha2.js` | `sha256`, `sha512` |
| AES-GCM (classic DM) | `src/network/dmCrypto.ts` | `@noble/ciphers/aes.js` | `gcm` |
| X25519 + HKDF DM root/epoch | `src/groups/senderKeys.ts` | `@noble/curves/ed25519.js`, `@noble/hashes/hkdf.js`, `@noble/hashes/sha2.js` | `x25519`, `hkdf`, `sha256` |
| AES-GCM + X25519 + HKDF oignon client | `src/network/onion.ts` | `@noble/ciphers/aes.js`, `@noble/curves/ed25519.js`, `@noble/hashes/hkdf.js`, `@noble/hashes/sha2.js`, `expo-crypto` | `gcm`, `x25519`, `hkdf`, `sha256`, `getRandomBytesAsync` |
| Unwrap oignon relais | `relay/src/onion.ts` | mêmes Noble | `gcm`, `x25519`, `hkdf`, `sha256` |
| AES-GCM wagons (hors chemin onion_forward) | `src/network/ObfuscatedTransport.ts` | `@noble/ciphers/aes.js`, `@noble/hashes/sha2.js`, `expo-crypto` | `gcm`, `sha256`, `getRandomBytesAsync` |
| HMAC Sender Keys (groupes) | `src/groups/senderKeys.ts` | `@noble/hashes/hmac.js` | `hmac` + `sha256` |
| Wipe buffer best-effort | `src/crypto/bytes.ts` (+ appelants) | local | `wipeBytes` → `Uint8Array.fill(0)` |

**Non utilisés sur ce chemin DM** (présents ailleurs ou absents) :
- `react-native-quick-crypto` — **pas** importé dans `pq-double-ratchet/` ni `dmCrypto.ts`
- `tweetnacl` / libsodium — **pas** sur ce chemin
- Helpers SOCKS5 (`src/network/tor/Socks5.ts`) — **pas** branchés sur `new WebSocket(getRelayWsUrl())`

---

## Schéma résumé (DM)

```
[UI draft string]
    → insertMessage(body clair local)
    → prepareOutboundDmCrypto
         ├─ pq-ratchet: encryptPqRatchetDm (X25519+ML-KEM-768, HKDF, AES-GCM|XChaCha)
         └─ migrate: encryptDmForSend (ECDH→HKDF root/epoch → AES-GCM)
    → wrapOnionPacket (3× X25519+HKDF+AES-GCM)
    → WS onion_forward (JSON contrôle, pas SOCKS, pas wagon)
    → Fastify processOnionCircuit (3 unwrap in-process)
    → mailbox delivery
    → ingestRelayDeliveries → ingestDeliveryBlobs
         ├─ tryDecryptInboundPqDm
         └─ sinon decryptDmWithKeyring
    → insertMessage(body clair) → HoldToReveal (masque UI)
    → unmount / AppState background: purgeSensitiveUiState (draft + messages UI)
    → delivery_ack: PQ ratchet si session, sinon classic migrate
```

---

## Gaps explicitement constatés

1. Plaintext DM = string JS + persistence locale (SQLCipher/mémoire) — pas d’isolation hardware.
2. Tor SOCKS non utilisé pour le WebSocket d’envoi/réception DM.
3. Les 3 hops oignon sont simulés dans un seul process — pas de multi-nœud réel.
4. `onion_forward` contourne Train & wagons.
5. Purge UI à unmount/background : clear d’état React + remask — **pas** wipe GC des strings Hermes.
6. `wipeBytes` best-effort sur buffers ; strings / GC Hermes non couverts.
7. Clé wagon défaut = SHA-256 d’un label public (si Train activé pour d’autres frames).
