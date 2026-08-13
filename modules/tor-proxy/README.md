# TorProxy native module

Expo SDK 54 / React Native **cannot** dial `WebSocket` through SOCKS5 out of the box.
This local module does **not** embed libtor. It detects **Orbot** and probes local SOCKS.

## Strategy (honest)

| Mode | What it does | Status in this repo |
| --- | --- | --- |
| **Orbot VPN** | System-wide transparent Tor (3-hop). App WS URL unchanged. | Detected via package / SOCKS; or `expo.extra.torOrbotVpn: true` |
| **External SOCKS** | Tor daemon / Orbot SOCKS on `127.0.0.1:9050` | TCP probe via native module |
| **Embedded libtor** | Native daemon inside the app | Not shipped (too heavy) |
| **Fallback** | Direct LAN WebSocket + **custom onion 3-hop** (not Tor) | Always works (current path) |

UI copy must say **« Tor 3-hop when available »** — never claim tracing is mathematically impossible.

## Native API (`TorProxy`)

- `isOrbotInstalled()` — Android PackageManager / iOS URL schemes
- `probeSocks(host, port)` — TCP connect with ~800 ms timeout
- `openOrbot()` — launch Orbot or store listing
- `getStatus()` / `bootstrap()` / `shutdown()`

## Wire-up

1. Module lives in `modules/tor-proxy` (Expo Autolinking discovers `./modules`).
2. Root `package.json` has `"tor-proxy": "file:./modules/tor-proxy"`.
3. After changing native code:

```sh
npx expo prebuild --clean
npx expo run:android
# or: npm run android
```

Expo Go will **not** include this module — use a dev client / prebuild APK (`ox.medusa.app`).

## app.json extras

```json
{
  "expo": {
    "extra": {
      "torOrbotVpn": false,
      "torEnabled": false,
      "torSocksHost": "127.0.0.1",
      "torSocksPort": 9050
    }
  }
}
```

- `torOrbotVpn: true` — trust transparent VPN (no SOCKS proof required).
- Profile → **Activer Tor (Orbot)** sets a SecureStore preference, opens Orbot, and re-probes SOCKS 9050/9150.

## JS API

```ts
import { getTorProxy } from './src/network/tor';
await getTorProxy().bootstrap();
await getTorProxy().enableOrbotAssist();
getTorProxy().subscribe((s) => console.log(s.detailFr));
```
