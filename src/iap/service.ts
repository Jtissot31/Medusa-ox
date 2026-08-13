/**
 * IAP — abonnements OX Plus.
 * - Build natif : expo-iap (StoreKit 2 / Play Billing)
 * - Expo Go : dégradation gracieuse + entitlement mock + copy FR claire
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import {
  FREE_ENTITLEMENT,
  IAP_PRODUCT_IDS,
  IAP_SUBSCRIPTION_SKUS,
  MOCK_PLUS_ENTITLEMENT,
  type EntitlementSnapshot,
  type IapProductId,
} from './products';

export type IapCatalogItem = {
  id: IapProductId;
  title: string;
  description: string;
  priceLabel: string;
};

export type IapInitResult = {
  connected: boolean;
  nativeAvailable: boolean;
  expoGo: boolean;
  messageFr: string;
};

type NativeIap = {
  initConnection: () => Promise<boolean>;
  endConnection: () => Promise<void>;
  fetchProducts: (params: {
    skus: string[];
    type: 'subs';
  }) => Promise<Array<{ id?: string; productId?: string; title?: string; description?: string; displayPrice?: string; localizedPrice?: string }>>;
  getActiveSubscriptions: (ids?: string[]) => Promise<Array<{ productId?: string; id?: string }>>;
  requestPurchase: (params: {
    request: {
      apple?: { sku: string };
      google?: { skus: string[] };
    };
    type: 'subs';
  }) => Promise<unknown>;
  finishTransaction: (params: {
    purchase: unknown;
    isConsumable?: boolean;
  }) => Promise<void>;
  restorePurchases: () => Promise<void>;
  purchaseUpdatedListener: (cb: (p: unknown) => void) => { remove: () => void };
};

let nativeModule: NativeIap | null | undefined;
let entitlement: EntitlementSnapshot = { ...FREE_ENTITLEMENT };
let catalog: IapCatalogItem[] = defaultCatalog();
const listeners = new Set<(e: EntitlementSnapshot) => void>();

function defaultCatalog(): IapCatalogItem[] {
  return [
    {
      id: IAP_PRODUCT_IDS.monthly,
      title: 'OX Plus — Mensuel',
      description: 'Support du réseau anonyme · sans pub',
      priceLabel: '4,99 € / mois',
    },
    {
      id: IAP_PRODUCT_IDS.yearly,
      title: 'OX Plus — Annuel',
      description: '2 mois offerts · support prioritaire',
      priceLabel: '49,99 € / an',
    },
  ];
}

export function isExpoGo(): boolean {
  return Constants.appOwnership === 'expo';
}

function notify(): void {
  for (const l of listeners) {
    l(entitlement);
  }
}

export function subscribeEntitlement(
  listener: (e: EntitlementSnapshot) => void,
): () => void {
  listeners.add(listener);
  listener(entitlement);
  return () => {
    listeners.delete(listener);
  };
}

export function getEntitlement(): EntitlementSnapshot {
  return entitlement;
}

export function getIapCatalog(): IapCatalogItem[] {
  return catalog;
}

async function loadNative(): Promise<NativeIap | null> {
  if (nativeModule !== undefined) {
    return nativeModule;
  }
  if (isExpoGo() || Platform.OS === 'web') {
    nativeModule = null;
    return null;
  }
  try {
    // Dynamic import — avoids hard crash when native binary lacks the module.
    const mod = (await import('expo-iap')) as unknown as NativeIap;
    if (typeof mod.initConnection !== 'function') {
      nativeModule = null;
      return null;
    }
    nativeModule = mod;
    return mod;
  } catch {
    nativeModule = null;
    return null;
  }
}

export async function initIap(): Promise<IapInitResult> {
  if (isExpoGo()) {
    entitlement = { ...FREE_ENTITLEMENT };
    catalog = defaultCatalog();
    notify();
    return {
      connected: false,
      nativeAvailable: false,
      expoGo: true,
      messageFr:
        'Expo Go : les achats in-app ne sont pas disponibles. Utilisez un build natif (prebuild) pour StoreKit / Play Billing, ou activez la simulation OX Plus.',
    };
  }

  const iap = await loadNative();
  if (!iap) {
    entitlement = { ...FREE_ENTITLEMENT };
    notify();
    return {
      connected: false,
      nativeAvailable: false,
      expoGo: false,
      messageFr:
        'Module IAP natif indisponible. Lancez `npx expo prebuild` puis un build iOS/Android.',
    };
  }

  try {
    const ok = await iap.initConnection();
    if (ok) {
      try {
        const products = await iap.fetchProducts({
          skus: [...IAP_SUBSCRIPTION_SKUS],
          type: 'subs',
        });
        if (products.length > 0) {
          catalog = products.map((p) => {
            const id = (p.id ?? p.productId ?? IAP_PRODUCT_IDS.monthly) as IapProductId;
            return {
              id,
              title: p.title ?? id,
              description: p.description ?? '',
              priceLabel: p.displayPrice ?? p.localizedPrice ?? '—',
            };
          });
        }
      } catch {
        catalog = defaultCatalog();
      }
      await refreshEntitlementFromStore();
    }
    return {
      connected: ok,
      nativeAvailable: true,
      expoGo: false,
      messageFr: ok
        ? 'Magasin connecté (StoreKit / Play Billing).'
        : 'Connexion magasin échouée.',
    };
  } catch (e) {
    return {
      connected: false,
      nativeAvailable: true,
      expoGo: false,
      messageFr: e instanceof Error ? e.message : 'Erreur IAP',
    };
  }
}

export async function refreshEntitlementFromStore(): Promise<EntitlementSnapshot> {
  const iap = await loadNative();
  if (!iap || isExpoGo()) {
    return entitlement;
  }
  try {
    const active = await iap.getActiveSubscriptions([...IAP_SUBSCRIPTION_SKUS]);
    if (active.length > 0) {
      const sku = (active[0]?.productId ??
        active[0]?.id ??
        IAP_PRODUCT_IDS.monthly) as IapProductId;
      entitlement = {
        tier: 'ox_plus',
        mock: false,
        activeSku: sku,
        expiresAt: null,
        source: 'store',
        statusLabelFr: 'OX Plus actif',
        caveatFr: null,
      };
    } else if (!entitlement.mock) {
      entitlement = { ...FREE_ENTITLEMENT };
    }
  } catch {
    /* keep current */
  }
  notify();
  return entitlement;
}

/** Simulation locale — uniquement pour Expo Go / démo review interne. */
export function enableMockPlus(): EntitlementSnapshot {
  entitlement = { ...MOCK_PLUS_ENTITLEMENT };
  notify();
  return entitlement;
}

export function disableMockPlus(): EntitlementSnapshot {
  entitlement = { ...FREE_ENTITLEMENT };
  notify();
  return entitlement;
}

export async function purchaseSubscription(
  sku: IapProductId,
): Promise<{ ok: boolean; messageFr: string }> {
  if (isExpoGo()) {
    return {
      ok: false,
      messageFr:
        'Achat réel impossible dans Expo Go. Activez la simulation, ou compilez un build natif.',
    };
  }
  const iap = await loadNative();
  if (!iap) {
    return {
      ok: false,
      messageFr: 'Module IAP natif manquant. `npx expo prebuild` requis.',
    };
  }
  try {
    await iap.requestPurchase({
      request: {
        apple: { sku },
        google: { skus: [sku] },
      },
      type: 'subs',
    });
    await refreshEntitlementFromStore();
    return { ok: true, messageFr: 'Achat envoyé au magasin.' };
  } catch (e) {
    return {
      ok: false,
      messageFr: e instanceof Error ? e.message : 'Achat annulé ou échoué',
    };
  }
}

export async function restoreSubscriptions(): Promise<{
  ok: boolean;
  messageFr: string;
}> {
  if (isExpoGo()) {
    return {
      ok: false,
      messageFr: 'Restauration impossible dans Expo Go (build natif requis).',
    };
  }
  const iap = await loadNative();
  if (!iap) {
    return { ok: false, messageFr: 'Module IAP indisponible.' };
  }
  try {
    await iap.restorePurchases();
    const snap = await refreshEntitlementFromStore();
    return {
      ok: true,
      messageFr:
        snap.tier === 'ox_plus'
          ? 'Abonnement restauré.'
          : 'Aucun abonnement actif trouvé.',
    };
  } catch (e) {
    return {
      ok: false,
      messageFr: e instanceof Error ? e.message : 'Restauration échouée',
    };
  }
}

export async function endIap(): Promise<void> {
  const iap = await loadNative();
  if (iap) {
    try {
      await iap.endConnection();
    } catch {
      /* ignore */
    }
  }
}
