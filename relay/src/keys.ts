/**
 * Deterministic relay X25519 identities for local 3-hop onion simulation.
 * Public keys MUST match `src/network/directory.ts` on the mobile client.
 */
import { x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';

export type RelayRole = 'entry' | 'middle' | 'exit';

export type RelayNode = {
  id: string;
  role: RelayRole;
  secretKey: Uint8Array;
  publicKeyHex: string;
};

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function nodeFromSeed(id: string, role: RelayRole, seedLabel: string): RelayNode {
  const secretKey = sha256(utf8(seedLabel));
  return {
    id,
    role,
    secretKey,
    publicKeyHex: bytesToHex(x25519.getPublicKey(secretKey)),
  };
}

export const RELAY_NODES: readonly RelayNode[] = [
  nodeFromSeed('ox-entry-1', 'entry', 'MEDUSA-OX-RELAY-ENTRY-v1'),
  nodeFromSeed('ox-middle-1', 'middle', 'MEDUSA-OX-RELAY-MIDDLE-v1'),
  nodeFromSeed('ox-exit-1', 'exit', 'MEDUSA-OX-RELAY-EXIT-v1'),
];

export function getNode(id: string): RelayNode | undefined {
  return RELAY_NODES.find((n) => n.id === id);
}

export function getNodeByRole(role: RelayRole): RelayNode {
  const node = RELAY_NODES.find((n) => n.role === role);
  if (!node) {
    throw new Error(`Nœud ${role} manquant.`);
  }
  return node;
}

export function publicDirectory(listenHost: string, port: number) {
  const wsBase = `ws://${listenHost}:${port}/ws`;
  return {
    v: 1 as const,
    hops: 3,
    nodes: RELAY_NODES.map((n) => ({
      id: n.id,
      role: n.role,
      x25519PublicKeyHex: n.publicKeyHex,
      /** Dev: all logical hops share one WebSocket endpoint (in-process forward). */
      wsUrl: wsBase,
    })),
  };
}
