# MEDUSA OX — Development Build Android (Galaxy S25 Ultra)

Runbook Windows 11 pour passer d’Expo Go à un **Development Build** (`expo-dev-client`) sur Samsung Galaxy S25 Ultra (ex. SM-S938W).

## Prérequis (une fois)

1. **Android Studio** installé (SDK déjà typiquement sous `%LOCALAPPDATA%\Android\Sdk`).
2. Variables d’environnement utilisateur (Paramètres → Variables d’environnement) :
   - `ANDROID_HOME` = `C:\Users\<vous>\AppData\Local\Android\Sdk`
   - `ANDROID_SDK_ROOT` = même valeur
   - `JAVA_HOME` = `C:\Program Files\Android\Android Studio\jbr`
   - Ajouter au `Path` : `%JAVA_HOME%\bin`, `%ANDROID_HOME%\platform-tools`
3. Sur le téléphone : **Options développeur** → **Débogage USB** et/ou **Débogage sans fil**.
4. Pilotes USB Samsung (si câble) : [Samsung USB Driver](https://developer.samsung.com/android-usb-driver) ou via Android Studio.

Vérifier :

```powershell
java -version
adb version
adb devices
```

Attendu : une ligne `device` (pas `unauthorized`). Si `unauthorized`, accepter la boîte de dialogue RSA sur le S25.

## Identifiants natifs

| Plateforme | ID |
|---|---|
| Android `applicationId` / package | `ox.medusa.app` |
| iOS `bundleIdentifier` | `ox.medusa.app` |

## Modules natifs (notes)

| Module | Rôle | Note prebuild |
|---|---|---|
| `expo-sqlite` + `useSQLCipher: true` | Coffre chiffré | Compile du C++/NDK (SQLCipher) — **nécessite un dev build**, pas Expo Go |
| `expo-screen-capture` | FLAG_SECURE / anti-capture | API JS OK en Go pour une partie ; comportement natif complet en build custom |
| `react-native-webrtc` | Appels audio | Autolinké au prebuild ; permissions micro déjà dans `app.json` |
| `expo-dev-client` | Launcher + menu debug | Plugin `launchMode: most-recent` |

Dossier `android/` généré par CNG (`expo prebuild`) ; il est dans `.gitignore`.

## Commandes quotidiennes

Dans PowerShell, depuis la racine du repo :

```powershell
# Env (si non persisté)
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"

# 1) Relais crypto (LAN)
npm run relay:start

# 2) Metro en mode dev-client
npm run start:dev
# équivalent : npm start

# 3) Build + install (1re fois long : NDK / CMake / SQLCipher)
npm run android
# ou ciblé : npx expo run:android -d SM_S938W
```

Régénérer le projet natif si `app.json` / plugins changent :

```powershell
npm run prebuild:android
# wipe seulement si nécessaire :
# npx expo prebuild --platform android --clean
```

## USB vs Wi‑Fi (Metro + relay)

### Mode USB (recommandé si Wi‑Fi capricieux)

```powershell
adb devices
npm run adb:reverse
# = adb reverse tcp:8081 tcp:8081 && adb reverse tcp:8787 tcp:8787
```

- Metro `8081` et relay `8787` sont vus depuis le téléphone comme `127.0.0.1`.
- L’auto-detect LAN du relay (`src/network/config.ts`) peut alors retomber sur loopback via reverse — c’est voulu.

### Mode Wi‑Fi (même réseau)

1. PC et S25 sur le même Wi‑Fi (pas invité / isolation client).
2. Lancer Metro : `npm run start:dev` — noter l’IP LAN (ex. `192.168.1.171:8081`).
3. Ouvrir l’app **MEDUSA OX** (dev client) → se connecter à ce serveur.
4. Relay : l’app reprend automatiquement l’hôte Expo (`Constants` / `hostUri`) pour `ws://<LAN>:8787/ws`. Si échec, forcer dans `app.json` → `extra.relayWsUrl` / `relayHttpUrl`.

Option Metro forcée :

```powershell
$env:REACT_NATIVE_PACKAGER_HOSTNAME = "192.168.1.171"
npm run start:dev
```

### Débogage sans fil (ADB)

Sur le S25 : Paramètres → Options développeur → Débogage sans fil → Appairer avec code.

```powershell
adb pair <IP>:<port_pair>
adb connect <IP>:<port_connect>
adb devices
```

## Vérification S25 Ultra

```powershell
adb devices -l
adb shell getprop ro.product.model
# Exemple attendu : SM-S938W (S25 Ultra)
```

Puis :

1. L’icône **MEDUSA OX** s’ouvre (pas Expo Go).
2. Menu développeur Expo (secouer / raccourci) disponible.
3. Fast Refresh après édition JS.
4. Relay : `npm run relay:start` + connexion WebSocket sans erreur d’hôte.

## Scripts npm

| Script | Action |
|---|---|
| `start` / `start:dev` | `expo start --dev-client` |
| `start:go` | Expo Go (legacy) |
| `android` | `expo run:android` |
| `prebuild:android` | génère `android/` |
| `adb:reverse` | reverse Metro 8081 + relay 8787 |
| `relay:start` | serveur relay local |

## Installer un APK déjà compilé

Si `run:android` a buildé mais l’ADB wireless s’est déconnecté :

```powershell
adb mdns services
adb connect <IP>:<port>
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
adb reverse tcp:8081 tcp:8081
adb reverse tcp:8787 tcp:8787
adb shell am start -n ox.medusa.app/.MainActivity
```

Cible device Expo (modèle) : `-d SM_S938W`.

## Dépannage rapide

| Symptôme | Action |
|---|---|
| `adb devices` vide | Câble data, USB debugging, ou wireless pair ; utiliser `adb` du SDK (`%ANDROID_HOME%\platform-tools`), pas un adb Desktop isolé |
| `unauthorized` | Accepter invite sur le téléphone |
| `java` introuvable | Définir `JAVA_HOME` vers le JBR Android Studio |
| Port 8081 occupé | `npx expo run:android --no-bundler` si Metro tourne déjà, ou tuer le process |
| Relay injoignable | Même Wi‑Fi, firewall Windows autorise Node, ou `adb reverse` + `npm run adb:reverse` |
| Rebuild natif requis | Changement de plugin / SQLCipher / WebRTC → `prebuild` + `run:android` |
| ADB wireless drop mid-install | `adb connect` puis `adb install -r` sur l’APK debug (ci-dessus) |
