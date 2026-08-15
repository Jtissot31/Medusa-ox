/**
 * ObfuscatedTransport — "Train & Wagons" fixed-size encrypted envelopes.
 *
 * Train (metronome): fixed interval while foreground (default 500ms).
 * Background: slow keep-alive (45s) or suspended (App Store / battery).
 *
 * Wagon: EXACTLY 2048 bytes.
 *   nonce(12) || AES-GCM(ciphertext||tag) covering a 2020-byte plaintext:
 *     [0]     type  0x00 = dummy | 0x01 = real
 *     [1..2]  payload length (uint16 BE)
 *     [3..]   payload (real) or unused
 *     rest    cryptographic random padding
 *
 * Dummy → decrypt, detect type, RAM zeroize — never written to disk.
 * Outer wagon encryption does NOT replace E2EE of message contents.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { bytesToHex, hexToBytes, utf8, wipeBytes } from '../crypto/bytes';

export const WAGON_SIZE = 2048;
const NONCE_SIZE = 12;
const GCM_TAG_SIZE = 16;
/** Plaintext length inside the GCM blob (wagon − nonce − tag). */
export const WAGON_PLAIN_SIZE = WAGON_SIZE - NONCE_SIZE - GCM_TAG_SIZE; // 2020
const HEADER_SIZE = 3; // type + u16 length
export const WAGON_MAX_PAYLOAD = WAGON_PLAIN_SIZE - HEADER_SIZE; // 2017

export const TRAIN_FOREGROUND_MS = 500;
export const TRAIN_BACKGROUND_MS = 45_000;

export type WagonType = 'real' | 'dummy';

export type UnpackedWagon =
  | { type: 'real'; payload: Uint8Array }
  | { type: 'dummy' };

export type ObfuscatedTransportOptions = {
  /** Foreground metronome interval (ms). */
  foregroundIntervalMs?: number;
  /** Background keep-alive interval (ms). Set 0 to suspend in background. */
  backgroundIntervalMs?: number;
  /**
   * 32-byte AES key. Defaults to SHA-256 of the protocol label
   * (shared with local relay for unwrap). Production should negotiate ECDH.
   */
  wagonKey?: Uint8Array;
  /** Called each beat with a full 2048-byte wagon (hex). Return false if not sent. */
  onWagon?: (wagonHex: string) => boolean | void;
  /** Start metronome immediately. */
  autoStart?: boolean;
};

const WAGON_KEY_LABEL = utf8('MEDUSA-OX-TRAIN-WAGON-v1');

/** Default traffic-shaping key (local relay + clients in this monorepo). */
export function defaultWagonKey(): Uint8Array {
  return sha256(WAGON_KEY_LABEL);
}

function writeU16BE(view: Uint8Array, offset: number, value: number): void {
  view[offset] = (value >> 8) & 0xff;
  view[offset + 1] = value & 0xff;
}

function readU16BE(view: Uint8Array, offset: number): number {
  return ((view[offset]! << 8) | view[offset + 1]!) & 0xffff;
}

/**
 * Pack a real or dummy wagon (exactly WAGON_SIZE bytes).
 */
export async function packWagon(
  type: WagonType,
  payload: Uint8Array | null,
  key: Uint8Array,
): Promise<Uint8Array> {
  if (key.length !== 32) {
    throw new Error('Clé wagon: 32 octets requis.');
  }
  const plain = new Uint8Array(WAGON_PLAIN_SIZE);
  try {
    if (type === 'real') {
      if (!payload) {
        throw new Error('Wagon réel sans payload.');
      }
      if (payload.length > WAGON_MAX_PAYLOAD) {
        throw new Error(
          `Payload wagon trop long (${payload.length} > ${WAGON_MAX_PAYLOAD}).`,
        );
      }
      plain[0] = 0x01;
      writeU16BE(plain, 1, payload.length);
      plain.set(payload, HEADER_SIZE);
      const padStart = HEADER_SIZE + payload.length;
      if (padStart < WAGON_PLAIN_SIZE) {
        const pad = await Crypto.getRandomBytesAsync(WAGON_PLAIN_SIZE - padStart);
        plain.set(pad, padStart);
        wipeBytes(pad);
      }
    } else {
      plain[0] = 0x00;
      writeU16BE(plain, 1, 0);
      const pad = await Crypto.getRandomBytesAsync(WAGON_PLAIN_SIZE - HEADER_SIZE);
      plain.set(pad, HEADER_SIZE);
      wipeBytes(pad);
    }

    const nonce = await Crypto.getRandomBytesAsync(NONCE_SIZE);
    try {
      const aes = gcm(key, nonce);
      const sealed = aes.encrypt(plain); // ciphertext || tag
      if (nonce.length + sealed.length !== WAGON_SIZE) {
        throw new Error(
          `Taille wagon invalide: ${nonce.length + sealed.length} ≠ ${WAGON_SIZE}`,
        );
      }
      const wagon = new Uint8Array(WAGON_SIZE);
      wagon.set(nonce, 0);
      wagon.set(sealed, NONCE_SIZE);
      wipeBytes(sealed);
      return wagon;
    } finally {
      wipeBytes(nonce);
    }
  } finally {
    wipeBytes(plain);
  }
}

/**
 * Decrypt a wagon. Dummy payloads are zeroized immediately (RAM only).
 */
export function unpackWagon(wagon: Uint8Array, key: Uint8Array): UnpackedWagon {
  if (wagon.length !== WAGON_SIZE) {
    throw new Error(`Wagon: taille ${wagon.length} ≠ ${WAGON_SIZE}.`);
  }
  if (key.length !== 32) {
    throw new Error('Clé wagon: 32 octets requis.');
  }
  const nonce = wagon.subarray(0, NONCE_SIZE);
  const sealed = wagon.subarray(NONCE_SIZE);
  const aes = gcm(key, nonce);
  const plain = aes.decrypt(sealed);
  try {
    const kind = plain[0];
    const len = readU16BE(plain, 1);
    if (kind === 0x00) {
      // Inert random data only — wipe and drop (zero disk footprint).
      return { type: 'dummy' };
    }
    if (kind !== 0x01) {
      throw new Error('En-tête wagon inconnu.');
    }
    if (len > WAGON_MAX_PAYLOAD || HEADER_SIZE + len > plain.length) {
      throw new Error('Longueur payload wagon invalide.');
    }
    const payload = plain.slice(HEADER_SIZE, HEADER_SIZE + len);
    return { type: 'real', payload };
  } finally {
    wipeBytes(plain);
  }
}

export function unpackWagonHex(wagonHex: string, key: Uint8Array): UnpackedWagon {
  const wagon = hexToBytes(wagonHex);
  try {
    return unpackWagon(wagon, key);
  } finally {
    wipeBytes(wagon);
  }
}

type OutboundItem = Uint8Array;

/**
 * Train metronome + outbound queue. Wire `onWagon` to the WebSocket sender.
 */
export class ObfuscatedTransport {
  private key: Uint8Array;
  private queue: OutboundItem[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private appSub: { remove: () => void } | null = null;
  private running = false;
  private foregroundMs: number;
  private backgroundMs: number;
  private onWagon: ((wagonHex: string) => boolean | void) | null;
  private beatsSent = 0;
  private beatsDropped = 0;
  private appState: AppStateStatus =
    Platform.OS === 'web' ? 'active' : AppState.currentState;

  constructor(options: ObfuscatedTransportOptions = {}) {
    this.key = options.wagonKey
      ? new Uint8Array(options.wagonKey)
      : defaultWagonKey();
    this.foregroundMs = options.foregroundIntervalMs ?? TRAIN_FOREGROUND_MS;
    this.backgroundMs = options.backgroundIntervalMs ?? TRAIN_BACKGROUND_MS;
    this.onWagon = options.onWagon ?? null;
    if (options.autoStart) {
      this.start();
    }
  }

  setOnWagon(cb: ((wagonHex: string) => boolean | void) | null): void {
    this.onWagon = cb;
  }

  getBeatsSent(): number {
    return this.beatsSent;
  }

  getBeatsDropped(): number {
    return this.beatsDropped;
  }

  isRunning(): boolean {
    return this.running;
  }

  getQueueDepth(): number {
    return this.queue.length;
  }

  /**
   * Enqueue a frame for the next beat.
   * Returns false if payload exceeds WAGON_MAX_PAYLOAD (caller should send plain).
   */
  enqueue(payload: Uint8Array): boolean {
    if (payload.length > WAGON_MAX_PAYLOAD) {
      return false;
    }
    this.queue.push(new Uint8Array(payload));
    return true;
  }

  enqueueText(text: string): boolean {
    return this.enqueue(utf8(text));
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    if (Platform.OS !== 'web') {
      this.appSub = AppState.addEventListener('change', this.onAppState);
    }
    this.rescheduleTimer();
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
    this.appSub?.remove();
    this.appSub = null;
    for (const item of this.queue) {
      wipeBytes(item);
    }
    this.queue = [];
    this.beatsSent = 0;
    this.beatsDropped = 0;
  }

  /** Wipe session key material (call on logout). */
  dispose(): void {
    this.stop();
    wipeBytes(this.key);
  }

  getStatusFr(): string {
    if (!this.running) {
      return 'Train & wagons — arrêté';
    }
    const interval =
      this.appState === 'active' ? this.foregroundMs : this.backgroundMs;
    if (this.appState !== 'active' && this.backgroundMs <= 0) {
      return 'Train & wagons — suspendu (arrière-plan)';
    }
    const depth = this.queue.length;
    if (depth > 0) {
      return `Train & wagons — ${interval} ms · file ${depth} · ${this.beatsSent} battements`;
    }
    return `Train & wagons — ${interval} ms · ${this.beatsSent} battements`;
  }

  private onAppState = (next: AppStateStatus): void => {
    this.appState = next;
    if (!this.running) {
      return;
    }
    this.rescheduleTimer();
  };

  private rescheduleTimer(): void {
    this.clearTimer();
    if (!this.running) {
      return;
    }
    const active = this.appState === 'active';
    const interval = active ? this.foregroundMs : this.backgroundMs;
    if (!active && interval <= 0) {
      // Suspend cleanly in background (battery / App Store).
      return;
    }
    this.timer = setInterval(() => {
      void this.beat();
    }, interval);
  }

  private clearTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async beat(): Promise<void> {
    const next = this.queue.shift() ?? null;
    let wagon: Uint8Array;
    try {
      if (next) {
        wagon = await packWagon('real', next, this.key);
        wipeBytes(next);
      } else {
        wagon = await packWagon('dummy', null, this.key);
      }
      const hex = bytesToHex(wagon);
      if (this.onWagon) {
        if (this.onWagon(hex) === false) {
          this.beatsDropped += 1;
        } else {
          this.beatsSent += 1;
        }
      } else {
        this.beatsDropped += 1;
      }
      wipeBytes(wagon);
    } catch {
      if (next) {
        wipeBytes(next);
      }
    }
  }
}

let singleton: ObfuscatedTransport | null = null;

export function getObfuscatedTransport(): ObfuscatedTransport {
  if (!singleton) {
    singleton = new ObfuscatedTransport();
  }
  return singleton;
}
