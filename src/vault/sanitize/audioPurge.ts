/**
 * Pure-JS audio tag strippers (no React Native imports — unit-testable).
 */

/**
 * Formats the vault military pipeline can sanitize without a native PCM/Ogg transcoder.
 * Ogg is intentionally excluded — no demuxer → fail-closed when strip ON.
 */
export function isVaultAudioFormatSanitizable(format: string): boolean {
  return format === 'wav' || format === 'mp3' || format === 'm4a';
}

function asciiAt(buf: Uint8Array, offset: number, ascii: string): boolean {
  if (offset + ascii.length > buf.byteLength) {
    return false;
  }
  for (let i = 0; i < ascii.length; i += 1) {
    if (buf[offset + i] !== ascii.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function u32le(buf: Uint8Array, o: number): number {
  return (
    (buf[o]! |
      (buf[o + 1]! << 8) |
      (buf[o + 2]! << 16) |
      (buf[o + 3]! << 24)) >>>
    0
  );
}

/** Drop ID3v2 prefix and ID3v1 footer — leaves MPEG frames only. */
export function stripMp3Tags(input: Uint8Array): Uint8Array {
  let start = 0;
  let end = input.byteLength;

  if (asciiAt(input, 0, 'ID3') && input.byteLength >= 10) {
    const size =
      ((input[6]! & 0x7f) << 21) |
      ((input[7]! & 0x7f) << 14) |
      ((input[8]! & 0x7f) << 7) |
      (input[9]! & 0x7f);
    start = Math.min(input.byteLength, 10 + size);
  }

  if (end - start >= 128 && asciiAt(input, end - 128, 'TAG')) {
    end -= 128;
  }

  return input.slice(start, end);
}

/** Keep fmt + data (+ fact); drop LIST/INFO and other RIFF metadata chunks. */
export function stripWavInfoChunks(input: Uint8Array): Uint8Array {
  if (!asciiAt(input, 0, 'RIFF') || !asciiAt(input, 8, 'WAVE')) {
    return input.slice();
  }
  const parts: Uint8Array[] = [];
  let pos = 12;
  while (pos + 8 <= input.byteLength) {
    const id = String.fromCharCode(
      input[pos]!,
      input[pos + 1]!,
      input[pos + 2]!,
      input[pos + 3]!,
    );
    const size = u32le(input, pos + 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size + (size % 2);
    if (dataStart + size > input.byteLength) {
      break;
    }
    if (id === 'fmt ' || id === 'data' || id === 'fact') {
      parts.push(input.subarray(pos, dataStart + size));
      if (size % 2 === 1 && dataStart + size < input.byteLength) {
        parts.push(new Uint8Array([0]));
      }
    }
    pos = dataEnd;
  }

  const bodyLen = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(12 + bodyLen);
  out[0] = 0x52;
  out[1] = 0x49;
  out[2] = 0x46;
  out[3] = 0x46;
  const riffSize = 4 + bodyLen;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >>> 8) & 0xff;
  out[6] = (riffSize >>> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;
  out[8] = 0x57;
  out[9] = 0x41;
  out[10] = 0x56;
  out[11] = 0x45;
  let o = 12;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}
