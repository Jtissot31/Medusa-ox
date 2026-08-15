/**
 * Préférences Verrouillage & Défense — bascules persistées (SecureStore / web).
 * IDs dupliqués volontairement pour éviter un cycle avec defenseCatalog.
 */
import { getSecret, setSecret } from '../storage/secureStore';

const PREFS_KEY = 'ox.defense.prefs.v1';

const FEATURE_IDS = [
  'duress-pin',
  'scrambled-keypad',
  'kill-switch',
  'auto-lock',
  'screen-capture',
  'decoy-mode',
  'dead-man-switch',
  'stealth-push',
  'app-cloaking',
  'wipe-on-fail',
  'anti-keylog',
  'network-kill',
] as const;

export type DefensePreferenceId = (typeof FEATURE_IDS)[number];

export type DefensePreferences = Record<DefensePreferenceId, boolean>;

/** Fonctions non câblées — toujours forcées à off. */
const UNAVAILABLE_IDS: ReadonlySet<DefensePreferenceId> = new Set([
  'dead-man-switch',
  'stealth-push',
  'app-cloaking',
]);

/** Défauts : câblées actives ; kill réseau off ; indisponibles off. */
const DEFAULTS: DefensePreferences = {
  'duress-pin': true,
  'scrambled-keypad': false,
  'kill-switch': true,
  'auto-lock': true,
  'screen-capture': true,
  'decoy-mode': true,
  'dead-man-switch': false,
  'stealth-push': false,
  'app-cloaking': false,
  'wipe-on-fail': true,
  'anti-keylog': true,
  'network-kill': false,
};

let cache: DefensePreferences | null = null;
const listeners = new Set<(prefs: DefensePreferences) => void>();

function notify(prefs: DefensePreferences): void {
  for (const listener of listeners) {
    listener(prefs);
  }
}

function clampUnavailable(prefs: DefensePreferences): DefensePreferences {
  const next = { ...prefs };
  for (const id of UNAVAILABLE_IDS) {
    next[id] = false;
  }
  return next;
}

function parsePrefs(raw: string | null): DefensePreferences {
  if (!raw) {
    return clampUnavailable({ ...DEFAULTS });
  }
  try {
    const parsed = JSON.parse(raw) as Partial<
      Record<DefensePreferenceId, unknown>
    >;
    const next = { ...DEFAULTS };
    for (const id of FEATURE_IDS) {
      if (typeof parsed[id] === 'boolean') {
        next[id] = parsed[id] as boolean;
      }
    }
    return clampUnavailable(next);
  } catch {
    return clampUnavailable({ ...DEFAULTS });
  }
}

export async function loadDefensePreferences(): Promise<DefensePreferences> {
  if (cache) {
    return cache;
  }
  try {
    const raw = await getSecret(PREFS_KEY);
    cache = parsePrefs(raw);
  } catch {
    cache = clampUnavailable({ ...DEFAULTS });
  }
  return cache;
}

export function getCachedDefensePreferences(): DefensePreferences {
  return cache ?? clampUnavailable({ ...DEFAULTS });
}

export async function updateDefensePreferences(
  patch: Partial<DefensePreferences>,
): Promise<DefensePreferences> {
  const current = await loadDefensePreferences();
  const merged: DefensePreferences = { ...current };
  for (const id of FEATURE_IDS) {
    if (typeof patch[id] === 'boolean') {
      merged[id] = patch[id] as boolean;
    }
  }
  const next = clampUnavailable(merged);
  cache = next;
  try {
    await setSecret(PREFS_KEY, JSON.stringify(next));
  } catch {
    // UI reste en mémoire si SecureStore échoue.
  }
  notify(next);
  return next;
}

export async function setDefenseFeatureEnabled(
  id: DefensePreferenceId,
  enabled: boolean,
): Promise<DefensePreferences> {
  return updateDefensePreferences({ [id]: enabled });
}

export function subscribeDefensePreferences(
  listener: (prefs: DefensePreferences) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isUnavailableDefenseFeature(id: DefensePreferenceId): boolean {
  return UNAVAILABLE_IDS.has(id);
}
