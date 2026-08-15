/**
 * Détail d’une fonction Verrouillage & Défense (Profil).
 * Bascule enable/disable + contrôles câblés uniquement quand le backend existe.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  Ban,
  ChevronLeft,
  Shield,
} from '../components/icons/lucide';
import {
  OxButton,
  OxCard,
  OxModal,
  OxScreen,
  OxText,
} from '../components/ui';
import { colors, radius, space, typography } from '../constants/theme';
import {
  defenseDetailStatusFr,
  getDefenseFeature,
  type DefenseFeatureId,
} from '../security/defenseCatalog';
import {
  loadDefensePreferences,
  setDefenseFeatureEnabled,
  subscribeDefensePreferences,
  type DefensePreferences,
  getCachedDefensePreferences,
} from '../security/defensePreferences';
import { DefenseSwitch } from '../security/DefenseSwitch';
import { getDefenseToggleCapability } from '../security/defenseToggle';
import { severNetworkNow } from '../security/networkKillSwitch';
import { executeEmergencyWipe } from '../services/security/EmergencyWipe';
import {
  getPinConfigStatus,
  updateSecurityVaultOptions,
  type PinConfigStatus,
} from '../services/security/securityVault';
import { lockVaultSession } from '../storage/biometricLock';

export type DefenseDetailScreenProps = {
  featureId: DefenseFeatureId;
  onBack: () => void;
  /** Open SecuritySettingsScreen (PIN leurre / contrainte). */
  onOpenSecuritySettings: () => void;
  /** After a successful wipe that did not exit the process. */
  onWiped?: () => void;
  /** Explicit lock (auto-lock « maintenant »). */
  onLock?: () => void;
};

export function DefenseDetailScreen({
  featureId,
  onBack,
  onOpenSecuritySettings,
  onWiped,
  onLock,
}: DefenseDetailScreenProps) {
  const detail = getDefenseFeature(featureId);
  const [pin, setPin] = useState<PinConfigStatus | null>(null);
  const [prefs, setPrefs] = useState<DefensePreferences>(() =>
    getCachedDefensePreferences(),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [wipeConfirm, setWipeConfirm] = useState(false);
  const [netBusy, setNetBusy] = useState(false);

  const reload = useCallback(async () => {
    setPin(await getPinConfigStatus());
  }, []);

  useEffect(() => {
    void reload();
    void loadDefensePreferences().then(setPrefs);
    return subscribeDefensePreferences(setPrefs);
  }, [reload]);

  const toggle = getDefenseToggleCapability(featureId, prefs);
  const statusLine = defenseDetailStatusFr(featureId, pin, prefs);
  const web = Platform.OS === 'web';
  const featureOn = toggle.effectiveEnabled;

  const onFeatureToggle = (value: boolean) => {
    if (!toggle.canToggle) {
      return;
    }
    void (async () => {
      await setDefenseFeatureEnabled(featureId, value);
      if (featureId === 'kill-switch' && !value) {
        await updateSecurityVaultOptions({ shakeToWipe: false });
        await reload();
      }
    })();
  };

  const onShakeToggle = (value: boolean) => {
    if (!featureOn) {
      return;
    }
    void updateSecurityVaultOptions({ shakeToWipe: value }).then(() =>
      reload(),
    );
  };

  const onConfirmWipe = async () => {
    setWipeConfirm(false);
    setBusy(true);
    setMessage(null);
    try {
      const result = await executeEmergencyWipe({ exitAfterPurge: true });
      if (!result.exited) {
        setMessage('Effacement local terminé. Redémarrez l’app.');
        onWiped?.();
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onNetworkKillNow = async () => {
    setNetBusy(true);
    setMessage(null);
    try {
      await severNetworkNow();
      setMessage('Relais, oignon et Tor (assist) coupés pour cette session.');
    } finally {
      setNetBusy(false);
    }
  };

  const onLockNow = () => {
    lockVaultSession();
    onLock?.();
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.backChip, pressed && styles.pressed]}
          accessibilityLabel="Retour"
        >
          <ChevronLeft size={20} strokeWidth={2} color={colors.primary} />
          <OxText variant="label" cyber>
            Retour
          </OxText>
        </Pressable>
        <Text style={[styles.brand, styles.brandCentered]} numberOfLines={1}>
          Défense
        </Text>
        <View style={styles.backSpacer} />
      </View>

      <OxScreen contentStyle={styles.scrollContent}>
        <OxCard style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <Shield size={22} strokeWidth={2} color={colors.primary} />
          </View>
          <OxText variant="title">{detail.title}</OxText>
          <OxText variant="caption" cyber>
            {statusLine}
          </OxText>
          <OxText variant="caption" muted>
            {detail.summary}
          </OxText>
        </OxCard>

        <OxCard style={styles.sectionCard}>
          <View style={styles.toggleRow}>
            <View style={styles.toggleText}>
              <OxText variant="label">Activer cette fonction</OxText>
              <OxText variant="caption" muted>
                {toggle.canToggle
                  ? featureOn
                    ? 'Fonction active'
                    : 'Fonction désactivée'
                  : toggle.disabledReasonFr ?? 'Non disponible'}
              </OxText>
            </View>
            <DefenseSwitch
              value={toggle.effectiveEnabled}
              disabled={!toggle.canToggle}
              onValueChange={
                toggle.canToggle ? onFeatureToggle : undefined
              }
              accessibilityLabel={
                toggle.canToggle
                  ? `Activer ${detail.title}`
                  : `${detail.title} — ${toggle.disabledReasonFr ?? 'indisponible'}`
              }
            />
          </View>
        </OxCard>

        <OxCard style={styles.sectionCard}>
          <OxText variant="label">Dans cette app</OxText>
          <OxText variant="body" muted style={styles.bodyText}>
            {detail.whatItDoes}
          </OxText>
        </OxCard>

        <OxCard style={styles.sectionCard}>
          <OxText variant="label">Limites</OxText>
          {detail.limitations.map((line, i) => (
            <View
              key={line}
              style={[styles.limitRow, i > 0 && styles.limitDivider]}
            >
              <Ban size={16} strokeWidth={2} color={colors.warning} />
              <OxText variant="caption" muted style={styles.limitText}>
                {line}
              </OxText>
            </View>
          ))}
        </OxCard>

        {featureId === 'duress-pin' || featureId === 'decoy-mode' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Réglage</OxText>
            <OxText variant="caption" muted>
              {featureId === 'duress-pin'
                ? 'Définir ou modifier le code contrainte dans Sécurité avancée.'
                : 'Définir ou modifier le code leurre dans Sécurité avancée.'}
            </OxText>
            <OxButton
              label="Ouvrir Sécurité avancée"
              variant="cyber"
              onPress={onOpenSecuritySettings}
              disabled={web || !featureOn}
              style={styles.gapTop}
            />
            {web ? (
              <OxText variant="caption" muted>
                Indisponible sur le web.
              </OxText>
            ) : !featureOn ? (
              <OxText variant="caption" muted>
                Activez la fonction pour utiliser ce PIN.
              </OxText>
            ) : null}
          </OxCard>
        ) : null}

        {featureId === 'kill-switch' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Contrôles</OxText>
            <View style={styles.toggleRow}>
              <View style={styles.toggleText}>
                <OxText variant="label">Secousse pour effacer</OxText>
                <OxText variant="caption" muted>
                  Sur l’écran de verrouillage uniquement.
                </OxText>
              </View>
              <DefenseSwitch
                value={
                  Boolean(pin?.options.shakeToWipe) && !web && featureOn
                }
                disabled={web || busy || !featureOn}
                onValueChange={onShakeToggle}
                accessibilityLabel="Secousse pour effacer"
              />
            </View>
            <OxButton
              label="Lancer l’effacement d’urgence"
              variant="danger"
              onPress={() => setWipeConfirm(true)}
              loading={busy}
              disabled={busy || !featureOn}
              style={styles.gapTop}
            />
            {!featureOn ? (
              <OxText variant="caption" muted>
                Activez le kill switch pour autoriser l’effacement.
              </OxText>
            ) : null}
          </OxCard>
        ) : null}

        {featureId === 'auto-lock' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Actions</OxText>
            <OxText variant="caption" muted>
              Le délai d’arrière-plan est fixe (10 min) lorsque la fonction est
              active. Vous pouvez verrouiller immédiatement.
            </OxText>
            <OxButton
              label="Verrouiller maintenant"
              variant="cyber"
              onPress={onLockNow}
              style={styles.gapTop}
            />
          </OxCard>
        ) : null}

        {featureId === 'screen-capture' && featureOn && !web ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">État</OxText>
            <OxText variant="caption" muted>
              FLAG_SECURE / masque App Switcher appliqués tant que la bascule
              est active.
            </OxText>
          </OxCard>
        ) : null}

        {featureId === 'anti-keylog' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Comportement</OxText>
            <OxText variant="caption" muted>
              {featureOn
                ? 'Claviers sécurisés in-app forcés (chat). Désactivez pour autoriser le clavier système.'
                : 'Clavier système autorisé sur les champs de saisie sensibles.'}
            </OxText>
          </OxCard>
        ) : null}

        {featureId === 'scrambled-keypad' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Comportement</OxText>
            <OxText variant="caption" muted>
              {featureOn
                ? 'Sur l’écran de verrouillage, les chiffres 0–9 sont mélangés à chaque affichage et après un code incorrect.'
                : 'Disposition téléphone classique (1–9, 0).'}
            </OxText>
          </OxCard>
        ) : null}

        {featureId === 'network-kill' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Action manuelle</OxText>
            <OxText variant="caption" muted>
              {featureOn
                ? 'Coupure aussi automatique à l’arrière-plan. Bouton : coupe maintenant.'
                : 'Fonction off — pas de coupure auto. Vous pouvez tout de même couper manuellement.'}
            </OxText>
            <OxButton
              label="Couper le réseau maintenant"
              variant="danger"
              onPress={() => void onNetworkKillNow()}
              loading={netBusy}
              disabled={netBusy}
              style={styles.gapTop}
            />
          </OxCard>
        ) : null}

        {featureId === 'wipe-on-fail' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Comportement</OxText>
            <OxText variant="caption" muted>
              Après 5 authentifications invalides consécutives (PIN ou mots) :
              purge d’urgence (EmergencyWipe). Avant cela : backoff exponentiel
              1 s → 2 s → 4 s → 8 s. Hardcodé dans rejectFailedPin — non
              désactivable (pas de bascule réelle).
            </OxText>
            <OxText variant="caption" muted style={styles.gapTop}>
              Limite honnête : freine le bruteforce dans l’app. Un attaquant avec
              accès physique + root / labo peut encore attaquer le stockage hors
              app.
            </OxText>
          </OxCard>
        ) : null}

        {detail.wiring === 'unavailable' ? (
          <OxCard style={styles.sectionCard}>
            <OxText variant="label">Statut</OxText>
            <OxText variant="caption" muted>
              Non disponible dans cette version. Le switch reste désactivé —
              aucune bascule « Actif » fictive.
            </OxText>
          </OxCard>
        ) : null}

        {message ? (
          <OxText variant="caption" muted>
            {message}
          </OxText>
        ) : null}
      </OxScreen>

      <OxModal
        visible={wipeConfirm}
        title="Effacement d’urgence"
        message="Purge irréversible des coffres, clés et sessions. Continuer ?"
        onClose={() => setWipeConfirm(false)}
        secondaryLabel="Annuler"
        primaryLabel="Effacer"
        onPrimary={() => {
          void onConfirmWipe();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.sm,
  },
  backChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 72,
  },
  backSpacer: {
    minWidth: 72,
  },
  brand: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  brandCentered: {
    flex: 1,
    textAlign: 'center',
  },
  scrollContent: {
    paddingTop: space.xs,
    gap: space.md,
  },
  heroCard: {
    gap: space.sm,
    alignItems: 'flex-start',
  },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryMuted,
    borderWidth: 1,
    borderColor: colors.primary + '44',
  },
  sectionCard: {
    gap: space.sm,
  },
  bodyText: {
    lineHeight: 22,
  },
  limitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  limitDivider: {
    marginTop: space.xs,
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
  limitText: {
    flex: 1,
    lineHeight: 18,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  toggleText: {
    flex: 1,
    gap: space.xs,
  },
  gapTop: {
    marginTop: space.sm,
  },
  pressed: {
    opacity: 0.85,
  },
});
