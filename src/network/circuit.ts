import { loadRelayDirectory, pickCircuitNodes } from './directory';
import type { Circuit } from './types';

let activeCircuit: Circuit | null = null;

export function getActiveCircuit(): Circuit | null {
  return activeCircuit;
}

export function clearActiveCircuit(): void {
  activeCircuit = null;
}

/** Build (or rebuild) a 3-hop circuit from the relay directory. */
export async function buildCircuit(): Promise<{
  circuit: Circuit;
  directorySource: 'network' | 'bundled';
}> {
  const { directory, source } = await loadRelayDirectory();
  const hops = pickCircuitNodes(directory);
  activeCircuit = {
    ...hops,
    builtAt: Date.now(),
  };
  return { circuit: activeCircuit, directorySource: source };
}

export function describeCircuit(circuit: Circuit | null): string {
  if (!circuit) {
    return 'Aucun circuit';
  }
  return `${circuit.entry.id} → ${circuit.middle.id} → ${circuit.exit.id}`;
}
