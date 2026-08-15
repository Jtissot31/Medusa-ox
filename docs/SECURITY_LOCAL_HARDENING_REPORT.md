# Rapport — durcissement local (RAM / DB / delivery ack)

Date : 2026-08-15  
Branche : `main`  
Périmètre : hygiène RAM des messages, audit SQLCipher, `delivery_ack` via PQ ratchet, transport store-safe.

---

## 1. Changements effectués

### Task 1 — Hygiène RAM

| Fichier | Changement |
|---------|------------|
| `src/crypto/pq-double-ratchet/DoubleRatchetEngine.ts` | `encryptPqRatchetDm` encode en `Uint8Array` puis `wipeBytes` ; wipe nonce/ciphertext après hex dans `encryptMessage` |
| `src/network/dmCrypto.ts` | Wipe nonce/ciphertext après encodage hex dans `encryptDmPayload` |
| `src/network/messaging.ts` | Wipe `plaintext` outbound après envoi ; wipe buffers decrypt classic / Sender Keys / ack ; `sendDeliveryAck` wipe `ackPayload` |
| `src/screens/ConversationDetailScreen.tsx` | `purgeSensitiveUiState` : clear draft, remask reveal, `setMessages([])` au **unmount** et sur `AppState` `background`/`inactive` ; `reload()` au retour `active` |

UX : les messages restent affichés tant que l’écran est au premier plan ; purge uniquement à la sortie / mise en arrière-plan.

### Task 2 — Audit DB locale

| Élément | Résultat |
|---------|----------|
| `msgRepo.insertMessage` | Persiste `body` en TEXT dans `ox_messages` (SQL) ou Map mémoire |
| SQLCipher natif | **Oui** — `VaultGateScreen` → `openEncryptedDb()` → `PRAGMA key` (`dbManager` / `sqlcipher.ts`) → `initSqlMessageRepository(db)` ; `app.json` `useSQLCipher: true` |
| Web / Expo Go | SQLCipher **refusé** (`sqlcipher.ts` / stub web) → `initMemoryMessageRepository()` — pas de fichier SQLite clair pour l’historique |
| Fuites FS / logs | Grep : **aucune** écriture FileSystem du `body` plaintext message ; pas de `console.log` du contenu message sur le chemin chat. `moderation/report` logue une *reason*, pas le corps du message. |
| Mitigation code | Commentaire d’audit en tête de `src/messages/repository.ts` |

### Task 3 — `delivery_ack` → PQ ratchet

| Avant | Après |
|-------|--------|
| Toujours classic `encryptDmPayload(root, …)` | DM : `prepareOutboundDmCrypto` → PQ si session active ; classic **migration only**. Groupes : classic inchangé (pas de session PQ sur id groupe) |
| Ingest ack = classic decrypt | PQ via `tryDecryptInboundPqDm` si enveloppe `pqRatchet` ; sinon classic |

Tor / Orbot optionnel **conservé** (store-safe). Aucun stub HTTP plaintext mort trouvé à supprimer ; relais reste WebSocket (`getRelayWsUrl()` → `ws://` ou `wss://` selon config).

### Task 4 — Docs

- Ce rapport : `docs/SECURITY_LOCAL_HARDENING_REPORT.md`
- Parcours E2E mis à jour : `docs/MESSAGE_E2E_CRYPTO_PATH.md` (Étape Affichage/Nettoyage + gap delivery_ack fermé)

---

## 2. Limites honnêtes

1. **Strings JS / Hermes** : `wipeBytes` ne s’applique qu’aux `Uint8Array`. `draft`, `ChatMessage.body` et le texte passé à React restent des strings — le GC peut conserver des copies. Clear d’état = réduire la surface, pas un wipe mémoire OS.
2. **Historique at-rest** : le plaintext local vit en SQLCipher (natif) ou en RAM (web/Go) pour l’UX — hors scope d’un wipe à la fermeture d’écran.
3. **`inactive` iOS** : un passage Control Center peut vider brièvement la liste puis `reload()` au retour `active`.
4. **Oignon / Tor** : inchangé — WS direct ; Orbot VPN transparent possible côté OS sans SOCKS forcé dans le client.

---

## 3. Confirmation store-safe

- **Pas** de SOCKS5 / Tor forcé sur le chemin DM.
- Relais : WebSocket standard (`RelayWebSocketClient` → `new WebSocket(getRelayWsUrl())`) ; TLS/`wss://` quand l’URL est configurée ainsi ; HTTP helper pour directory/health uniquement.
- Pas de sandbox bypass.
- Module Tor optionnel (Orbot) inchangé — non requis pour le chat.

---

## 4. Audit SQLCipher (synthèse)

```
Build natif (prebuild + expo run)
  └─ openEncryptedDb / openVaultDatabase
       └─ PRAGMA key = wrap key (SecureStore)
            └─ initSqlMessageRepository → backend: 'sqlcipher'

Expo Go / web
  └─ openEncryptedDb → ok:false
       └─ initMemoryMessageRepository → backend: 'memory'
```

Conclusion : sur le chemin qui stocke les messages en natif, SQLCipher **est** câblé. Sur web/Expo Go, pas de SQLCipher — mitigation = mémoire process, pas de SQLite non chiffré pour l’historique chat.

---

## 5. Fichiers touchés

- `src/crypto/pq-double-ratchet/DoubleRatchetEngine.ts`
- `src/network/dmCrypto.ts`
- `src/network/messaging.ts`
- `src/screens/ConversationDetailScreen.tsx`
- `src/messages/repository.ts`
- `docs/MESSAGE_E2E_CRYPTO_PATH.md`
- `docs/SECURITY_LOCAL_HARDENING_REPORT.md` (nouveau)
