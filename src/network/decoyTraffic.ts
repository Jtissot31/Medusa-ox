/**
 * Train & Wagons decoy traffic — start the metronome as soon as the vault is open.
 *
 * Wagons are packed on every beat (500 ms foreground / 45 s background).
 * Real payloads dequeue first; an empty queue yields a 2048-byte dummy wagon.
 * Delivery goes through the relay WebSocket when connected; beats are counted either way.
 */
import { getObfuscatedTransport } from './ObfuscatedTransport';
import { getRelayClient } from './websocket';

let started = false;

/** Wire the wagon sink and start the Train metronome (idempotent). */
export function ensureDecoyTrafficStarted(): void {
  const transport = getObfuscatedTransport();
  const client = getRelayClient();
  transport.setOnWagon((wagonHex) => client.sendWagonFrame(wagonHex));
  if (!transport.isRunning()) {
    transport.start();
  }
  started = true;
}

export function isDecoyTrafficStarted(): boolean {
  return started && getObfuscatedTransport().isRunning();
}
