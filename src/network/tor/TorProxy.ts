/**
 * TorProxy — bootstrap / status / SOCKS endpoint with transparent fallback.
 *
 * Strategy (honest):
 * 1. Probe native module (modules/tor-proxy): Orbot installed + SOCKS 9050/9150.
 * 2. Else treat Orbot VPN via explicit `expo.extra.torOrbotVpn` or user preference.
 * 3. Otherwise stay on direct LAN WebSocket (custom onion 3-hop still works).
 *
 * RN `WebSocket` cannot attach a SOCKS agent. Full SOCKS tunneling needs
 * react-native-tcp-socket + Socks5 helpers, or Orbot VPN (transparent).
 * UI copy: "Tor 3-hop when available" — never "impossible to trace".
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { getSecret, isSecureStoreSupported, setSecret } from '../../storage';
import { DEFAULT_TOR_SOCKS_PORTS } from './Socks5';
import { loadTorNativeBridge } from './nativeBridge';
import type {
  SocksEndpoint,
  TorBootstrapState,
  TorNativeBridge,
  TorProxyListener,
  TorStatus,
  TorTransportMode,
} from './types';

type Extra = {
  torEnabled?: boolean;
  torSocksHost?: string;
  torSocksPort?: number;
  /** Assume Orbot VPN is active (transparent routing). */
  torOrbotVpn?: boolean;
};

const TOR_ORBOT_ASSIST_KEY = 'ox.tor.orbot.assist.v1';

const DEFAULT_SOCKS: SocksEndpoint = {
  host: '127.0.0.1',
  port: DEFAULT_TOR_SOCKS_PORTS[0],
};

const DETAIL_WEB = 'Tor non supporté sur web';
const DETAIL_FALLBACK =
  'Tor non lié — relais LAN direct (installez Orbot VPN ou module tor-native)';
const DETAIL_READY = 'Tor prêt (SOCKS/VPN)';
const DETAIL_ORBOT_NO_SOCKS =
  'Orbot installé — activez VPN / SOCKS (9050) puis réessayez';

function readExtra(): Extra {
  return (Constants.expoConfig?.extra ?? {}) as Extra;
}

function parseMode(raw: string | undefined): TorTransportMode | null {
  if (
    raw === 'orbot_vpn' ||
    raw === 'socks5' ||
    raw === 'embedded_daemon' ||
    raw === 'direct'
  ) {
    return raw;
  }
  return null;
}

function detailFor(
  state: TorBootstrapState,
  mode: TorTransportMode,
  socks: SocksEndpoint | null,
  meta: { orbotInstalled: boolean; socksReachable: boolean },
): string {
  switch (state) {
    case 'bootstrapping':
      return 'Tor — bootstrap en cours…';
    case 'ready':
      return DETAIL_READY;
    case 'fallback':
      if (meta.orbotInstalled && !meta.socksReachable) {
        return DETAIL_ORBOT_NO_SOCKS;
      }
      if (mode === 'socks5' && socks) {
        return `SOCKS ${socks.host}:${socks.port} détecté — VPN Orbot recommandé (WS sans tunnel SOCKS)`;
      }
      return DETAIL_FALLBACK;
    case 'unavailable':
      if (Platform.OS === 'web') {
        return DETAIL_WEB;
      }
      return DETAIL_FALLBACK;
    default:
      return Platform.OS === 'web' ? DETAIL_WEB : 'Tor inactif';
  }
}

async function readOrbotAssistPref(): Promise<boolean> {
  if (Platform.OS === 'web' || !isSecureStoreSupported()) {
    return false;
  }
  try {
    const v = await getSecret(TOR_ORBOT_ASSIST_KEY);
    return v === '1';
  } catch {
    return false;
  }
}

async function writeOrbotAssistPref(enabled: boolean): Promise<void> {
  if (Platform.OS === 'web' || !isSecureStoreSupported()) {
    return;
  }
  try {
    await setSecret(TOR_ORBOT_ASSIST_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore preference write failures */
  }
}

export class TorProxy {
  private state: TorBootstrapState = 'idle';
  private mode: TorTransportMode = 'direct';
  private socks: SocksEndpoint | null = null;
  private orbotInstalled = false;
  private socksReachable = false;
  private listeners = new Set<TorProxyListener>();
  private bridge: TorNativeBridge | null = null;
  private bootstrapPromise: Promise<TorStatus> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  /** In-memory mirror of SecureStore preference (Orbot assist). */
  private orbotAssistPref: boolean | null = null;

  subscribe(listener: TorProxyListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(): TorStatus {
    const torActive =
      this.state === 'ready' &&
      (this.mode === 'orbot_vpn' || this.mode === 'embedded_daemon');
    const usingFallback =
      !torActive ||
      this.state === 'fallback' ||
      this.state === 'unavailable' ||
      this.mode === 'direct' ||
      this.mode === 'socks5';
    return {
      state: this.state,
      mode: this.mode,
      socks: this.socks,
      detailFr: detailFor(this.state, this.mode, this.socks, {
        orbotInstalled: this.orbotInstalled,
        socksReachable: this.socksReachable,
      }),
      torActive,
      usingFallback,
      orbotInstalled: this.orbotInstalled,
      socksReachable: this.socksReachable,
      updatedAt: Date.now(),
    };
  }

  /** SOCKS endpoint when known (for native TCP agents). */
  getSocksEndpoint(): SocksEndpoint | null {
    return this.socks;
  }

  /**
   * Bootstrap Tor: native probe → Orbot flag/pref → SOCKS config → fallback.
   * Safe to call repeatedly; concurrent calls share one promise.
   */
  bootstrap(): Promise<TorStatus> {
    if (this.bootstrapPromise) {
      return this.bootstrapPromise;
    }
    this.bootstrapPromise = this.runBootstrap().finally(() => {
      this.bootstrapPromise = null;
    });
    return this.bootstrapPromise;
  }

  /**
   * One-tap: persist Orbot-assist preference, open Orbot if needed, re-probe SOCKS.
   */
  async enableOrbotAssist(): Promise<TorStatus> {
    this.orbotAssistPref = true;
    await writeOrbotAssistPref(true);
    this.bridge = loadTorNativeBridge();
    if (this.bridge?.openOrbot) {
      try {
        await this.bridge.openOrbot();
      } catch {
        /* ignore launch failures */
      }
    }
    this.clearReconnect();
    this.reconnectAttempt = 0;
    return this.bootstrap();
  }

  async isOrbotAssistEnabled(): Promise<boolean> {
    if (this.orbotAssistPref != null) {
      return this.orbotAssistPref;
    }
    this.orbotAssistPref = await readOrbotAssistPref();
    return this.orbotAssistPref;
  }

  /** Clear timers and drop to idle (does not uninstall native daemon). */
  async shutdown(): Promise<void> {
    this.clearReconnect();
    if (this.bridge) {
      try {
        await this.bridge.shutdown();
      } catch {
        /* ignore */
      }
    }
    this.setStatus('idle', 'direct', null, {
      orbotInstalled: this.orbotInstalled,
      socksReachable: false,
    });
  }

  /**
   * Whether WebSocket should assume transparent Tor (VPN / embedded ready).
   * SOCKS-only without a tunnel still uses direct WS URL (fallback).
   */
  shouldPreferTorPath(): boolean {
    const s = this.getStatus();
    return s.torActive && !s.usingFallback;
  }

  private async runBootstrap(): Promise<TorStatus> {
    this.clearReconnect();
    this.setStatus('bootstrapping', this.mode, this.socks, {
      orbotInstalled: this.orbotInstalled,
      socksReachable: this.socksReachable,
    });

    const extra = readExtra();
    this.bridge = loadTorNativeBridge();
    const assistPref = await this.isOrbotAssistEnabled();
    const wantOrbot =
      assistPref || extra.torOrbotVpn === true || extra.torEnabled === true;

    const socksHost = extra.torSocksHost?.trim() || DEFAULT_SOCKS.host;
    const socksPort =
      typeof extra.torSocksPort === 'number' && extra.torSocksPort > 0
        ? extra.torSocksPort
        : DEFAULT_SOCKS.port;

    // 1) Native Orbot / SOCKS probe (linked tor-proxy module)
    if (this.bridge) {
      let orbotInstalled = false;
      let socksReachable = false;
      let probed: SocksEndpoint | null = null;

      try {
        if (this.bridge.isOrbotInstalled) {
          orbotInstalled = await this.bridge.isOrbotInstalled();
        }
      } catch {
        orbotInstalled = false;
      }

      const portsToTry = Array.from(
        new Set([socksPort, ...DEFAULT_TOR_SOCKS_PORTS]),
      );
      if (this.bridge.probeSocks) {
        for (const port of portsToTry) {
          try {
            if (await this.bridge.probeSocks(socksHost, port)) {
              socksReachable = true;
              probed = { host: socksHost, port };
              break;
            }
          } catch {
            /* try next port */
          }
        }
      }

      try {
        const st = await this.bridge.getStatus();
        orbotInstalled = orbotInstalled || st.orbotInstalled === true;
        if (st.socksReachable === true && st.socksHost && st.socksPort) {
          socksReachable = true;
          probed = {
            host: st.socksHost,
            port: st.socksPort,
          };
        }
      } catch {
        /* ignore */
      }

      this.orbotInstalled = orbotInstalled;
      this.socksReachable = socksReachable;

      if (socksReachable && probed) {
        // Transparent path only when Orbot/VPN assist is intended.
        if (orbotInstalled || wantOrbot || extra.torOrbotVpn === true) {
          this.reconnectAttempt = 0;
          this.setStatus('ready', 'orbot_vpn', probed, {
            orbotInstalled,
            socksReachable: true,
          });
          return this.getStatus();
        }
        // SOCKS up but no Orbot/VPN preference — honest: WS still direct.
        this.setStatus('fallback', 'socks5', probed, {
          orbotInstalled,
          socksReachable: true,
        });
        this.scheduleReconnect();
        return this.getStatus();
      }

      // Try embedded/bootstrap (future libtor); today throws if SOCKS down.
      try {
        const result = await this.bridge.bootstrap();
        const mode =
          parseMode(result.mode) ??
          (result.orbotInstalled ? 'orbot_vpn' : 'embedded_daemon');
        this.socks = {
          host: result.socksHost || DEFAULT_SOCKS.host,
          port: result.socksPort || DEFAULT_SOCKS.port,
        };
        this.orbotInstalled =
          orbotInstalled || result.orbotInstalled === true;
        this.socksReachable = true;
        this.reconnectAttempt = 0;
        if (mode === 'socks5' && !wantOrbot) {
          this.setStatus('fallback', 'socks5', this.socks, {
            orbotInstalled: this.orbotInstalled,
            socksReachable: true,
          });
          this.scheduleReconnect();
          return this.getStatus();
        }
        this.setStatus(
          'ready',
          mode === 'direct' ? 'embedded_daemon' : mode,
          this.socks,
          {
            orbotInstalled: this.orbotInstalled,
            socksReachable: true,
          },
        );
        return this.getStatus();
      } catch {
        // fall through
      }

      if (orbotInstalled && wantOrbot) {
        this.setStatus('fallback', 'direct', null, {
          orbotInstalled: true,
          socksReachable: false,
        });
        this.scheduleReconnect();
        return this.getStatus();
      }
    }

    // 2) Explicit Orbot VPN trust via app.json (no live SOCKS proof)
    if (extra.torOrbotVpn === true && Platform.OS !== 'web') {
      this.socks = { host: socksHost, port: socksPort };
      this.socksReachable = false;
      this.reconnectAttempt = 0;
      this.setStatus('ready', 'orbot_vpn', this.socks, {
        orbotInstalled: this.orbotInstalled,
        socksReachable: false,
      });
      return this.getStatus();
    }

    // 3) Configured SOCKS endpoint without probe success
    if (extra.torEnabled === true && Platform.OS !== 'web') {
      this.socks = { host: socksHost, port: socksPort };
      this.setStatus('fallback', 'socks5', this.socks, {
        orbotInstalled: this.orbotInstalled,
        socksReachable: this.socksReachable,
      });
      this.scheduleReconnect();
      return this.getStatus();
    }

    // 4) Unavailable / fallback → direct LAN onion relay
    this.socks = null;
    this.socksReachable = false;
    if (Platform.OS === 'web') {
      this.setStatus('unavailable', 'direct', null, {
        orbotInstalled: false,
        socksReachable: false,
      });
    } else {
      this.setStatus('fallback', 'direct', null, {
        orbotInstalled: this.orbotInstalled,
        socksReachable: false,
      });
      this.scheduleReconnect();
    }
    return this.getStatus();
  }

  private scheduleReconnect(): void {
    if (this.state === 'ready' && this.mode === 'orbot_vpn') {
      return;
    }
    if (this.state === 'ready' && this.mode === 'embedded_daemon') {
      return;
    }
    this.clearReconnect();
    const delay = Math.min(60_000, 5_000 * 2 ** Math.min(this.reconnectAttempt, 4));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      void this.bootstrap();
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(
    state: TorBootstrapState,
    mode: TorTransportMode,
    socks: SocksEndpoint | null,
    meta: { orbotInstalled: boolean; socksReachable: boolean },
  ): void {
    this.state = state;
    this.mode = mode;
    this.socks = socks;
    this.orbotInstalled = meta.orbotInstalled;
    this.socksReachable = meta.socksReachable;
    const status = this.getStatus();
    for (const listener of this.listeners) {
      listener(status);
    }
  }
}

let singleton: TorProxy | null = null;

export function getTorProxy(): TorProxy {
  if (!singleton) {
    singleton = new TorProxy();
  }
  return singleton;
}

/** French one-liner for Profile / Protocoles. */
export function torStatusLabelFr(status: TorStatus = getTorProxy().getStatus()): string {
  return status.detailFr;
}
