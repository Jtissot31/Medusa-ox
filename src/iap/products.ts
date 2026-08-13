/**
 * Identifiants d’abonnement App Store / Play Billing.
 * À créer dans App Store Connect et Google Play Console avant review.
 */
export const IAP_PRODUCT_IDS = {
  monthly: 'ox.medusa.plus.monthly',
  yearly: 'ox.medusa.plus.yearly',
} as const;

export type IapProductId =
  (typeof IAP_PRODUCT_IDS)[keyof typeof IAP_PRODUCT_IDS];

export const IAP_SUBSCRIPTION_SKUS: IapProductId[] = [
  IAP_PRODUCT_IDS.monthly,
  IAP_PRODUCT_IDS.yearly,
];

export type OxTier = 'free' | 'ox_plus';

export type EntitlementSnapshot = {
  tier: OxTier;
  /** true = entitlement simulé (Expo Go / store indisponible). */
  mock: boolean;
  activeSku: IapProductId | null;
  expiresAt: number | null;
  source: 'store' | 'mock' | 'none';
  /** Copy FR pour l’UI Paramètres. */
  statusLabelFr: string;
  caveatFr: string | null;
};

export const FREE_ENTITLEMENT: EntitlementSnapshot = {
  tier: 'free',
  mock: false,
  activeSku: null,
  expiresAt: null,
  source: 'none',
  statusLabelFr: 'Gratuit',
  caveatFr: null,
};

export const MOCK_PLUS_ENTITLEMENT: EntitlementSnapshot = {
  tier: 'ox_plus',
  mock: true,
  activeSku: IAP_PRODUCT_IDS.monthly,
  expiresAt: null,
  source: 'mock',
  statusLabelFr: 'OX Plus (simulation)',
  caveatFr:
    'Les achats réels nécessitent un build natif (StoreKit / Play Billing). Expo Go ne peut pas finaliser d’abonnement.',
};
