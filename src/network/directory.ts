/**
 * Static / fetched directory of relay nodes (expandable to DHT later).
 * Dev keys match `relay/src/keys.ts` seeds.
 */
import { getRelayHttpUrl, getRelayWsUrl } from './config';
import type { RelayDirectory, RelayNodePublic } from './types';

/** Bundled fallback when HTTP /directory is unreachable. */
export const DEV_RELAY_DIRECTORY: RelayDirectory = {
  v: 1,
  hops: 3,
  nodes: [
    {
      id: 'ox-entry-1',
      role: 'entry',
      x25519PublicKeyHex:
        '07ea7121d8225cf8c705440ed4cb79599593749d69bd837c8d21b3c5a4d79f7e',
      wsUrl: DEFAULT_WS(),
    },
    {
      id: 'ox-middle-1',
      role: 'middle',
      x25519PublicKeyHex:
        '858de45e0471a21b98436fe1c773b213938b51cd01100f8fa2cfbc02d43e4068',
      wsUrl: DEFAULT_WS(),
    },
    {
      id: 'ox-exit-1',
      role: 'exit',
      x25519PublicKeyHex:
        'cba5bc9cc79ab84e43d0e1374d544d7044d66d43b852575e6b3ada871ffc0c17',
      wsUrl: DEFAULT_WS(),
    },
  ],
};

function DEFAULT_WS(): string {
  return getRelayWsUrl();
}

export function withCurrentWsUrl(directory: RelayDirectory): RelayDirectory {
  const wsUrl = getRelayWsUrl();
  return {
    ...directory,
    nodes: directory.nodes.map((n) => ({ ...n, wsUrl })),
  };
}

export async function fetchRelayDirectory(
  timeoutMs = 4000,
): Promise<RelayDirectory> {
  const url = `${getRelayHttpUrl()}/directory`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`directory HTTP ${res.status}`);
    }
    const data = (await res.json()) as RelayDirectory;
    if (data.v !== 1 || !Array.isArray(data.nodes) || data.nodes.length < 3) {
      throw new Error('Annuaire relais invalide.');
    }
    return withCurrentWsUrl(data);
  } finally {
    clearTimeout(timer);
  }
}

/** Prefer live directory; fall back to bundled pubkeys. */
export async function loadRelayDirectory(): Promise<{
  directory: RelayDirectory;
  source: 'network' | 'bundled';
}> {
  try {
    const directory = await fetchRelayDirectory();
    return { directory, source: 'network' };
  } catch {
    return {
      directory: withCurrentWsUrl(DEV_RELAY_DIRECTORY),
      source: 'bundled',
    };
  }
}

export function pickCircuitNodes(directory: RelayDirectory): {
  entry: RelayNodePublic;
  middle: RelayNodePublic;
  exit: RelayNodePublic;
} {
  const entry = directory.nodes.find((n) => n.role === 'entry');
  const middle = directory.nodes.find((n) => n.role === 'middle');
  const exit = directory.nodes.find((n) => n.role === 'exit');
  if (!entry || !middle || !exit) {
    throw new Error('Annuaire incomplet (entry/middle/exit).');
  }
  return { entry, middle, exit };
}
