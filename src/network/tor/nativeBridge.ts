/**
 * Optional native Tor bridge loader.
 * Returns null on web / Expo Go / when the module is not linked.
 */
import { Platform } from 'react-native';

import type { TorNativeBridge } from './types';

type NativeModuleShape = {
  TorProxy?: TorNativeBridge;
  bootstrap?: TorNativeBridge['bootstrap'];
  getStatus?: TorNativeBridge['getStatus'];
  shutdown?: TorNativeBridge['shutdown'];
  isOrbotInstalled?: TorNativeBridge['isOrbotInstalled'];
  probeSocks?: TorNativeBridge['probeSocks'];
  openOrbot?: TorNativeBridge['openOrbot'];
};

function isTorBridge(mod: unknown): mod is TorNativeBridge {
  if (!mod || typeof mod !== 'object') {
    return false;
  }
  const m = mod as TorNativeBridge;
  return (
    typeof m.bootstrap === 'function' && typeof m.getStatus === 'function'
  );
}

/**
 * Attempt to resolve a linked native module.
 * Expected Expo module name: `TorProxy` (see modules/tor-proxy).
 */
export function loadTorNativeBridge(): TorNativeBridge | null {
  if (Platform.OS === 'web') {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('tor-proxy') as NativeModuleShape | TorNativeBridge;
    if (isTorBridge(mod)) {
      return mod;
    }
    const nested = (mod as NativeModuleShape).TorProxy;
    if (isTorBridge(nested)) {
      return nested;
    }
    return null;
  } catch {
    return null;
  }
}
