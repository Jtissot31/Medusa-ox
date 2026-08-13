/**
 * JS facade for TorProxy native module (Orbot + SOCKS probe).
 * Uses requireOptionalNativeModule so Expo Go / web stay safe.
 */
import { requireOptionalNativeModule } from 'expo-modules-core';
import { Linking, Platform } from 'react-native';

export type TorProxyNativeStatus = {
  ready: boolean;
  socksHost?: string;
  socksPort?: number;
  detail?: string;
  orbotInstalled?: boolean;
  socksReachable?: boolean;
  mode?: string;
};

export type TorProxyNativeBootstrap = {
  socksHost: string;
  socksPort: number;
  orbotInstalled?: boolean;
  socksReachable?: boolean;
  mode?: string;
};

export type TorProxyNative = {
  bootstrap(): Promise<TorProxyNativeBootstrap>;
  getStatus(): Promise<TorProxyNativeStatus>;
  shutdown(): Promise<void>;
  isOrbotInstalled(): Promise<boolean>;
  probeSocks(host: string, port: number): Promise<boolean>;
  openOrbot(): Promise<boolean>;
};

type NativeShape = Partial<TorProxyNative> & {
  bootstrap?: TorProxyNative['bootstrap'];
  getStatus?: TorProxyNative['getStatus'];
  shutdown?: TorProxyNative['shutdown'];
};

const native: NativeShape | null =
  Platform.OS === 'web'
    ? null
    : requireOptionalNativeModule<NativeShape>('TorProxy');

const ORBOT_SCHEMES = ['orbot://', 'orbot-auth://'] as const;
const PLAY_ORBOT =
  'https://play.google.com/store/apps/details?id=org.torproject.android';
const APP_STORE_ORBOT = 'https://apps.apple.com/app/orbot/id1609461599';

async function openOrbotFallback(): Promise<boolean> {
  for (const scheme of ORBOT_SCHEMES) {
    try {
      const can = await Linking.canOpenURL(scheme);
      if (can) {
        await Linking.openURL(scheme);
        return true;
      }
    } catch {
      /* continue */
    }
  }
  try {
    const url = Platform.OS === 'ios' ? APP_STORE_ORBOT : PLAY_ORBOT;
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

const TorProxy: TorProxyNative = {
  async bootstrap() {
    if (native?.bootstrap) {
      return native.bootstrap();
    }
    throw new Error(
      'TorProxy native module not linked. Rebuild with npx expo prebuild && expo run:android.',
    );
  },

  async getStatus() {
    if (native?.getStatus) {
      return native.getStatus();
    }
    return {
      ready: false,
      detail:
        Platform.OS === 'web'
          ? 'Tor non supporté sur web'
          : 'Tor non lié — relais LAN direct (installez Orbot VPN ou module tor-native)',
      orbotInstalled: false,
      socksReachable: false,
    };
  },

  async shutdown() {
    if (native?.shutdown) {
      await native.shutdown();
    }
  },

  async isOrbotInstalled() {
    if (native?.isOrbotInstalled) {
      return native.isOrbotInstalled();
    }
    if (Platform.OS === 'web') {
      return false;
    }
    for (const scheme of ORBOT_SCHEMES) {
      try {
        if (await Linking.canOpenURL(scheme)) {
          return true;
        }
      } catch {
        /* continue */
      }
    }
    return false;
  },

  async probeSocks(host: string, port: number) {
    if (native?.probeSocks) {
      return native.probeSocks(host, port);
    }
    return false;
  },

  async openOrbot() {
    if (native?.openOrbot) {
      return native.openOrbot();
    }
    return openOrbotFallback();
  },
};

export default TorProxy;
export { TorProxy };
