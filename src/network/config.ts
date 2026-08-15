/**
 * Relay endpoint configuration for Expo Go / native / web.
 *
 * Priority:
 * 1. Explicit non-loopback `expo.extra.relayWsUrl` (always wins)
 * 2. Web → `ws://127.0.0.1:8787/ws` (IPv4; avoids Windows localhost→::1 misses)
 * 3. Native → LAN IP from Expo packager host (Expo Go on phone)
 * 4. Fallback → loopback (simulator / same machine)
 *
 * Override via app.json → expo.extra.relayWsUrl / relayHttpUrl.
 * On a physical device, set the PC LAN IP if auto-detect fails, e.g.
 * `ws://192.168.1.171:8787/ws`
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

type Extra = {
  relayWsUrl?: string;
  relayHttpUrl?: string;
};

const RELAY_PORT = 8787;
const RELAY_WS_PATH = '/ws';

/** Runtime override (signed migration / tests). Cleared on app restart. */
let relayWsUrlOverride: string | null = null;

export function setRelayWsUrlOverride(url: string | null): void {
  relayWsUrlOverride = url?.trim() ? url.trim() : null;
}

export function getRelayWsUrlOverride(): string | null {
  return relayWsUrlOverride;
}

function readExtra(): Extra {
  const extra = (Constants.expoConfig?.extra ?? {}) as Extra;
  return extra;
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

function isLoopbackUrl(url: string): boolean {
  try {
    const normalized = url.replace(/^ws/i, 'http');
    const u = new URL(normalized);
    return isLoopbackHost(u.hostname);
  } catch {
    return /:\/\/(127\.0\.0\.1|localhost|\[?::1\]?)(:|\/|$)/i.test(url);
  }
}

/**
 * Expo packager host (LAN) when running in Expo Go / dev client.
 * Examples: `192.168.1.171:8081`, `192.168.1.171:8081` from hostUri.
 */
function lanHostFromExpo(): string | null {
  const candidates: Array<string | null | undefined> = [
    Constants.expoConfig?.hostUri,
    // Legacy / alternate shapes depending on Expo runtime.
    (Constants as { manifest2?: { extra?: { expoClient?: { hostUri?: string } } } })
      .manifest2?.extra?.expoClient?.hostUri,
    (Constants as { manifest?: { debuggerHost?: string; hostUri?: string } }).manifest
      ?.debuggerHost,
    (Constants as { manifest?: { debuggerHost?: string; hostUri?: string } }).manifest
      ?.hostUri,
    (Constants as { linkingUri?: string }).linkingUri,
  ];

  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') {
      continue;
    }
    // Strip scheme if present (exp://192.168.1.171:8081)
    const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    const hostPort = withoutScheme.split('/')[0] ?? '';
    const host = hostPort.split(':')[0]?.trim();
    if (host && !isLoopbackHost(host) && host !== '0.0.0.0') {
      return host;
    }
  }
  return null;
}

function wsUrlForHost(host: string): string {
  return `ws://${host}:${RELAY_PORT}${RELAY_WS_PATH}`;
}

function httpUrlForHost(host: string): string {
  return `http://${host}:${RELAY_PORT}`;
}

/** Default local relay (simulator / same machine). */
export const DEFAULT_RELAY_WS_URL = wsUrlForHost('127.0.0.1');

export const DEFAULT_RELAY_HTTP_URL = httpUrlForHost('127.0.0.1');

/**
 * Resolve the WebSocket URL for the onion entry relay.
 * Loopback values in app.json are treated as "unset" on native so Expo Go
 * can reach the PC via LAN automatically.
 */
export function getRelayWsUrl(): string {
  if (relayWsUrlOverride) {
    return relayWsUrlOverride;
  }
  const fromExtra = readExtra().relayWsUrl?.trim();
  const explicitLan =
    fromExtra && fromExtra.length > 0 && !isLoopbackUrl(fromExtra)
      ? fromExtra
      : null;

  if (explicitLan) {
    return explicitLan;
  }

  if (Platform.OS === 'web') {
    // Prefer app.json loopback when set; otherwise IPv4 loopback (not "localhost").
    if (fromExtra && fromExtra.length > 0 && isLoopbackUrl(fromExtra)) {
      return fromExtra;
    }
    return DEFAULT_RELAY_WS_URL;
  }

  const lan = lanHostFromExpo();
  if (lan) {
    return wsUrlForHost(lan);
  }

  if (fromExtra && fromExtra.length > 0) {
    return fromExtra;
  }

  return DEFAULT_RELAY_WS_URL;
}

export function getRelayHttpUrl(): string {
  const fromExtra = readExtra().relayHttpUrl?.trim();
  if (fromExtra && fromExtra.length > 0 && !isLoopbackUrl(fromExtra)) {
    return fromExtra.replace(/\/$/, '');
  }

  // Derive from resolved WS URL so HTTP and WS stay on the same host.
  const ws = getRelayWsUrl();
  if (ws.startsWith('ws://')) {
    return `http://${ws.slice('ws://'.length).replace(/\/ws\/?$/, '')}`;
  }
  if (ws.startsWith('wss://')) {
    return `https://${ws.slice('wss://'.length).replace(/\/ws\/?$/, '')}`;
  }

  if (fromExtra && fromExtra.length > 0) {
    return fromExtra.replace(/\/$/, '');
  }

  return DEFAULT_RELAY_HTTP_URL;
}

/** Human-readable hint when the socket fails (French UI). */
export function relayConnectionHint(wsUrl: string = getRelayWsUrl()): string {
  if (isLoopbackUrl(wsUrl) && Platform.OS !== 'web') {
    return (
      `Relais injoignable (${wsUrl}). Sur téléphone, définissez ` +
      `expo.extra.relayWsUrl avec l’IP LAN du PC (ex. ws://192.168.x.x:${RELAY_PORT}/ws) ` +
      `et lancez npm run relay:start.`
    );
  }
  return (
    `Erreur WebSocket relais (${wsUrl}). Vérifiez npm run relay:start ` +
    `et que le téléphone est sur le même Wi‑Fi.`
  );
}

/** Reconnect backoff bounds (ms). */
export const WS_RECONNECT_MIN_MS = 800;
export const WS_RECONNECT_MAX_MS = 12_000;
