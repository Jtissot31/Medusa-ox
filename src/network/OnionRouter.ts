/**
 * Onion router with signed migration failover.
 *
 * Listens for relay-signed migration signals, switches Tor .onion / WS endpoint
 * within ~2s, and re-queues pending onion forwards after reconnect.
 *
 * Limitation: requires relay to emit `relay_migration` and reachable alternate
 * endpoint (Tor hidden service or LAN fallback). Expo Go cannot host a .onion.
 */
import Constants from 'expo-constants';

import { utf8 } from '../crypto/bytes';
import { verifyEd25519Hex } from '../crypto/sign';

import { getRelayWsUrl, setRelayWsUrlOverride } from './config';
import type { RelayClientEvent, SealedOnionCell } from './types';
import { getRelayClient, RelayWebSocketClient } from './websocket';

export type RelayMigrationSignal = {
  type: 'relay_migration';
  v: 1;
  newWsUrl: string;
  /** Unix ms — reject stale signals. */
  issuedAt: number;
  expiresAt: number;
  /** Ed25519 signature over canonical payload bytes (without signature field). */
  signatureHex: string;
  /** Optional human label (e.g. onion hostname). */
  label?: string;
};

export type PendingOnionSend = {
  id: string;
  cell: SealedOnionCell;
  enqueuedAt: number;
};

export type OnionRouterListener = (event: OnionRouterEvent) => void;

export type OnionRouterEvent =
  | { type: 'migration_started'; from: string; to: string }
  | { type: 'migration_complete'; wsUrl: string; requeued: number }
  | { type: 'migration_failed'; reason: string }
  | { type: 'pending_queued'; count: number };

type Extra = {
  relayMigrationAuthorityPubHex?: string;
};

const MIGRATION_SWITCH_BUDGET_MS = 2_000;
const MAX_PENDING_SENDS = 256;

function readMigrationAuthorityPubHex(): string | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as Extra;
  const hex = extra.relayMigrationAuthorityPubHex?.trim();
  return hex && hex.length > 0 ? hex : null;
}

function canonicalMigrationBytes(signal: Omit<RelayMigrationSignal, 'signatureHex'>): Uint8Array {
  const body = {
    type: signal.type,
    v: signal.v,
    newWsUrl: signal.newWsUrl,
    issuedAt: signal.issuedAt,
    expiresAt: signal.expiresAt,
    label: signal.label ?? null,
  };
  return utf8(JSON.stringify(body));
}

export function parseMigrationSignal(raw: unknown): RelayMigrationSignal | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const msg = raw as Partial<RelayMigrationSignal>;
  if (
    msg.type !== 'relay_migration' ||
    msg.v !== 1 ||
    typeof msg.newWsUrl !== 'string' ||
    typeof msg.issuedAt !== 'number' ||
    typeof msg.expiresAt !== 'number' ||
    typeof msg.signatureHex !== 'string'
  ) {
    return null;
  }
  return msg as RelayMigrationSignal;
}

export function verifyMigrationSignal(signal: RelayMigrationSignal): boolean {
  const authority = readMigrationAuthorityPubHex();
  if (!authority) {
    // Dev mode: unsigned migration rejected unless authority configured.
    return false;
  }
  const now = Date.now();
  if (now < signal.issuedAt || now > signal.expiresAt) {
    return false;
  }
  const { signatureHex, ...rest } = signal;
  return verifyEd25519Hex(
    authority,
    canonicalMigrationBytes(rest),
    signatureHex,
  );
}

/** Resolved WS URL — override after migration, else config default. */
export function getActiveRelayWsUrl(): string {
  return getRelayWsUrl();
}

export class OnionRouter {
  private client: RelayWebSocketClient;
  private listeners = new Set<OnionRouterListener>();
  private pending: PendingOnionSend[] = [];
  private migrating = false;
  private unsubRelay: (() => void) | null = null;
  private migrationTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFingerprint: string | null = null;
  private lastBlindIndexes: string[] = [];

  constructor(client: RelayWebSocketClient = getRelayClient()) {
    this.client = client;
  }

  subscribe(listener: OnionRouterListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(fingerprint: string, blindIndexes?: string[]): void {
    this.lastFingerprint = fingerprint;
    this.lastBlindIndexes = blindIndexes ?? [];
    this.attachRelayListener();
    this.client.connect(fingerprint, blindIndexes);
  }

  stop(): void {
    this.clearMigrationTimer();
    this.unsubRelay?.();
    this.unsubRelay = null;
    this.client.disconnect();
  }

  getPendingCount(): number {
    return this.pending.length;
  }

  /** Queue onion forward; flushed automatically after migration reconnect. */
  sendOnion(cell: SealedOnionCell): boolean {
    if (this.client.getState() === 'subscribed') {
      return this.client.sendOnion(cell);
    }
    this.enqueuePending(cell);
    return true;
  }

  async sendOnionAwaitAck(
    cell: SealedOnionCell,
    timeoutMs = 8_000,
  ): Promise<{ hops: string[] }> {
    if (this.client.getState() !== 'subscribed') {
      this.enqueuePending(cell);
      throw new Error('Relais en migration — message mis en file d’attente.');
    }
    return this.client.sendOnionAwaitAck(cell, timeoutMs);
  }

  /** Handle signed migration frame from relay (also wired via websocket hook). */
  async handleMigrationSignal(signal: RelayMigrationSignal): Promise<boolean> {
    if (!verifyMigrationSignal(signal)) {
      this.emit({ type: 'migration_failed', reason: 'Signature migration invalide.' });
      return false;
    }
    if (this.migrating) {
      return false;
    }
    this.migrating = true;
    const from = getActiveRelayWsUrl();
    this.emit({ type: 'migration_started', from, to: signal.newWsUrl });

    this.clearMigrationTimer();
    this.migrationTimer = setTimeout(() => {
      void this.completeMigration(signal.newWsUrl);
    }, Math.min(MIGRATION_SWITCH_BUDGET_MS, 500));

    return true;
  }

  private async completeMigration(newWsUrl: string): Promise<void> {
    try {
      setRelayWsUrlOverride(newWsUrl);
      this.client.disconnect();
      await new Promise((r) => setTimeout(r, 200));
      if (this.lastFingerprint) {
        this.client.connect(this.lastFingerprint, this.lastBlindIndexes);
      }
      const requeued = await this.flushPending();
      this.emit({
        type: 'migration_complete',
        wsUrl: newWsUrl,
        requeued,
      });
    } catch {
      this.emit({ type: 'migration_failed', reason: 'Bascule relais échouée.' });
    } finally {
      this.migrating = false;
      this.clearMigrationTimer();
    }
  }

  private async flushPending(): Promise<number> {
    const batch = [...this.pending];
    this.pending = [];
    let sent = 0;
    for (const item of batch) {
      if (this.client.sendOnion(item.cell)) {
        sent += 1;
      } else {
        this.pending.push(item);
      }
    }
    return sent;
  }

  private enqueuePending(cell: SealedOnionCell): void {
    if (this.pending.length >= MAX_PENDING_SENDS) {
      this.pending.shift();
    }
    this.pending.push({
      id: `pq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      cell,
      enqueuedAt: Date.now(),
    });
    this.emit({ type: 'pending_queued', count: this.pending.length });
  }

  private attachRelayListener(): void {
    if (this.unsubRelay) {
      return;
    }
    this.unsubRelay = this.client.subscribe((ev) => {
      this.onRelayEvent(ev);
    });
  }

  private onRelayEvent(ev: RelayClientEvent): void {
    if (ev.type === 'relay_migration') {
      const signal = parseMigrationSignal(ev.signal);
      if (signal) {
        void this.handleMigrationSignal(signal);
      }
      return;
    }
    if (ev.type === 'state' && ev.state === 'subscribed' && this.pending.length > 0) {
      void this.flushPending();
    }
  }

  private emit(event: OnionRouterEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private clearMigrationTimer(): void {
    if (this.migrationTimer) {
      clearTimeout(this.migrationTimer);
      this.migrationTimer = null;
    }
  }
}

let singleton: OnionRouter | null = null;

export function getOnionRouter(): OnionRouter {
  if (!singleton) {
    singleton = new OnionRouter();
  }
  return singleton;
}

/** Sign a migration signal (relay operator tooling — not used on client hot path). */
export function buildMigrationSignalPayload(
  newWsUrl: string,
  ttlMs: number,
  label?: string,
): Omit<RelayMigrationSignal, 'signatureHex'> {
  const issuedAt = Date.now();
  return {
    type: 'relay_migration',
    v: 1,
    newWsUrl,
    issuedAt,
    expiresAt: issuedAt + ttlMs,
    label,
  };
}
