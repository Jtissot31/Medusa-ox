/**
 * Configurable timer-based CPU/RAM load pattern for decoy profile.
 *
 * Honest limitation: JavaScript on React Native / Hermes cannot simulate true
 * server-side CPU contention or allocate untraceable RAM pressure. This module
 * runs bounded synchronous work bursts on a timer to increase local JS thread
 * activity — useful only as a coarse decoy signal, not anti-forensics.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';

import { utf8, wipeBytes } from '../../crypto/bytes';

export type ResourceLoadConfig = {
  /** Target load band (percent of burst budget). */
  minLoadPercent: number;
  maxLoadPercent: number;
  /** Timer interval between bursts (ms). */
  intervalMs: number;
  /** Max synchronous hash iterations per burst (bounds CPU time). */
  maxHashRounds: number;
  /** Max transient buffer size per burst (bytes). */
  maxBufferBytes: number;
  enabled: boolean;
};

export const DEFAULT_RESOURCE_LOAD_CONFIG: ResourceLoadConfig = {
  minLoadPercent: 15,
  maxLoadPercent: 45,
  intervalMs: 4_000,
  maxHashRounds: 512,
  maxBufferBytes: 256 * 1024,
  enabled: false,
};

export type LoadBurstMetrics = {
  loadPercent: number;
  hashRounds: number;
  bufferBytes: number;
  durationMs: number;
};

export type ResourceLoadListener = (metrics: LoadBurstMetrics) => void;

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export class DummyResourceLoad {
  private config: ResourceLoadConfig;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<ResourceLoadListener>();
  private scratch: Uint8Array | null = null;

  constructor(config: Partial<ResourceLoadConfig> = {}) {
    this.config = { ...DEFAULT_RESOURCE_LOAD_CONFIG, ...config };
  }

  subscribe(listener: ResourceLoadListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  updateConfig(patch: Partial<ResourceLoadConfig>): void {
    this.config = { ...this.config, ...patch };
    if (this.config.enabled && !this.timer) {
      this.start();
    }
    if (!this.config.enabled) {
      this.stop();
    }
  }

  start(): void {
    if (!this.config.enabled || this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      this.runBurst();
    }, this.config.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.scratch) {
      wipeBytes(this.scratch);
      this.scratch = null;
    }
  }

  /** Run one bounded burst (tests / manual). */
  runBurst(): LoadBurstMetrics {
    const started = Date.now();
    const loadPercent = clampPercent(
      this.config.minLoadPercent +
        (Math.random() *
          (this.config.maxLoadPercent - this.config.minLoadPercent)),
    );
    const hashRounds = Math.max(
      1,
      Math.floor((loadPercent / 100) * this.config.maxHashRounds),
    );
    const bufferBytes = Math.max(
      1024,
      Math.floor((loadPercent / 100) * this.config.maxBufferBytes),
    );

    const buf = randomBytes(bufferBytes);
    this.scratch = buf;
    let acc = utf8('medusa-ox-decoy-load');
    for (let i = 0; i < hashRounds; i += 1) {
      acc = sha256(new Uint8Array([...acc, buf[i % buf.length] ?? 0]));
    }
    wipeBytes(acc);
    wipeBytes(buf);
    this.scratch = null;

    const metrics: LoadBurstMetrics = {
      loadPercent,
      hashRounds,
      bufferBytes,
      durationMs: Date.now() - started,
    };
    for (const listener of this.listeners) {
      listener(metrics);
    }
    return metrics;
  }
}

let singleton: DummyResourceLoad | null = null;

export function getDummyResourceLoad(): DummyResourceLoad {
  if (!singleton) {
    singleton = new DummyResourceLoad();
  }
  return singleton;
}
