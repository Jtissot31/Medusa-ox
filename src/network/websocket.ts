/**
 * Reconnecting WebSocket client for the onion entry relay.
 *
 * Tor: bootstrap via TorProxy; when Tor VPN/daemon is active, traffic may be
 * transparent. Otherwise fall back to direct LAN WS (custom onion still works).
 * Obfuscation: optional Train & Wagons fixed-size envelopes on the wire.
 */
import { relayFingerprintHex } from '../crypto/fingerprint';
import {
  getRelayWsUrl,
  relayConnectionHint,
  WS_RECONNECT_MAX_MS,
  WS_RECONNECT_MIN_MS,
} from './config';
import {
  getObfuscatedTransport,
  type ObfuscatedTransport,
} from './ObfuscatedTransport';
import { getTorProxy } from './tor';
import type {
  DeliveryBlob,
  RelayClientEvent,
  RelayConnectionState,
  SealedOnionCell,
} from './types';

type Listener = (event: RelayClientEvent) => void;

export class RelayWebSocketClient {
  private ws: WebSocket | null = null;
  private state: RelayConnectionState = 'disconnected';
  private fingerprint: string | null = null;
  /** Alias blind-index mailboxes (contact requests) — dual-subscribe with fingerprint. */
  private blindIndexes: string[] = [];
  private listeners = new Set<Listener>();
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  /** When true, outbound frames ride the Train metronome (2048-byte wagons). */
  private obfuscationEnabled = true;
  private transport: ObfuscatedTransport | null = null;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener({ type: 'state', state: this.state });
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): RelayConnectionState {
    return this.state;
  }

  /** Wait until subscribed (or timeout) — required before signaling delivery. */
  waitForSubscribed(timeoutMs = 10_000): Promise<void> {
    if (this.state === 'subscribed') {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unsub: (() => void) | null = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        unsub?.();
        unsub = null;
      };

      timer = setTimeout(() => {
        cleanup();
        reject(
          new Error(
            'Relais WebSocket — délai d’abonnement dépassé. Vérifiez npm run relay:start.',
          ),
        );
      }, timeoutMs);

      unsub = this.subscribe((ev) => {
        if (ev.type === 'state' && ev.state === 'subscribed') {
          cleanup();
          resolve();
        }
        if (ev.type === 'state' && ev.state === 'error') {
          cleanup();
          reject(new Error(ev.detail ?? relayConnectionHint(getRelayWsUrl())));
        }
      });

      if (
        this.fingerprint &&
        this.ws &&
        this.ws.readyState === WebSocket.OPEN &&
        (this.state === 'connected' || this.state === 'connecting')
      ) {
        this.refreshMailbox();
      }
    });
  }

  connect(fingerprint: string, blindIndexes?: string[]): void {
    this.fingerprint = relayFingerprintHex(fingerprint);
    if (blindIndexes) {
      this.blindIndexes = blindIndexes
        .map((b) => {
          try {
            return relayFingerprintHex(b);
          } catch {
            return null;
          }
        })
        .filter((b): b is string => Boolean(b));
    }
    this.intentionalClose = false;
    // Best-effort Tor bootstrap (non-blocking); WS opens on direct URL with fallback.
    void getTorProxy().bootstrap();
    this.openSocket();
  }

  setObfuscationEnabled(enabled: boolean): void {
    this.obfuscationEnabled = enabled;
    if (!enabled) {
      this.stopTransport();
    } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.startTransport();
    }
  }

  isObfuscationEnabled(): boolean {
    return this.obfuscationEnabled;
  }

  getObfuscationStatusFr(): string {
    if (!this.obfuscationEnabled) {
      return 'Train & wagons — désactivé';
    }
    const transport = getObfuscatedTransport();
    if (!transport.isRunning()) {
      return 'Train & wagons — arrêté';
    }
    const base = transport.getStatusFr();
    const wsLive = this.ws != null && this.ws.readyState === WebSocket.OPEN;
    if (!wsLive) {
      const dropped = transport.getBeatsDropped();
      if (dropped > 0) {
        return `${base} · relais hors ligne (${dropped} non envoyés)`;
      }
      return `${base} · relais hors ligne`;
    }
    return base;
  }

  /**
   * Send a packed 2048-byte wagon on the wire (Train obfuscation).
   * Returns false when obfuscation is off or the socket is not open.
   */
  sendWagonFrame(wagonHex: string): boolean {
    if (!this.obfuscationEnabled) {
      return false;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify({ type: 'wagon_frame', wagonHex }));
    return true;
  }

  /** Update alias blind-index subscription without dropping fingerprint mailbox. */
  setBlindIndexes(indexes: string[]): void {
    this.blindIndexes = indexes
      .map((b) => {
        try {
          return relayFingerprintHex(b);
        } catch {
          return null;
        }
      })
      .filter((b): b is string => Boolean(b));
    this.refreshMailbox();
  }

  getBlindIndexes(): string[] {
    return [...this.blindIndexes];
  }

  private sendSubscribe(): void {
    if (
      !this.fingerprint ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    this.ws.send(
      JSON.stringify({
        type: 'subscribe',
        fingerprint: this.fingerprint,
        blindIndexes: this.blindIndexes,
      }),
    );
  }

  /** Re-subscribe to drain any pending mailbox (e.g. after app foreground). */
  refreshMailbox(): void {
    this.sendSubscribe();
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.clearReconnect();
    this.clearPing();
    this.stopTransport();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this.setState('disconnected');
  }

  sendOnion(cell: SealedOnionCell): boolean {
    return this.sendRawJson({ type: 'onion_forward', cell });
  }

  /**
   * Round-trip `ping` → `pong` so half-open sockets fail fast before onion send.
   */
  awaitPing(timeoutMs = 3_000): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new Error(
          'WebSocket relais non connecté. Lancez npm run relay:start.',
        ),
      );
    }
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unsub: (() => void) | null = null;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        unsub?.();
        unsub = null;
      };
      timer = setTimeout(() => {
        cleanup();
        reject(
          new Error(
            'Relais — pas de pong (socket morte ?). Vérifiez npm run relay:start.',
          ),
        );
      }, timeoutMs);
      unsub = this.subscribe((ev) => {
        if (ev.type === 'pong') {
          cleanup();
          resolve();
        }
        if (ev.type === 'error') {
          cleanup();
          reject(new Error(ev.message));
        }
        if (ev.type === 'state' && ev.state === 'disconnected') {
          cleanup();
          reject(
            new Error(
              'WebSocket relais non connecté. Lancez npm run relay:start.',
            ),
          );
        }
      });
      if (!this.sendControlJson({ type: 'ping' })) {
        cleanup();
        reject(
          new Error(
            'WebSocket relais non connecté. Lancez npm run relay:start.',
          ),
        );
      }
    });
  }

  /** Close + reopen the mailbox socket (clears half-open state after relay restart). */
  forceReconnect(): void {
    if (!this.fingerprint) {
      return;
    }
    this.openSocket();
  }

  /**
   * Forward an onion cell and wait for relay `forward_ack` (or error).
   * Prevents marking contact requests "sent" when the exit hop rejects the cell.
   * Retries once after ping/reconnect when the socket looks alive but is silent.
   */
  async sendOnionAwaitAck(
    cell: SealedOnionCell,
    timeoutMs = 8_000,
  ): Promise<{ hops: string[] }> {
    try {
      await this.awaitPing(Math.min(3_000, timeoutMs));
      return await this.sendOnionAwaitAckOnce(cell, timeoutMs);
    } catch (first) {
      const msg = first instanceof Error ? first.message : String(first);
      const recoverable =
        /accusé oignon|forward_ack|pas de pong|non connecté|socket morte/i.test(
          msg,
        );
      if (!recoverable || !this.fingerprint) {
        throw first instanceof Error ? first : new Error(msg);
      }
      this.forceReconnect();
      try {
        await this.waitForSubscribed(timeoutMs);
        await this.awaitPing(Math.min(3_000, timeoutMs));
        return await this.sendOnionAwaitAckOnce(cell, timeoutMs);
      } catch (second) {
        throw second instanceof Error
          ? second
          : new Error(
              'Relais — pas d’accusé oignon (forward_ack). Vérifiez npm run relay:start.',
            );
      }
    }
  }

  private sendOnionAwaitAckOnce(
    cell: SealedOnionCell,
    timeoutMs: number,
  ): Promise<{ hops: string[] }> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new Error(
          'WebSocket relais non connecté. Lancez npm run relay:start.',
        ),
      );
    }
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let unsub: (() => void) | null = null;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        unsub?.();
        unsub = null;
      };
      timer = setTimeout(() => {
        cleanup();
        reject(
          new Error(
            'Relais — pas d’accusé oignon (forward_ack). Vérifiez npm run relay:start.',
          ),
        );
      }, timeoutMs);
      unsub = this.subscribe((ev) => {
        if (ev.type === 'forward_ack') {
          cleanup();
          resolve({ hops: ev.hops });
        }
        if (ev.type === 'error') {
          cleanup();
          reject(new Error(ev.message));
        }
        if (ev.type === 'state' && ev.state === 'disconnected') {
          cleanup();
          reject(
            new Error(
              'WebSocket relais non connecté. Lancez npm run relay:start.',
            ),
          );
        }
      });
      if (!this.sendControlJson({ type: 'onion_forward', cell })) {
        cleanup();
        reject(
          new Error(
            'WebSocket relais non connecté. Lancez npm run relay:start.',
          ),
        );
      }
    });
  }

  /** VoIP signaling — opaque ciphertext, zero metadata (recipient fp only). */
  sendCallSignal(payload: {
    to: string;
    ciphertextHex: string;
    nonceHex: string;
  }): boolean {
    return this.sendRawJson({
      type: 'call_signal',
      to: relayFingerprintHex(payload.to),
      ciphertextHex: payload.ciphertextHex,
      nonceHex: payload.nonceHex,
    });
  }

  /**
   * Send a JSON control frame immediately (not via Train wagons).
   * Used when the caller waits for a matching `forward_ack`.
   */
  private sendControlJson(obj: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  /**
   * Send a JSON control frame. When the Train is running and the frame fits a
   * wagon, it is queued for the metronome; otherwise sent immediately (plain).
   */
  private sendRawJson(obj: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const text = JSON.stringify(obj);
    const transport = getObfuscatedTransport();
    if (
      this.obfuscationEnabled &&
      transport.isRunning() &&
      transport.enqueueText(text)
    ) {
      return true;
    }
    this.ws.send(text);
    return true;
  }

  private startTransport(): void {
    if (!this.obfuscationEnabled) {
      return;
    }
    if (!this.transport) {
      this.transport = getObfuscatedTransport();
    }
    this.transport.setOnWagon((wagonHex) => this.sendWagonFrame(wagonHex));
    this.transport.start();
  }

  private stopTransport(): void {
    this.transport?.stop();
  }

  private openSocket(): void {
    this.clearReconnect();
    // Drop any prior socket first so its onclose cannot null the new `this.ws`.
    const prev = this.ws;
    if (prev) {
      this.ws = null;
      this.clearPing();
      try {
        prev.close();
      } catch {
        /* ignore */
      }
    }
    this.setState('connecting', getRelayWsUrl());
    try {
      const ws = new WebSocket(getRelayWsUrl());
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) {
          return;
        }
        this.reconnectAttempt = 0;
        this.setState('connected');
        this.startTransport();
        this.sendSubscribe();
        this.clearPing();
        this.pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            // Keepalive stays plain (and outside the train) so the relay
            // answers even if wagon crypto diverges.
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) {
          return;
        }
        void this.ingestSocketData(ev.data);
      };

      ws.onerror = () => {
        if (this.ws !== ws) {
          return;
        }
        this.emit({
          type: 'error',
          message: relayConnectionHint(getRelayWsUrl()),
        });
      };

      ws.onclose = () => {
        if (this.ws !== ws) {
          return;
        }
        this.clearPing();
        // Keep the Train metronome running — dummy wagons resume once WS reconnects.
        this.ws = null;
        if (this.intentionalClose) {
          this.setState('disconnected');
          return;
        }
        this.setState('disconnected', 'reconnect…');
        this.scheduleReconnect();
      };
    } catch (e) {
      this.setState(
        'error',
        e instanceof Error ? e.message : 'Connexion impossible',
      );
      this.scheduleReconnect();
    }
  }

  /** Coerce RN / web WS payloads (string | ArrayBuffer | Blob) to text. */
  private async ingestSocketData(data: unknown): Promise<void> {
    try {
      let raw: string;
      if (typeof data === 'string') {
        raw = data;
      } else if (data instanceof ArrayBuffer) {
        raw = new TextDecoder().decode(data);
      } else if (ArrayBuffer.isView(data)) {
        raw = new TextDecoder().decode(data);
      } else if (
        typeof Blob !== 'undefined' &&
        data instanceof Blob
      ) {
        raw = await data.text();
      } else {
        raw = String(data);
      }
      this.handleMessage(raw);
    } catch {
      /* ignore malformed frames */
    }
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type;
    if (type === 'subscribed') {
      this.setState('subscribed');
      return;
    }
    if (type === 'pong') {
      this.emit({
        type: 'pong',
        t: typeof msg.t === 'number' ? msg.t : Date.now(),
      });
      return;
    }
    if (type === 'delivery' && Array.isArray(msg.blobs)) {
      this.emit({
        type: 'delivery',
        blobs: msg.blobs as DeliveryBlob[],
      });
      return;
    }
    if (type === 'forward_ack' && Array.isArray(msg.hops)) {
      this.emit({
        type: 'forward_ack',
        hops: msg.hops as string[],
      });
      return;
    }
    if (type === 'error' && typeof msg.message === 'string') {
      this.emit({ type: 'error', message: msg.message });
    }
    if (
      type === 'call_signal' &&
      typeof msg.ciphertextHex === 'string' &&
      typeof msg.nonceHex === 'string'
    ) {
      this.emit({
        type: 'call_signal',
        ciphertextHex: msg.ciphertextHex,
        nonceHex: msg.nonceHex,
      });
    }
    if (type === 'relay_migration') {
      this.emit({ type: 'relay_migration', signal: msg });
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionalClose) {
      return;
    }
    this.clearReconnect();
    const delay = Math.min(
      WS_RECONNECT_MAX_MS,
      WS_RECONNECT_MIN_MS * 2 ** this.reconnectAttempt,
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => this.openSocket(), delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private setState(state: RelayConnectionState, detail?: string): void {
    this.state = state;
    this.emit({ type: 'state', state, detail });
  }

  private emit(event: RelayClientEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

let singleton: RelayWebSocketClient | null = null;

export function getRelayClient(): RelayWebSocketClient {
  if (!singleton) {
    singleton = new RelayWebSocketClient();
  }
  return singleton;
}
