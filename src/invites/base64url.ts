/** Pure base64url helpers (no Node Buffer — works in Hermes / Expo Go). */

const ALPHA =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < len ? bytes[i + 1]! : 0;
    const c = i + 2 < len ? bytes[i + 2]! : 0;
    const triple = (a << 16) | (b << 8) | c;
    result += ALPHA[(triple >> 18) & 63];
    result += ALPHA[(tripletIndex(triple, 12))];
    result += i + 1 < len ? ALPHA[(triple >> 6) & 63] : '=';
    result += i + 2 < len ? ALPHA[triple & 63] : '=';
  }
  return result;
}

function tripletIndex(triple: number, shift: number): number {
  return (triple >> shift) & 63;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = ((clean.length / 4) * 3) - pad;
  const out = new Uint8Array(outLen);
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = ALPHA.indexOf(clean[i]!);
    const c1 = ALPHA.indexOf(clean[i + 1]!);
    const c2 = clean[i + 2] === '=' ? 0 : ALPHA.indexOf(clean[i + 2]!);
    const c3 = clean[i + 3] === '=' ? 0 : ALPHA.indexOf(clean[i + 3]!);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error('Base64 invalide.');
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (o < outLen) {
      out[o++] = (triple >> 16) & 255;
    }
    if (o < outLen) {
      out[o++] = (triple >> 8) & 255;
    }
    if (o < outLen) {
      out[o++] = triple & 255;
    }
  }
  return out;
}

export function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToUtf8(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const b64 = padded + '='.repeat(padLen);
  return new TextDecoder().decode(base64ToBytes(b64));
}
