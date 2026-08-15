import type { AppLocale } from './preferences';

export type SettingsCopy = {
  title: string;
  language: string;
  languageFr: string;
  languageEn: string;
  appearance: string;
  darkTheme: string;
  darkThemeLocked: string;
  notifications: string;
  notificationsHint: string;
  privacy: string;
  blocked: string;
  blockedEmpty: string;
  blockedCount: (n: number) => string;
  unblock: string;
  subscription: string;
  plusTitle: string;
  plusStatus: string;
  restorePurchases: string;
  mockEnable: string;
  mockDisable: string;
  security: string;
  biometricLock: string;
  biometricUnavailable: string;
  lockVault: string;
  about: string;
  version: string;
};

const FR: SettingsCopy = {
  title: 'Paramètres',
  language: 'Langue',
  languageFr: 'Français (CA)',
  languageEn: 'English',
  appearance: 'Apparence',
  darkTheme: 'Thème sombre',
  darkThemeLocked: 'Toujours actif',
  notifications: 'Notifications',
  notificationsHint: 'Alertes locales',
  privacy: 'Confidentialité',
  blocked: 'Bloqués',
  blockedEmpty: 'Aucun contact bloqué',
  blockedCount: (n) => (n === 0 ? 'Aucun' : `${n}`),
  unblock: 'Débloquer',
  subscription: 'Abonnement',
  plusTitle: 'MEDUSA OX Plus',
  plusStatus: 'Statut',
  restorePurchases: 'Restaurer les achats',
  mockEnable: 'Activer la démo Plus',
  mockDisable: 'Désactiver la démo Plus',
  security: 'Sécurité',
  biometricLock: 'Biométrie (optionnel)',
  biometricUnavailable: 'Indisponible — le coffre s’ouvre au PIN',
  lockVault: 'Verrouiller le coffre',
  about: 'À propos',
  version: 'Version',
};

const EN: SettingsCopy = {
  title: 'Settings',
  language: 'Language',
  languageFr: 'Français (CA)',
  languageEn: 'English',
  appearance: 'Appearance',
  darkTheme: 'Dark theme',
  darkThemeLocked: 'Always on',
  notifications: 'Notifications',
  notificationsHint: 'Local alerts',
  privacy: 'Privacy',
  blocked: 'Blocked',
  blockedEmpty: 'No blocked contacts',
  blockedCount: (n) => (n === 0 ? 'None' : `${n}`),
  unblock: 'Unblock',
  subscription: 'Subscription',
  plusTitle: 'MEDUSA OX Plus',
  plusStatus: 'Status',
  restorePurchases: 'Restore purchases',
  mockEnable: 'Enable Plus demo',
  mockDisable: 'Disable Plus demo',
  security: 'Security',
  biometricLock: 'Biometrics (optional)',
  biometricUnavailable: 'Unavailable — vault unlocks with PIN',
  lockVault: 'Lock vault',
  about: 'About',
  version: 'Version',
};

export function settingsCopy(locale: AppLocale): SettingsCopy {
  return locale === 'en' ? EN : FR;
}
