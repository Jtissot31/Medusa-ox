/**
 * ICE / TURN configuration for WebRTC audio calls.
 *
 * Rules:
 * - Never advertise `127.0.0.1` / `localhost` TURN — phones cannot reach the host PC loopback.
 * - Default: public STUN + openrelay TURN + `iceTransportPolicy: 'all'` so same-LAN
 *   web↔phone can connect via host candidates without coturn.
 * - Optional local coturn only when a real Expo LAN IP (or explicit non-loopback turnUrl) is known.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { bytesToBase64, utf8 } from '../crypto/bytes';

export type TurnServerConfig = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

export type IceTransportPolicy = 'all' | 'relay';

type Extra = {
  turnUrl?: string;
  turnUsername?: string;
  turnCredential?: string;
  /** Comma-separated turn: URLs (preferred over turnUrl). */
  turnUrls?: string;
  /**
   * When true (default), inject Metered openrelay TURN (static-auth credentials).
   * Set false to skip public TURN (LAN/host + optional coturn only).
   */
  turnUseOpenRelay?: boolean | string;
  /**
   * `all` (default) allows host/srflx for same-LAN calls.
   * `relay` forces TURN-only (IP masking / anonymity tests).
   */
  iceTransportPolicy?: string;
  /** Optional Metered app subdomain for REST credential fetch. */
  turnMeteredAppName?: string;
  /** Optional Metered TURN API key (dashboard). */
  turnMeteredApiKey?: string;
};

function readExtra(): Extra {
  return (Constants.expoConfig?.extra ?? {}) as Extra;
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

function isLoopbackTurnUrl(url: string): boolean {
  return (
    /turns?:\/\/(127\.0\.0\.1|localhost|\[?::1\]?)/i.test(url) ||
    /turns?:(127\.0\.0\.1|localhost|\[?::1\]?)(:|\/|\?|$)/i.test(url)
  );
}

function hostFromIceUrl(url: string): string | null {
  const m = url.match(/^(?:turns?|stuns?):(?:\/\/)?([^:/?\s]+)/i);
  const host = m?.[1]?.trim();
  return host && host.length > 0 ? host : null;
}

/** Expo packager host (LAN) — same sources as network/config.ts. */
export function lanHostFromExpo(): string | null {
  const candidates: Array<string | null | undefined> = [
    Constants.expoConfig?.hostUri,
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
    const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    const hostPort = withoutScheme.split('/')[0] ?? '';
    const host = hostPort.split(':')[0]?.trim();
    if (host && !isLoopbackHost(host) && host !== '0.0.0.0') {
      return host;
    }
  }
  return null;
}

/**
 * Host for optional local coturn.
 * Returns null when only loopback would be available — never fall back to 127.0.0.1.
 */
function optionalCoturnHost(): string | null {
  const lan = lanHostFromExpo();
  if (lan) {
    return lan;
  }
  if (Platform.OS === 'web' && typeof globalThis !== 'undefined') {
    const maybeWindow = globalThis as { location?: { hostname?: string } };
    const host = maybeWindow.location?.hostname;
    if (host && !isLoopbackHost(host)) {
      return host;
    }
  }
  return null;
}

function rewriteLoopbackTurnUrls(urls: string[], host: string): string[] {
  return urls.map((u) =>
    u
      .replace(/turn(s?):\/\/(127\.0\.0\.1|localhost|\[?::1\]?)/gi, `turn$1://${host}`)
      .replace(
        /turn(s?):(127\.0\.0\.1|localhost|\[?::1\]?)(?=:|\/|\?|$)/gi,
        `turn$1:${host}`,
      ),
  );
}

function withTcpFallback(url: string): string[] {
  if (/transport=/i.test(url)) {
    return [url];
  }
  const tcp = url.includes('?') ? `${url}&transport=tcp` : `${url}?transport=tcp`;
  const udp = url.includes('?') ? `${url}&transport=udp` : `${url}?transport=udp`;
  return [udp, tcp];
}

/** Local coturn only when a reachable LAN host is known (never loopback). */
function lanCoturnStub(host: string): TurnServerConfig {
  return {
    urls: [
      `turn:${host}:3478?transport=udp`,
      `turn:${host}:3478?transport=tcp`,
    ],
    username: 'ox-dev',
    credential: 'ox-dev-secret',
  };
}

/**
 * Metered Open Relay static-auth (coturn `use-auth-secret` style).
 * Legacy username/password `openrelayproject` is no longer accepted by Metered.
 */
function openRelayStaticAuthServers(): TurnServerConfig {
  const ttlSec = 12 * 3600;
  const expiry = Math.floor(Date.now() / 1000) + ttlSec;
  // coturn `use-auth-secret` / Metered staticauth: username = `<expiry>:<id>`
  const username = `${expiry}:medusa-ox`;
  const secret = 'openrelayprojectsecret';
  const credential = bytesToBase64(hmac(sha1, utf8(secret), utf8(username)));
  return {
    urls: [
      'turn:staticauth.openrelay.metered.ca:80',
      'turn:staticauth.openrelay.metered.ca:443',
      'turn:staticauth.openrelay.metered.ca:443?transport=tcp',
      'turns:staticauth.openrelay.metered.ca:443',
    ],
    username,
    credential,
  };
}

function publicStunServers(): TurnServerConfig[] {
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:openrelay.metered.ca:80' },
  ];
}

function truthyExtra(value: boolean | string | undefined): boolean {
  if (value === true) {
    return true;
  }
  if (typeof value === 'string') {
    return value.trim().toLowerCase() === 'true' || value.trim() === '1';
  }
  return false;
}

function stripLoopbackFromServers(servers: TurnServerConfig[]): TurnServerConfig[] {
  const out: TurnServerConfig[] = [];
  for (const server of servers) {
    const raw = Array.isArray(server.urls) ? server.urls : [server.urls];
    const urls = raw.filter((u) => typeof u === 'string' && u.length > 0 && !isLoopbackTurnUrl(u));
    if (urls.length === 0) {
      continue;
    }
    out.push({
      ...server,
      urls: urls.length === 1 ? urls[0]! : urls,
    });
  }
  return out;
}

/**
 * ICE servers for RTCPeerConnection (identical shape on web + native).
 * STUN + openrelay TURN by default; optional LAN coturn when host is known.
 */
export function getTurnIceServers(): TurnServerConfig[] {
  const extra = readExtra();
  const servers: TurnServerConfig[] = [...publicStunServers()];
  const lanHost = optionalCoturnHost();

  if (extra.turnUrls?.trim()) {
    let urls = extra.turnUrls
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean)
      .filter((u) => !isLoopbackTurnUrl(u) || Boolean(lanHost));
    if (lanHost) {
      urls = rewriteLoopbackTurnUrls(urls, lanHost).filter((u) => !isLoopbackTurnUrl(u));
    } else {
      urls = urls.filter((u) => !isLoopbackTurnUrl(u));
    }
    if (urls.length > 0) {
      servers.push({
        urls,
        username: extra.turnUsername ?? 'ox-dev',
        credential: extra.turnCredential ?? 'ox-dev-secret',
      });
    }
  } else if (extra.turnUrl?.trim()) {
    const raw = extra.turnUrl.trim();
    if (isLoopbackTurnUrl(raw)) {
      // Loopback turnUrl = "want local coturn if reachable". Rewrite to Expo LAN IP only.
      // Never keep 127.0.0.1 (unreachable from device; misleading on web errors).
      if (lanHost) {
        servers.push(lanCoturnStub(lanHost));
      }
      // else: skip coturn — openrelay + STUN/host candidates handle connectivity.
    } else {
      servers.push({
        urls: withTcpFallback(raw),
        username: extra.turnUsername ?? 'ox-dev',
        credential: extra.turnCredential ?? 'ox-dev-secret',
      });
    }
  }

  const useOpenRelay =
    extra.turnUseOpenRelay === undefined ? true : truthyExtra(extra.turnUseOpenRelay);
  if (useOpenRelay) {
    servers.push(openRelayStaticAuthServers());
  }

  return stripLoopbackFromServers(servers);
}

/** Distinct non-loopback hosts from the current ICE server list (for UI errors). */
export function configuredIceHosts(): string[] {
  const hosts = new Set<string>();
  for (const server of getTurnIceServers()) {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    for (const url of urls) {
      const host = hostFromIceUrl(url);
      if (host && !isLoopbackHost(host)) {
        hosts.add(host);
      }
    }
  }
  return [...hosts];
}

export function getIceTransportPolicy(): IceTransportPolicy {
  const raw = readExtra().iceTransportPolicy?.trim().toLowerCase();
  if (raw === 'relay') {
    return 'relay';
  }
  return 'all';
}

export function isRelayOnlyIce(): boolean {
  return getIceTransportPolicy() === 'relay';
}

/** Human-readable ICE/TURN hint for French UI when ICE fails. */
export function turnConnectivityHintFr(): string {
  const hosts = configuredIceHosts();
  const policy = getIceTransportPolicy();
  const hostList = hosts.length > 0 ? hosts.join(', ') : 'aucun serveur non-loopback';
  if (policy === 'relay') {
    return (
      `Connexion WebRTC échouée (TURN only). Hôtes ICE: ${hostList}. ` +
      `Vérifiez openrelay / coturn LAN (pas 127.0.0.1 sur téléphone).`
    );
  }
  return (
    `Connexion WebRTC échouée. Hôtes ICE: ${hostList}. ` +
    `Même Wi‑Fi: policy=all (host/STUN/TURN). ` +
    `Si ça persiste, vérifiez micro, relais WS, et firewall LAN.`
  );
}

/** RTCConfiguration shared by web and native peers. */
export function buildRtcConfiguration(): RTCConfiguration {
  return {
    iceServers: getTurnIceServers(),
    iceTransportPolicy: getIceTransportPolicy(),
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  };
}

/**
 * Optional Metered REST credential injection (when expo.extra.turnMeteredApiKey is set).
 * Falls back to sync config on any failure.
 */
export async function buildRtcConfigurationAsync(): Promise<RTCConfiguration> {
  const base = buildRtcConfiguration();
  const extra = readExtra();
  const apiKey = extra.turnMeteredApiKey?.trim();
  const appName = extra.turnMeteredAppName?.trim();
  if (!apiKey || !appName) {
    return base;
  }
  try {
    const url = `https://${encodeURIComponent(appName)}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) {
      return base;
    }
    const remote = (await res.json()) as TurnServerConfig[];
    if (!Array.isArray(remote) || remote.length === 0) {
      return base;
    }
    return {
      ...base,
      iceServers: stripLoopbackFromServers([...remote, ...getTurnIceServers()]),
    };
  } catch {
    return base;
  }
}
