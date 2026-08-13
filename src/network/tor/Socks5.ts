/**
 * SOCKS5 handshake helpers for a future react-native-tcp-socket path.
 * Pure protocol bytes — no socket I/O here (keeps Expo Go / web typecheck clean).
 *
 * Wire-up when embedding: open TCP → write buildSocks5Greeting() → read reply →
 * write buildSocks5ConnectRequest(host, port) → read reply → upgrade to TLS/WS.
 */
import { utf8 } from '../../crypto/bytes';

/** No-auth greeting: VER=5, NMETHODS=1, METHOD=0x00. */
export function buildSocks5Greeting(): Uint8Array {
  return new Uint8Array([0x05, 0x01, 0x00]);
}

/**
 * CONNECT request (domain form): VER CMD RSV ATYP DST.ADDR DST.PORT
 * CMD=0x01 CONNECT, ATYP=0x03 DOMAIN.
 */
export function buildSocks5ConnectRequest(
  host: string,
  port: number,
): Uint8Array {
  const hostBytes = utf8(host);
  if (hostBytes.length > 255) {
    throw new Error('SOCKS5 host trop long.');
  }
  if (port < 1 || port > 65535) {
    throw new Error('SOCKS5 port invalide.');
  }
  const out = new Uint8Array(4 + 1 + hostBytes.length + 2);
  out[0] = 0x05;
  out[1] = 0x01; // CONNECT
  out[2] = 0x00;
  out[3] = 0x03; // DOMAIN
  out[4] = hostBytes.length;
  out.set(hostBytes, 5);
  out[5 + hostBytes.length] = (port >> 8) & 0xff;
  out[6 + hostBytes.length] = port & 0xff;
  return out;
}

/** Parse server method-selection reply (2 bytes). */
export function parseSocks5MethodReply(buf: Uint8Array): {
  ok: boolean;
  method: number;
} {
  if (buf.length < 2 || buf[0] !== 0x05) {
    return { ok: false, method: 0xff };
  }
  const method = buf[1]!;
  return { ok: method === 0x00, method };
}

/** Parse CONNECT reply; BND fields ignored. */
export function parseSocks5ConnectReply(buf: Uint8Array): {
  ok: boolean;
  reply: number;
} {
  if (buf.length < 2 || buf[0] !== 0x05) {
    return { ok: false, reply: 0xff };
  }
  const reply = buf[1]!;
  return { ok: reply === 0x00, reply };
}

export const DEFAULT_TOR_SOCKS_PORTS = [9050, 9150] as const;
