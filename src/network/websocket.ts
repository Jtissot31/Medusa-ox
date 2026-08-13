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
    return (
      this.transport?.getStatusFr() ?? 'Train & wagons — en attente du relais'
    );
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
   * Forward an onion cell and wait for relay `forward_ack` (or error).
   * Prevents marking contact requests "sent" when the exit hop rejects the cell.
   */
  sendOnionAwaitAck(
    cell: SealedOnionCell,
    timeoutMs = 8_000,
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
      });
      if (!this.sendRawJson({ type: 'onion_forward', cell })) {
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
   * Send a JSON control frame. When the Train is running and the frame fits a
   * wagon, it is queued for the metronome; otherwise sent immediately (plain).
   */
  private sendRawJson(obj: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const text = JSON.stringify(obj);
    if (
      this.obfuscationEnabled &&
      this.transport?.isRunning() &&
      this.transport.enqueueText(text)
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
    this.transport.setOnWagon((wagonHex) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return;
      }
      this.ws.send(JSON.stringify({ type: 'wagon_frame', wagonHex }));
    });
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
        this.handleMessage(String(ev.data));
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
        this.stopTransport();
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
