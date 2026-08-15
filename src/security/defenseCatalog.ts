/**
 * Catalog of Profile → Verrouillage & Défense rows.
 * Status strings must stay honest: only claim « Actif » when code exists.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { BACKGROUND_LOCK_MS } from '../storage/biometricLock';
import type { PinConfigStatus } from '../services/security/securityVault';

import {
  getCachedDefensePreferences,
  type DefensePreferences,
} from './defensePreferences';
import { getDefenseToggleCapability } from './defenseToggle';

export const DEFENSE_FEATURE_IDS = [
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

export type DefenseFeatureId = (typeof DEFENSE_FEATURE_IDS)[number];

export function isDefenseFeatureId(value: string): value is DefenseFeatureId {
  return (DEFENSE_FEATURE_IDS as readonly string[]).includes(value);
}

export type DefenseGroupId = 'local' | 'advanced';

export type DefenseWiring =
  | 'wired'
  | 'partial'
  | 'unavailable'
  | 'platform-limited';

export type DefenseFeatureDetail = {
  id: DefenseFeatureId;
  group: DefenseGroupId;
  /** Row / detail title (FR). */
  title: string;
  /** One-line description for the detail hero. */
  summary: string;
  /** What exists in this codebase. */
  whatItDoes: string;
  /** Honest caveats. */
  limitations: string[];
  /** Whether a settings / action surface exists on the detail screen. */
  hasControls: boolean;
  wiring: DefenseWiring;
};

export const DEFENSE_GROUPS: {
  id: DefenseGroupId;
  title: string;
  subtitle: string;
}[] = [
  {
    id: 'local',
    title: 'Sécurité locale',
    subtitle: 'Fonctions de base',
  },
  {
    id: 'advanced',
    title: 'Contre-mesures',
    subtitle: 'Options avancées & paranoïa',
  },
];

export const DEFENSE_FEATURES: Record<DefenseFeatureId, DefenseFeatureDetail> =
  {
    'duress-pin': {
      id: 'duress-pin',
      group: 'local',
      title: 'PIN de détresse',
      summary:
        'Code PIN alternatif sous contrainte → purge instantanée (DB, clés RAM, déconnexion serveur).',
      whatItDoes:
        'Slot PIN « contrainte » dans securityVault. Saisie sur l’écran de verrouillage déclenche executeDuressPurge : bases SQLCipher, SecureStore, sessions PQ, déconnexion relais. Jamais d’indice UI sur le mode (principal / leurre / contrainte).',
      limitations: [
        'Indisponible sur le web (SecureStore / SQLCipher absents).',
        'Ne protège pas contre un OS rooté ou une extraction mémoire live.',
      ],
      hasControls: true,
      wiring: 'wired',
    },
    'scrambled-keypad': {
      id: 'scrambled-keypad',
      group: 'local',
      title: 'Clavier aléatoire',
      summary:
        'Ordre des chiffres aléatoire à chaque affichage contre traces de doigts.',
      whatItDoes:
        'LockScreen : pavé toujours embrouillé (indépendant de la bascule). Ailleurs (setup PIN, champs sensibles) : bascule ON = SecureNumpad mélange 0–9 à chaque présentation / après échec. Clear et retour arrière restent fixes. Annonce accessibilité = valeur du chiffre, pas la case.',
      limitations: [
        'La configuration PIN hors LockScreen peut encore utiliser le clavier système selon l’écran.',
        'À ne pas confondre avec le clavier sécurisé anti-keylogger (déjà présent).',
      ],
      hasControls: true,
      wiring: 'wired',
    },
    'kill-switch': {
      id: 'kill-switch',
      group: 'local',
      title: 'Kill Switch / Effacement d’urgence',
      summary: 'Écrasement total (zéro-fill) + réinit app.',
      whatItDoes:
        'executeEmergencyWipe / executeDuressPurge : arrêt oignon & WebSocket, zéroïsation ratchet PQ, wipe identité, purge coffres. Secousse (shake-to-wipe) optionnelle sur l’écran de verrouillage (natif).',
      limitations: [
        'Purge « best effort » — pas de garantie forensique labo (SSD wear-leveling, etc.).',
        'Secousse désactivée sur le web.',
      ],
      hasControls: true,
      wiring: 'wired',
    },
    'auto-lock': {
      id: 'auto-lock',
      group: 'local',
      title: 'Verrouillage automatique',
      summary:
        'Délai d’inactivité court ou lock au passage en arrière-plan.',
      whatItDoes:
        `Bascule : session coffre re-lock après ${Math.round(BACKGROUND_LOCK_MS / 60_000)} min en arrière-plan (BACKGROUND_LOCK_MS) si activé — retour à l’écran PIN. Verrouillage manuel depuis Profil / Paramètres. La biométrie n’est pas le déverrouillage principal.`,
      limitations: [
        'Délai fixe (10 min) — pas encore de réglage « court » utilisateur.',
        'Pas de minuteur d’inactivité foreground dédié.',
        'Web : session onglet (sessionStorage) — plus faible que le natif.',
      ],
      hasControls: true,
      wiring: 'partial',
    },
    'screen-capture': {
      id: 'screen-capture',
      group: 'local',
      title: 'Protection contre les captures d’écran',
      summary: 'Blocage captures + masquage multitâche.',
      whatItDoes:
        'Bascule : useScreenSecurity + expo-screen-capture (Android FLAG_SECURE ; bouclier capture iOS) + masque App Switcher. Masques JS / hold-to-reveal sur le chat. Désactiver retire FLAG_SECURE.',
      limitations: [
        'Web : stub — pas de FLAG_SECURE.',
        'Expo Go : souvent disponible avec quirks.',
        'Contournable (OS rooté, caméra externe).',
      ],
      hasControls: true,
      wiring:
        Platform.OS === 'web' ? 'platform-limited' : 'wired',
    },
    'decoy-mode': {
      id: 'decoy-mode',
      group: 'advanced',
      title: 'Leurre / Mode faux-compte',
      summary:
        'Profil vide/inoffensif couplé au PIN de détresse (base SQLCipher séparée).',
      whatItDoes:
        'PIN leurre → openVaultDatabase(« decoy ») + seedDecoyContentIfNeeded. UI identique ; graph amis / identité réelle masqués. Couplé au modèle multi-slots du coffre (distinct du PIN contrainte).',
      limitations: [
        'Sans build natif + SQLCipher, le leurre est limité.',
        'Un adversaire qui compare les bases peut détecter le leurre.',
      ],
      hasControls: true,
      wiring: 'wired',
    },
    'dead-man-switch': {
      id: 'dead-man-switch',
      group: 'advanced',
      title: 'Dead Man’s Switch',
      summary:
        'Autodestruction si pas de connexion après délai (48h / 72h).',
      whatItDoes:
        'Non implémenté. Aucun minuteur d’absence / heartbeat de survie n’est branché sur EmergencyWipe.',
      limitations: [
        'Nécessiterait un job fiable en arrière-plan (souvent limité par l’OS).',
      ],
      hasControls: false,
      wiring: 'unavailable',
    },
    'stealth-push': {
      id: 'stealth-push',
      group: 'advanced',
      title: 'Masquage de notification',
      summary:
        'Notifs neutres / trompeuses sans aperçu message ou contact.',
      whatItDoes:
        'Non implémenté. Paramètres : bascule notificationsEnabled (alertes locales on/off) — pas de texte neutre ni de masquage d’aperçu.',
      limitations: [
        'Les notifications push distantes ne sont pas encore un canal produit.',
      ],
      hasControls: false,
      wiring: 'unavailable',
    },
    'app-cloaking': {
      id: 'app-cloaking',
      group: 'advanced',
      title: 'Mode camouflage',
      summary: 'Icône / nom déguisés (calculatrice, notes…).',
      whatItDoes:
        'Non implémenté. L’icône et le nom d’app restent ceux du binaire Expo / store.',
      limitations: [
        'Souvent soumis aux règles store et aux APIs launcher spécifiques.',
      ],
      hasControls: false,
      wiring: 'unavailable',
    },
    'wipe-on-fail': {
      id: 'wipe-on-fail',
      group: 'advanced',
      title: 'Autodestruction par tentative',
      summary: 'Wipe après 5 échecs (backoff 1→2→4→8 s).',
      whatItDoes:
        'Chemin verrouillage : compteur d’échecs PIN/mots persisté. Backoff exponentiel 1 s, 2 s, 4 s, 8 s… Après 5 échecs consécutifs : executeEmergencyWipe. Hardcodé dans rejectFailedPin — non désactivable (pas de bascule réelle). Erreur unique « Authentification invalide » (pas d’oracle PIN vs mots). Le pavé LockScreen est toujours embrouillé.',
      limitations: [
        'Un compteur agressif (5) peut être déclenché par erreur (enfant, oubli).',
        'Ralentit le bruteforce in-app — ne protège pas contre extraction offline sur appareil rooté / laboratoire.',
        'Web : stockage localStorage — moins résistant qu’un Keystore natif.',
      ],
      hasControls: false,
      wiring: 'wired',
    },
    'anti-keylog': {
      id: 'anti-keylog',
      group: 'advanced',
      title: 'Anti-keylogging keystrokes',
      summary: 'Brouillage saisie — claviers sécurisés in-app.',
      whatItDoes:
        'Bascule : ON = SecureKeyboard / SecureNumpad / SecureSensitiveField (saisie in-app, hors IME). OFF = clavier système autorisé sur le chat. Réduit l’exposition aux keyloggers d’IME — pas une preuve anti-malware.',
      limitations: [
        'Disposition aléatoire optionnelle via « Clavier aléatoire ».',
        'Ne protège pas contre un malware avec accès accessibilité / root.',
      ],
      hasControls: true,
      wiring: 'wired',
    },
    'network-kill': {
      id: 'network-kill',
      group: 'advanced',
      title: 'Kill Switch réseau',
      summary: 'Coupure Tor / sockets en arrière-plan.',
      whatItDoes:
        'Partiel + bascule : si activé, coupe oignon / WebSocket / Tor à l’arrière-plan (AppState). EmergencyWipe coupe aussi au wipe. Orbot VPN externe n’est pas forcé à l’arrêt.',
      limitations: [
        'Coupure best-effort — sockets peuvent se reconnecter au retour.',
        'Orbot VPN externe n’est pas forcé à l’arrêt par l’app.',
      ],
      hasControls: true,
      wiring: 'partial',
    },
  };

export type DefenseRowStatus = {
  detail: string;
  ok: boolean;
  warn: boolean;
};

function screenCaptureRowFr(enabled: boolean): DefenseRowStatus {
  if (Platform.OS === 'web') {
    return { detail: 'Limité — web', ok: false, warn: true };
  }
  if (!enabled) {
    return { detail: 'Désactivé', ok: false, warn: true };
  }
  if (Constants.appOwnership === 'expo') {
    return {
      detail: 'Actif (Expo Go — quirks possibles)',
      ok: true,
      warn: true,
    };
  }
  return { detail: 'Actif — FLAG_SECURE / masque', ok: true, warn: false };
}

function autoLockRowFr(enabled: boolean): DefenseRowStatus {
  if (Platform.OS === 'web') {
    return { detail: 'Limité — web', ok: false, warn: true };
  }
  if (!enabled) {
    return { detail: 'Désactivé', ok: false, warn: true };
  }
  const mins = Math.round(BACKGROUND_LOCK_MS / 60_000);
  return {
    detail: `Actif — ${mins} min en arrière-plan`,
    ok: true,
    warn: true,
  };
}

/**
 * Live subtitle for a Profile row. Pass pin status when available.
 */
export function defenseRowStatusFr(
  id: DefenseFeatureId,
  pin?: PinConfigStatus | null,
  prefs: DefensePreferences = getCachedDefensePreferences(),
): DefenseRowStatus {
  const meta = DEFENSE_FEATURES[id];
  const toggle = getDefenseToggleCapability(id, prefs);

  if (meta.wiring === 'unavailable') {
    return { detail: 'Non disponible', ok: false, warn: false };
  }

  // Locked OFF / unavailable (e.g. web FLAG_SECURE) — not locked-ON features.
  if (
    !toggle.canToggle &&
    !toggle.effectiveEnabled &&
    toggle.disabledReasonFr
  ) {
    return {
      detail: toggle.disabledReasonFr,
      ok: false,
      warn: meta.wiring === 'platform-limited' || meta.wiring === 'partial',
    };
  }

  if (toggle.canToggle && !toggle.effectiveEnabled) {
    return { detail: 'Désactivé', ok: false, warn: true };
  }

  switch (id) {
    case 'duress-pin':
      if (pin?.duress) {
        return { detail: 'Activé · PIN configuré', ok: true, warn: false };
      }
      return { detail: 'Activé · PIN non configuré', ok: false, warn: true };
    case 'scrambled-keypad':
      return {
        detail: 'Actif — disposition mélangée',
        ok: true,
        warn: false,
      };
    case 'kill-switch':
      if (Platform.OS === 'web') {
        return { detail: 'Activé · wipe manuel (web)', ok: true, warn: true };
      }
      if (pin?.options.shakeToWipe) {
        return { detail: 'Activé · secousse on', ok: true, warn: false };
      }
      return { detail: 'Activé — wipe manuel / PIN', ok: true, warn: false };
    case 'auto-lock':
      return autoLockRowFr(true);
    case 'screen-capture':
      return screenCaptureRowFr(true);
    case 'decoy-mode':
      if (pin?.decoy) {
        return { detail: 'Activé · PIN configuré', ok: true, warn: false };
      }
      return { detail: 'Activé · PIN non configuré', ok: false, warn: true };
    case 'wipe-on-fail':
      return {
        detail: 'Actif — wipe après 5 échecs',
        ok: true,
        warn: true,
      };
    case 'dead-man-switch':
    case 'stealth-push':
    case 'app-cloaking':
      return { detail: 'Non disponible', ok: false, warn: false };
    case 'anti-keylog':
      return { detail: 'Actif — claviers in-app', ok: true, warn: false };
    case 'network-kill':
      return {
        detail: 'Actif — coupure en arrière-plan',
        ok: true,
        warn: true,
      };
    default:
      return { detail: meta.summary, ok: false, warn: false };
  }
}

/** Collapsed section summary on Profil. */
export function defenseSectionSummaryFr(
  pin?: PinConfigStatus | null,
): string {
  const bits: string[] = [];
  if (pin?.duress) bits.push('PIN détresse');
  if (pin?.decoy) bits.push('leurre');
  bits.push('wipe');
  if (Platform.OS !== 'web') bits.push('captures');
  return bits.join(' · ') || 'Sécurité locale';
}

export function getDefenseFeature(id: DefenseFeatureId): DefenseFeatureDetail {
  return DEFENSE_FEATURES[id];
}

export function defenseFeaturesInGroup(
  group: DefenseGroupId,
): DefenseFeatureDetail[] {
  return DEFENSE_FEATURE_IDS.map((id) => DEFENSE_FEATURES[id]).filter(
    (f) => f.group === group,
  );
}

/** Detail screen status line (hero). */
export function defenseDetailStatusFr(
  id: DefenseFeatureId,
  pin?: PinConfigStatus | null,
  prefs: DefensePreferences = getCachedDefensePreferences(),
): string {
  const row = defenseRowStatusFr(id, pin, prefs);
  const wiring = DEFENSE_FEATURES[id].wiring;
  if (wiring === 'unavailable') {
    return 'Non disponible';
  }
  if (wiring === 'platform-limited') {
    return row.detail;
  }
  return row.detail;
}
