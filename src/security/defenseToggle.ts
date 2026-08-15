/**
 * Capacité des bascules Verrouillage & Défense (honnête web / non câblé).
 * Pas d’import de defenseCatalog (évite cycle prefs ↔ catalog).
 */
import { Platform } from 'react-native';

import {
  getCachedDefensePreferences,
  isUnavailableDefenseFeature,
  type DefensePreferenceId,
  type DefensePreferences,
} from './defensePreferences';

export type DefenseToggleCapability = {
  /** L’utilisateur peut basculer le switch. */
  canToggle: boolean;
  /** Valeur affichée (false forcé si indisponible / plateforme). */
  effectiveEnabled: boolean;
  /** Raison FR quand le switch est verrouillé off. */
  disabledReasonFr: string | null;
};

/**
 * Capacité réelle du switch pour une fonction.
 */
export function getDefenseToggleCapability(
  id: DefensePreferenceId,
  prefs: DefensePreferences = getCachedDefensePreferences(),
): DefenseToggleCapability {
  const wanted = Boolean(prefs[id]);

  if (isUnavailableDefenseFeature(id)) {
    return {
      canToggle: false,
      effectiveEnabled: false,
      disabledReasonFr: 'Non disponible',
    };
  }

  const web = Platform.OS === 'web';

  switch (id) {
    case 'duress-pin':
    case 'decoy-mode':
      if (web) {
        return {
          canToggle: false,
          effectiveEnabled: false,
          disabledReasonFr: 'Indisponible — web',
        };
      }
      return {
        canToggle: true,
        effectiveEnabled: wanted,
        disabledReasonFr: null,
      };
    case 'screen-capture':
      if (web) {
        return {
          canToggle: false,
          effectiveEnabled: false,
          disabledReasonFr: 'Limité — web (pas de FLAG_SECURE)',
        };
      }
      return {
        canToggle: true,
        effectiveEnabled: wanted,
        disabledReasonFr: null,
      };
    case 'auto-lock':
      if (web) {
        return {
          canToggle: false,
          effectiveEnabled: false,
          disabledReasonFr: 'Limité — web',
        };
      }
      return {
        canToggle: true,
        effectiveEnabled: wanted,
        disabledReasonFr: null,
      };
    case 'scrambled-keypad':
      // Pavé in-app (LockScreen / SecureNumpad) sur toutes les plateformes.
      return {
        canToggle: true,
        effectiveEnabled: wanted,
        disabledReasonFr: null,
      };
    case 'wipe-on-fail':
      // Lock-auth wipe@5 is hardcoded in securityVault.rejectFailedPin —
      // a user toggle must not imply the kill-switch can be turned off.
      return {
        canToggle: false,
        effectiveEnabled: true,
        disabledReasonFr: 'Toujours actif — wipe@5 hardcodé (non désactivable)',
      };
    case 'kill-switch':
    case 'anti-keylog':
    case 'network-kill':
      return {
        canToggle: true,
        effectiveEnabled: wanted,
        disabledReasonFr: null,
      };
    default:
      return {
        canToggle: true,
        effectiveEnabled: wanted,
        disabledReasonFr: null,
      };
  }
}

/** Sync getter — comportements runtime (LockScreen, hooks). */
export function isDefenseFeatureEnabled(id: DefensePreferenceId): boolean {
  return getDefenseToggleCapability(id).effectiveEnabled;
}
