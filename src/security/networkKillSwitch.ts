/**
 * Kill Switch réseau — coupe relais / oignon / Tor à l’arrière-plan si activé.
 */
import { AppState, type AppStateStatus } from 'react-native';

import { getOnionRouter, getRelayClient, getTorProxy } from '../network';

import { isDefenseFeatureEnabled } from './defenseToggle';
import {
  loadDefensePreferences,
  subscribeDefensePreferences,
} from './defensePreferences';

let appSub: { remove: () => void } | null = null;
let prefsUnsub: (() => void) | null = null;
let started = false;

async function severNetworkBestEffort(): Promise<void> {
  try {
    getOnionRouter().stop();
  } catch {
    // ignore
  }
  try {
    getRelayClient().disconnect();
  } catch {
    // ignore
  }
  try {
    await getTorProxy().shutdown();
  } catch {
    // ignore
  }
}

function onAppStateChange(next: AppStateStatus): void {
  if (next !== 'background' && next !== 'inactive') {
    return;
  }
  if (!isDefenseFeatureEnabled('network-kill')) {
    return;
  }
  void severNetworkBestEffort();
}

function syncWatch(): void {
  const enabled = isDefenseFeatureEnabled('network-kill');
  if (enabled && !appSub) {
    appSub = AppState.addEventListener('change', onAppStateChange);
    return;
  }
  if (!enabled && appSub) {
    appSub.remove();
    appSub = null;
  }
}

/**
 * Démarre une fois (VaultGate) — écoute préférences + AppState.
 */
export function ensureNetworkKillWatch(): void {
  if (started) {
    return;
  }
  started = true;
  void loadDefensePreferences().then(() => {
    syncWatch();
  });
  prefsUnsub = subscribeDefensePreferences(() => {
    syncWatch();
  });
}

export async function severNetworkNow(): Promise<void> {
  await severNetworkBestEffort();
}
