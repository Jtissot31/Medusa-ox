# MEDUSA OX — Phase 5

Réseau de chat anonyme chiffré. **100 % data. Zéro telecom.**

Projet aligné sur **Expo SDK 54** (compatible Expo Go courant).

## Phases livrées (1–5)

- **Phase 1** — SecureStore + biométrie, SQLCipher, protection d’écran
- **Phase 2** — Identité ZK (BIP-39 / Argon2id / Ed25519 / X25519) + clavier sécurisé
- **Phase 3** — Invitations 1-on-1 / groupe par QR, Sender Keys local
- **Phase 4** — Relais WebSocket chiffrés, routage oignon 3 hops, messages éphémères
- **Phase 5** — UI Dark Premium Minimaliste, IAP, blocage local, signalement volontaire

## UI (Phase 5)

Charte **Dark Premium Minimaliste** :

| Token | Valeur |
| --- | --- |
| bg-primary | `#090A0F` |
| bg-surface | `#12141D` |
| bg-input | `#1A1D2B` |
| accent-cyber | `#00FF88` |
| accent-shield | `#5B67F7` |
| text / muted | `#FFFFFF` / `#8F96A3` |
| danger | `#FF453A` |

Composants : `src/components/ui/` (`OxButton`, `OxCard`, `OxModal`, `OxScreen`, …).

Écrans : coffre, onboarding identité, hub conversations, chat (éphémère + clavier sécurisé), invitations QR, paramètres (sécurité, IAP, blocage).

## Module D — conformité

1. **Bloquer** — ignore 100 % local des K_pub (`src/moderation/blocklist.ts`) en 1-on-1 et groupes (ingest + affichage).
2. **Signaler** — déchiffre le message ciblé et POST `/moderation/report` (stub relais). Bannissement possible par K_pub sans identité réelle.
3. **IAP** — `expo-iap` (StoreKit / Play Billing). Sur Expo Go : dégradation + simulation OX Plus avec copy FR claire.

## Structure

```
src/theme/              Tokens Dark Premium
src/components/ui/      Bibliothèque de composants
src/iap/                Abonnements + mock Expo Go
src/moderation/         Blocklist locale + report
src/screens/            Hub, chat, settings, invites, vault
relay/                  Stub /moderation/report (+ ban)
```

## Lancer

### Relais (terminal A)

```bash
npm run relay:install
npm run relay:start
```

Le relais écoute sur `0.0.0.0:8787` (`/ws`). Au démarrage il affiche l’URL LAN à utiliser avec Expo Go.

- **Web / simulateur** : `ws://localhost:8787/ws` (détection auto)
- **Téléphone (Expo Go)** : détection auto via l’IP du packager Expo ; sinon dans `app.json` → `expo.extra.relayWsUrl` :
  `ws://<IP_LAN_PC>:8787/ws` (ex. `ws://192.168.1.171:8787/ws`)

### App (terminal B)

```bash
npm install
npm run typecheck
npx expo start -c
```

### Appels audio WebRTC (Phase 6)

Les appels utilisent **WebRTC relay-only** (TURN, pas de STUN/P2P) + signalisation chiffrée E2EE.

| Plateforme | Audio | Comment tester |
| --- | --- | --- |
| **Web** (`npx expo start --web`) | Oui (navigateur) | Deux onglets / deux identités, micro autorisé |
| **Prebuild** (`npx expo run:android` / `run:ios`) | Oui (`react-native-webrtc`) | Deux appareils ou émulateurs + relais |
| **Expo Go** | Non (signalisation seule) | UI + chiffrement OK ; audio nécessite un build dev |

**TURN requis** — sans serveur TURN, la signalisation aboutit mais le média ne se connecte pas (`iceTransportPolicy: relay`).

Par défaut `expo.extra.turnUseOpenRelay: true` ajoute le TURN public Metered openrelay (pratique S25↔web sans coturn ; le relais public voit les IPs — désactivez en prod avec `"turnUseOpenRelay": false`).

Sur **natif**, `turn:127.0.0.1` est ignoré et remplacé par l’IP LAN Expo (comme le relais WS). Coturn local :

```bash
# Exemple coturn — credentials alignés sur app.json extra.turn*
docker run -d --network host instrumentisto/coturn \
  -n \
  --log-file=stdout \
  --lt-cred-mech \
  --user=ox-dev:ox-dev-secret \
  --realm=medusa.ox \
  --listening-port=3478
```

Ou installez coturn sur la machine hôte (port **3478** UDP/TCP). Sur téléphone USB : `npm run adb:reverse` (inclut 3478).

Prebuild audio :

```bash
npx expo prebuild
npx expo run:android   # ou run:ios sur macOS
```

### IAP natif (requis pour achats réels)

```bash
npx expo prebuild
npx expo run:android   # ou run:ios sur macOS
```

Configurez les SKUs `ox.medusa.plus.monthly` / `ox.medusa.plus.yearly` dans App Store Connect et Google Play Console.

Dans **Expo Go**, les achats réels sont impossibles : utilisez « Activer simulation OX Plus » dans Paramètres.

## Roadmap

**Phases 1–5 sont complètes.** Suite éventuelle : hardening production, annuaire multi-relais, review stores.
