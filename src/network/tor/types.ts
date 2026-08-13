/**
 * Tor anonymization layer — types.
 *
 * Honest model: Expo / RN WebSocket cannot natively dial via SOCKS5.
 * Real Tor requires (a) Orbot VPN mode (transparent), (b) embedded libtor +
 * custom TCP/WebSocket, or (c) an external SOCKS daemon + native bridge.
 * This layer exposes status + SOCKS endpoint and falls back to direct LAN.
 */

export type TorBootstrapState =
  | 'idle'
  | 'bootstrapping'
  | 'ready'
  | 'unavailable'
  | 'fallback';

export type TorTransportMode =
  /** No Tor — direct WebSocket to onion entry relay. */
  | 'direct'
  /** Orbot / system VPN — traffic already routed; WS URL unchanged. */
  | 'orbot_vpn'
  /** Local SOCKS5 (9050/9150) — needs native TCP+SOCKS for real WS tunneling. */
  | 'socks5'
  /** Native module embedding libtor (future). */
  | 'embedded_daemon';

export type SocksEndpoint = {
  host: string;
  port: number;
};

export type TorStatus = {
  state: TorBootstrapState;
  mode: TorTransportMode;
  /** Local SOCKS when available (default 127.0.0.1:9050). */
  socks: SocksEndpoint | null;
  /** Human-readable French status for Profile / Protocoles. */
  detailFr: string;
  /** True when we claim Tor 3-hop path is active (VPN or SOCKS tunnel ready). */
  torActive: boolean;
  /** True when using direct LAN / Expo Go fallback. */
  usingFallback: boolean;
  /** Orbot package / URL scheme detected on device. */
  orbotInstalled: boolean;
  /** Local SOCKS TCP probe succeeded. */
  socksReachable: boolean;
  updatedAt: number;
};

export type TorProxyListener = (status: TorStatus) => void;

export type TorNativeStatus = {
  ready: boolean;
  socksHost?: string;
  socksPort?: number;
  detail?: string;
  orbotInstalled?: boolean;
  socksReachable?: boolean;
  mode?: string;
};

export type TorNativeBootstrap = {
  socksHost: string;
  socksPort: number;
  orbotInstalled?: boolean;
  socksReachable?: boolean;
  mode?: string;
};

/** Native bridge contract (Swift / Kotlin / Expo module). */
export type TorNativeBridge = {
  bootstrap(): Promise<TorNativeBootstrap>;
  getStatus(): Promise<TorNativeStatus>;
  shutdown(): Promise<void>;
  isOrbotInstalled?(): Promise<boolean>;
  probeSocks?(host: string, port: number): Promise<boolean>;
  openOrbot?(): Promise<boolean>;
};
