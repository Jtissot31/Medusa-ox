/**
 * Préférences locales Paramètres (langue, notifs, bio).
 * Persistées via SecureStore / localStorage web — hors vault SQLCipher.
 */
import { getSecret, setSecret } from '../storage/secureStore';

const PREFS_KEY = 'ox.settings.prefs.v1';

export type AppLocale = 'fr' | 'en';

export type SettingsPreferences = {
  locale: AppLocale;
  notificationsEnabled: boolean;
  biometricLockPreferred: boolean;
};

const DEFAULTS: SettingsPreferences = {
  locale: 'fr',
  notificationsEnabled: true,
  biometricLockPreferred: false,
};

let cache: SettingsPreferences | null = null;
const listeners = new Set<(prefs: SettingsPreferences) => void>();

function notify(prefs: SettingsPreferences): void {
  for (const listener of listeners) {
    listener(prefs);
  }
}

function parsePrefs(raw: string | null): SettingsPreferences {
  if (!raw) {
    return { ...DEFAULTS };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SettingsPreferences>;
    return {
      locale: parsed.locale === 'en' ? 'en' : 'fr',
      notificationsEnabled:
        typeof parsed.notificationsEnabled === 'boolean'
          ? parsed.notificationsEnabled
          : DEFAULTS.notificationsEnabled,
      biometricLockPreferred:
        typeof parsed.biometricLockPreferred === 'boolean'
          ? parsed.biometricLockPreferred
          : DEFAULTS.biometricLockPreferred,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function loadSettingsPreferences(): Promise<SettingsPreferences> {
  if (cache) {
    return cache;
  }
  try {
    const raw = await getSecret(PREFS_KEY);
    cache = parsePrefs(raw);
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export function getCachedSettingsPreferences(): SettingsPreferences {
  return cache ?? { ...DEFAULTS };
}

export async function updateSettingsPreferences(
  patch: Partial<SettingsPreferences>,
): Promise<SettingsPreferences> {
  const current = await loadSettingsPreferences();
  const next: SettingsPreferences = {
    ...current,
    ...patch,
    locale: patch.locale === 'en' || patch.locale === 'fr' ? patch.locale : current.locale,
  };
  cache = next;
  try {
    await setSecret(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Dégradation silencieuse — l’état UI reste en mémoire.
  }
  notify(next);
  return next;
}

export function subscribeSettingsPreferences(
  listener: (prefs: SettingsPreferences) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
