/**
 * Decoy traffic generator — dummy encrypted WS/HTTP frames at randomized intervals.
 *
 * Purpose: mask real messaging cadence with plausible encrypted-looking blobs.
 * Does not log plaintext, keys, or seeds.
 */
import { randomBytes } from '@noble/hashes/utils.js';

import { bytesToHex } from '../../crypto/bytes';
import { getRelayHttpUrl } from '../../network/config';

export type DecoyTrafficConfig = {
  /** Minimum interval between decoy bursts (ms). */
  minIntervalMs: number;
  /** Maximum interval between decoy bursts (ms). */
  maxIntervalMs: number;
  /** Fraction of bursts sent over HTTP vs WebSocket hook (0–1). */
  httpRatio: number;
  /** Payload size range (bytes). */
  minPayloadBytes: number;
  maxPayloadBytes: number;
  enabled: boolean;
};

export const DEFAULT_DECOY_CONFIG: DecoyTrafficConfig = {
  minIntervalMs: 15_000,
  maxIntervalMs: 90_000,
  httpRatio: 0.35,
  minPayloadBytes: 256,
  maxPayloadBytes: 2048,
  enabled: false,
};

export type DecoyBurst = {
  channel: 'http' | 'websocket';
  /** Opaque hex blob — random bytes, not real protocol. */
  payloadHex: string;
  sentAt: number;
};

export type DecoyTrafficListener = (burst: DecoyBurst) => void;

function randomInt(min: number, max: number): number {
  if (max <= min) {
    return min;
  }
  const span = max - min + 1;
  const buf = randomBytes(4);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return min + (view.getUint32(0, false) % span);
}

function randomPayload(minBytes: number, maxBytes: number): Uint8Array {
  const len = randomInt(minBytes, maxBytes);
  return randomBytes(len);
}

export class DecoyTrafficGenerator {
  private config: DecoyTrafficConfig;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<DecoyTrafficListener>();
  private wsSendHook: ((payloadHex: string) => void) | null = null;

  constructor(config: Partial<DecoyTrafficConfig> = {}) {
    this.config = { ...DEFAULT_DECOY_CONFIG, ...config };
  }

  setWebSocketHook(send: (payloadHex: string) => void): void {
    this.wsSendHook = send;
  }

  subscribe(listener: DecoyTrafficListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  updateConfig(patch: Partial<DecoyTrafficConfig>): void {
    this.config = { ...this.config, ...patch };
    if (this.config.enabled && !this.timer) {
      this.start();
    }
    if (!this.config.enabled) {
      this.stop();
    }
  }

  start(): void {
    if (!this.config.enabled) {
      return;
    }
    this.scheduleNext();
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Fire one decoy burst immediately (tests / manual trigger). */
  async emitOnce(): Promise<DecoyBurst> {
    const payload = randomPayload(
      this.config.minPayloadBytes,
      this.config.maxPayloadBytes,
    );
    const payloadHex = bytesToHex(payload);
    const useHttp = Math.random() < this.config.httpRatio;
    const burst: DecoyBurst = {
      channel: useHttp ? 'http' : 'websocket',
      payloadHex,
      sentAt: Date.now(),
    };

    if (useHttp) {
      await this.sendHttpDecoy(payloadHex);
    } else if (this.wsSendHook) {
      this.wsSendHook(payloadHex);
    }

    for (const listener of this.listeners) {
      listener(burst);
    }
    return burst;
  }

  private scheduleNext(): void {
    const delay = randomInt(this.config.minIntervalMs, this.config.maxIntervalMs);
    this.timer = setTimeout(() => {
      void this.emitOnce().finally(() => this.scheduleNext());
    }, delay);
  }

  private async sendHttpDecoy(payloadHex: string): Promise<void> {
    const url = `${getRelayHttpUrl()}/decoy`;
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payloadHex,
      });
    } catch {
      // Decoy failures are silent — no user-facing error.
    }
  }
}

let singleton: DecoyTrafficGenerator | null = null;

export function getDecoyTrafficGenerator(): DecoyTrafficGenerator {
  if (!singleton) {
    singleton = new DecoyTrafficGenerator();
  }
  return singleton;
}
