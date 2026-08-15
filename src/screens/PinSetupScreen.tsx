/**
 * First-run PIN setup — SecureNumpad only (no system keyboard / paste).
 * Required before the vault can open.
 *
 * Layout (critical on small phones): header → dots → error → compact Continuer/Confirmer
 * → numpad stacked tightly (no flex gap pushing pad to bottom). Confirm NEVER below keypad.
 *
 * enter → Continuer → confirm → Confirmer → parent shows word-guard setup.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Lock } from '../components/icons/lucide';
import { OxText } from '../components/ui';
import { colors, radius, space } from '../constants/theme';
import { SecureNumpad } from '../keyboard/SecureNumpad';
import { isDefenseFeatureEnabled } from '../security/defenseToggle';
import {
  getCachedDefensePreferences,
  loadDefensePreferences,
  subscribeDefensePreferences,
} from '../security/defensePreferences';
import {
  confirmUnlockSuccess,
  resetLocalVaultGate,
  setPrimaryPin,
  VAULT_PIN_MAX_LEN,
  VAULT_PIN_MIN_LEN,
  type VaultUnlockSuccess,
} from '../services/security/securityVault';
import { confirmAction } from '../utils/confirmAction';
import {
  PIN_SETUP_TIMEOUT_MESSAGE,
  PIN_CRYPTO_TIMEOUT_MS,
  withTimeout,
} from '../utils/withTimeout';

export type PinSetupUnlock = Extract<
  VaultUnlockSuccess,
  { ok: true; mode: 'primary' | 'decoy' }
>;

export type PinSetupScreenProps = {
  onConfigured: (result: PinSetupUnlock) => void;
  /** After local vault gate wipe — parent refreshes first-run state. */
  onVaultGateReset?: () => void;
};

type Step = 'enter' | 'confirm';

/** Paint the busy overlay once — never use InteractionManager (deadlocks with ActivityIndicator). */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 48);
  });
}

export function PinSetupScreen({
  onConfigured,
  onVaultGateReset,
}: PinSetupScreenProps) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('enter');
  const [first, setFirst] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scrambled, setScrambled] = useState(
    () => Boolean(getCachedDefensePreferences()['scrambled-keypad']),
  );
  const [layoutEpoch, setLayoutEpoch] = useState(0);

  useEffect(() => {
    void loadDefensePreferences()
      .then((prefs) => {
        setScrambled(Boolean(prefs['scrambled-keypad']));
      })
      .catch(() => {
        setScrambled(false);
      });
    return subscribeDefensePreferences((prefs) => {
      setScrambled(Boolean(prefs['scrambled-keypad']));
    });
  }, []);

  useEffect(() => {
    if (scrambled) {
      setLayoutEpoch((n) => n + 1);
    }
  }, [scrambled]);

  const reshuffleIfNeeded = useCallback(() => {
    try {
      if (isDefenseFeatureEnabled('scrambled-keypad')) {
        setLayoutEpoch((n) => n + 1);
      }
    } catch {
      // Defense prefs unavailable — keep current layout.
    }
  }, []);

  const finish = useCallback(
    async (value: string) => {
      setBusy(true);
      setError(null);
      try {
        await yieldToUi();
        const { wrapKeyHex } = await withTimeout(
          setPrimaryPin(value),
          PIN_CRYPTO_TIMEOUT_MS,
          PIN_SETUP_TIMEOUT_MESSAGE,
        );
        // Non-blocking — must not delay WordGuard screen.
        void confirmUnlockSuccess().catch(() => undefined);
        // Parent swaps to WordGuardSetupScreen immediately (no vault open yet).
        onConfigured({ ok: true, mode: 'primary', wrapKeyHex });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setStep('enter');
        setFirst('');
        setPin('');
        reshuffleIfNeeded();
        setBusy(false);
      }
      // On success leave busy=true until unmount — avoids PIN pad flash.
    },
    [onConfigured, reshuffleIfNeeded],
  );

  const goConfirmStep = useCallback(() => {
    setFirst(pin);
    setPin('');
    setStep('confirm');
    setError(null);
    reshuffleIfNeeded();
  }, [pin, reshuffleIfNeeded]);

  const onConfirm = () => {
    if (busy || pin.length < VAULT_PIN_MIN_LEN) {
      return;
    }
    try {
      if (step === 'enter') {
        goConfirmStep();
        return;
      }
      if (pin !== first) {
        setError('Les codes ne correspondent pas.');
        setStep('enter');
        setFirst('');
        setPin('');
        reshuffleIfNeeded();
        return;
      }
      void finish(pin);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const onDigit = (digit: string) => {
    if (busy) return;
    setError(null);
    setPin((prev) => {
      if (prev.length >= VAULT_PIN_MAX_LEN) return prev;
      return prev + digit;
    });
  };

  const onDelete = () => {
    if (busy) return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const onClear = () => {
    if (busy) return;
    setError(null);
    setPin('');
  };

  const runVaultGateReset = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await resetLocalVaultGate();
      setStep('enter');
      setFirst('');
      setPin('');
      onVaultGateReset?.();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Réinitialisation impossible. Réessayez.',
      );
    } finally {
      setBusy(false);
    }
  }, [busy, onVaultGateReset]);

  const onRequestVaultReset = useCallback(() => {
    if (busy) return;
    confirmAction(
      'Réinitialiser le coffre',
      'Efface les emplacements PIN et la garde-mots sur cet appareil pour recommencer la configuration. Utile après un test ou des données incomplètes.',
      { confirmLabel: 'Réinitialiser', destructive: true },
      () => {
        void runVaultGateReset();
      },
    );
  }, [busy, runVaultGateReset]);

  const subtitle =
    step === 'enter'
      ? 'Choisissez un code PIN (4–12 chiffres)'
      : 'Confirmez votre code PIN';

  const confirmEnabled = pin.length >= VAULT_PIN_MIN_LEN && !busy;
  const confirmLabel = step === 'enter' ? 'Continuer' : 'Confirmer';

  const scrambleEnabled = (() => {
    if (!scrambled) return false;
    try {
      return isDefenseFeatureEnabled('scrambled-keypad');
    } catch {
      return false;
    }
  })();

  return (
    <View
      style={[
        styles.root,
        {
          paddingTop: Math.max(insets.top, space.md) + space.md,
          paddingBottom: Math.max(insets.bottom, space.md),
        },
      ]}
    >
      <View style={styles.top}>
        <View style={styles.hero}>
          <Lock size={24} color={colors.primary} strokeWidth={2} />
          <OxText variant="mono" style={styles.brand}>
            MEDUSA OX
          </OxText>
          <OxText variant="caption" muted>
            {subtitle}
          </OxText>
        </View>

        <View style={styles.dots}>
          {Array.from({ length: Math.max(4, pin.length || 4) }, (_, i) => (
            <View
              key={`d-${i}`}
              style={[styles.dot, i < pin.length ? styles.dotOn : undefined]}
            />
          ))}
        </View>

        {error ? (
          <OxText variant="caption" danger style={styles.error}>
            {error}
          </OxText>
        ) : (
          <View style={styles.errorSpacer} />
        )}

        {/* Compact confirm tucked above keypad — never below (was off-screen on S25). */}
        <Pressable
          onPress={onConfirm}
          disabled={!confirmEnabled}
          style={({ pressed }) => [
            styles.confirm,
            !confirmEnabled && styles.confirmDisabled,
            confirmEnabled && styles.confirmReady,
            pressed && confirmEnabled && styles.keyPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={confirmLabel}
          accessibilityState={{ disabled: !confirmEnabled }}
        >
          <OxText
            variant="caption"
            style={[
              styles.confirmLabel,
              confirmEnabled && styles.confirmLabelReady,
            ]}
          >
            {confirmLabel}
          </OxText>
        </Pressable>
      </View>

      <View style={styles.padWrap}>
        <SecureNumpad
          onKey={onDigit}
          onBackspace={onDelete}
          onClear={onClear}
          scrambled={scrambleEnabled}
          layoutEpoch={layoutEpoch}
          disabled={busy}
        />
        {busy ? (
          <View style={styles.busyOverlay} pointerEvents="auto">
            <ActivityIndicator color={colors.primary} />
            <OxText variant="caption" muted style={styles.busyLabel}>
              Enregistrement…
            </OxText>
          </View>
        ) : null}
      </View>

      {onVaultGateReset ? (
        <Pressable
          onPress={onRequestVaultReset}
          disabled={busy}
          style={styles.resetLink}
          accessibilityRole="button"
          accessibilityLabel="Réinitialiser le coffre"
        >
          <OxText variant="caption" muted style={styles.resetLinkText}>
            Réinitialiser le coffre
          </OxText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    paddingHorizontal: space.lg,
  },
  top: {
    flexShrink: 0,
    gap: space.sm,
    paddingBottom: space.sm,
  },
  hero: {
    alignItems: 'center',
    gap: space.xs,
  },
  brand: {
    letterSpacing: 4,
    fontSize: 13,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 16,
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: 'transparent',
  },
  dotOn: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  error: {
    textAlign: 'center',
  },
  errorSpacer: {
    height: 18,
  },
  confirm: {
    alignSelf: 'center',
    alignItems: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.xs + 2,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryMuted,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  confirmReady: {
    backgroundColor: colors.primary,
  },
  confirmDisabled: {
    opacity: 0.4,
  },
  confirmLabel: {
    color: colors.primary,
    letterSpacing: 0.4,
  },
  confirmLabelReady: {
    color: colors.bgPrimary,
  },
  padWrap: {
    maxWidth: 320,
    width: '100%',
    alignSelf: 'center',
    position: 'relative',
    marginTop: space.xs,
  },
  resetLink: {
    marginTop: 'auto',
    paddingTop: space.lg,
    paddingBottom: space.xs,
    alignItems: 'center',
  },
  resetLinkText: {
    textDecorationLine: 'underline',
    opacity: 0.72,
  },
  busyOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.bgPrimary,
    opacity: 0.92,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    borderRadius: radius.card,
  },
  busyLabel: {
    textAlign: 'center',
  },
  keyPressed: {
    opacity: 0.82,
  },
});
