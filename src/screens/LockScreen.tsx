/**
 * Lock screen — PIN (SecureNumpad) then 3-of-12 word guard.
 * Never reveals whether primary / decoy / duress matched.
 * No system keyboard / paste — SecureNumpad only.
 *
 * Unlock UX (forced): scrambled keypad every show / fail; word grid reshuffled
 * every show / fail. Generic error only: « Authentification invalide ».
 */
import { Accelerometer } from 'expo-sensors';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Lock } from '../components/icons/lucide';
import { WordGuardChallenge } from '../components/security/WordGuardChallenge';
import { OxText } from '../components/ui';
import { colors, radius, space } from '../constants/theme';
import { SecureNumpad } from '../keyboard/SecureNumpad';
import { isDefenseFeatureEnabled } from '../security/defenseToggle';
import {
  loadDefensePreferences,
  subscribeDefensePreferences,
} from '../security/defensePreferences';
import { getPinLockStatus } from '../services/security/pinAttemptGuard';
import { AUTH_INVALID_FR } from '../services/security/pinAttemptPolicy';
import {
  confirmUnlockSuccess,
  executeDuressPurge,
  failUnlockAttempt,
  getSecurityVaultOptions,
  resetLocalVaultGate,
  unlockWithPin,
  VAULT_PIN_MAX_LEN,
  type VaultUnlockSuccess,
} from '../services/security/securityVault';
import {
  loadWordGuardBank,
  shuffleWordGuardItems,
  verifyWordGuard,
  WORD_GUARD_PICK_COUNT,
  type WordGuardBankItem,
} from '../services/security/wordGuard';
import { confirmAction } from '../utils/confirmAction';
import {
  PIN_CRYPTO_TIMEOUT_MESSAGE,
  PIN_CRYPTO_TIMEOUT_MS,
  withTimeout,
} from '../utils/withTimeout';

export type LockScreenUnlock =
  | Extract<VaultUnlockSuccess, { ok: true; mode: 'primary' | 'decoy' }>
  | { ok: true; mode: 'purged' };

export type LockScreenProps = {
  onUnlocked: (result: LockScreenUnlock) => void;
  /** After local vault gate wipe — parent must show PinSetup. */
  onVaultGateReset?: () => void;
  /** Shown under brand — generic, no mode hints. */
  subtitle?: string;
};

type Step = 'pin' | 'words';

const SHAKE_THRESHOLD = 2.4;
const SHAKE_COOLDOWN_MS = 2500;

export function LockScreen({
  onUnlocked,
  onVaultGateReset,
  subtitle = 'Entrez votre code PIN',
}: LockScreenProps) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('pin');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [shakeEnabled, setShakeEnabled] = useState(false);
  /** LockScreen always scrambles — preference only affects setup screens. */
  const [layoutEpoch, setLayoutEpoch] = useState(0);
  const [wordItems, setWordItems] = useState<WordGuardBankItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const pendingUnlock = useRef<Extract<
    VaultUnlockSuccess,
    { ok: true; mode: 'primary' | 'decoy' }
  > | null>(null);
  const submitting = useRef(false);
  const lastShakeAt = useRef(0);

  const refreshLockStatus = useCallback(async () => {
    const status = await getPinLockStatus();
    setLockedUntil(status.lockedUntil);
    setLockMessage(status.message);
    if (status.locked) {
      setError(AUTH_INVALID_FR);
    }
  }, []);

  useEffect(() => {
    // Fresh scramble on every mount / display of LockScreen.
    setLayoutEpoch((n) => n + 1);
    void (async () => {
      await loadDefensePreferences();
      const opts = await getSecurityVaultOptions();
      setShakeEnabled(
        isDefenseFeatureEnabled('kill-switch') &&
          opts.shakeToWipe &&
          Platform.OS !== 'web',
      );
      await refreshLockStatus();
    })();
    return subscribeDefensePreferences(() => {
      // Preferences may flip shake / kill-switch; keypad stays scrambled.
    });
  }, [refreshLockStatus]);

  /** Countdown while locked out. */
  useEffect(() => {
    if (lockedUntil <= Date.now()) {
      return;
    }
    const id = setInterval(() => {
      const t = Date.now();
      setNowTick(t);
      if (t >= lockedUntil) {
        setLockedUntil(0);
        setLockMessage(null);
        setError(null);
        void refreshLockStatus();
      }
    }, 250);
    return () => clearInterval(id);
  }, [lockedUntil, refreshLockStatus]);

  const padLocked = lockedUntil > nowTick;

  const runPurge = useCallback(async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await executeDuressPurge();
      if (!result.exited) {
        onUnlocked({ ok: true, mode: 'purged' });
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [onUnlocked]);

  useEffect(() => {
    if (!shakeEnabled || busy || padLocked) {
      return;
    }
    let sub: { remove: () => void } | null = null;
    let cancelled = false;

    void (async () => {
      try {
        const available = await Accelerometer.isAvailableAsync();
        if (!available || cancelled) return;
        Accelerometer.setUpdateInterval(100);
        sub = Accelerometer.addListener(({ x, y, z }) => {
          const magnitude = Math.sqrt(x * x + y * y + z * z);
          if (magnitude < SHAKE_THRESHOLD) return;
          const now = Date.now();
          if (now - lastShakeAt.current < SHAKE_COOLDOWN_MS) return;
          lastShakeAt.current = now;
          void runPurge();
        });
      } catch {
        // Sensors unavailable — ignore.
      }
    })();

    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [shakeEnabled, busy, padLocked, runPurge]);

  const reshufflePad = useCallback(() => {
    setLayoutEpoch((n) => n + 1);
  }, []);

  const resetToPin = useCallback(() => {
    pendingUnlock.current = null;
    setStep('pin');
    setPin('');
    setSelectedIds([]);
    setWordItems([]);
    reshufflePad();
  }, [reshufflePad]);

  const runVaultGateReset = useCallback(async () => {
    if (busy || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await resetLocalVaultGate();
      onVaultGateReset?.();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Réinitialisation impossible. Réessayez.',
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [busy, onVaultGateReset]);

  const onRequestVaultReset = useCallback(() => {
    if (busy) return;
    confirmAction(
      'Réinitialiser le coffre',
      'Efface le code PIN, les emplacements et la garde-mots sur cet appareil. Vous reviendrez à la configuration initiale. L’identité réseau n’est pas effacée.',
      { confirmLabel: 'Réinitialiser', destructive: true },
      () => {
        void runVaultGateReset();
      },
    );
  }, [busy, runVaultGateReset]);

  const applyUnlockFailure = useCallback(
    async (failed: Awaited<ReturnType<typeof failUnlockAttempt>>) => {
      if (failed.ok && failed.mode === 'wiped') {
        onUnlocked({ ok: true, mode: 'purged' });
        return;
      }
      if (!failed.ok) {
        setError(AUTH_INVALID_FR);
        if (failed.lockedUntil) {
          setLockedUntil(failed.lockedUntil);
          setLockMessage(AUTH_INVALID_FR);
        }
      }
      resetToPin();
    },
    [onUnlocked, resetToPin],
  );

  const beginWordStep = useCallback(
    async (
      unlocked: Extract<
        VaultUnlockSuccess,
        { ok: true; mode: 'primary' | 'decoy' }
      >,
    ) => {
      const bank = await withTimeout(
        loadWordGuardBank(),
        PIN_CRYPTO_TIMEOUT_MS,
        PIN_CRYPTO_TIMEOUT_MESSAGE,
      );
      if (!bank) {
        // Misconfigured vault — treat as failed unlock (no oracle).
        const failed = await failUnlockAttempt();
        await applyUnlockFailure(failed);
        return;
      }
      pendingUnlock.current = unlocked;
      setWordItems(shuffleWordGuardItems(bank));
      setSelectedIds([]);
      setPin('');
      setError(null);
      setStep('words');
    },
    [applyUnlockFailure],
  );

  const submitPin = useCallback(
    async (value: string) => {
      if (submitting.current || busy || padLocked) return;
      submitting.current = true;
      setBusy(true);
      setError(null);
      try {
        const result = await withTimeout(
          unlockWithPin(value, {
            clearAttemptsOnSuccess: false,
          }),
          PIN_CRYPTO_TIMEOUT_MS,
          PIN_CRYPTO_TIMEOUT_MESSAGE,
        );
        if (!result.ok) {
          setError(AUTH_INVALID_FR);
          setPin('');
          if (result.lockedUntil) {
            setLockedUntil(result.lockedUntil);
            setLockMessage(AUTH_INVALID_FR);
          }
          reshufflePad();
          return;
        }
        if (result.mode === 'wiped') {
          onUnlocked({ ok: true, mode: 'purged' });
          return;
        }
        if (result.mode === 'duress') {
          if (!isDefenseFeatureEnabled('duress-pin')) {
            setError(AUTH_INVALID_FR);
            setPin('');
            reshufflePad();
            return;
          }
          const purge = await executeDuressPurge();
          if (!purge.exited) {
            onUnlocked({ ok: true, mode: 'purged' });
          }
          return;
        }
        if (
          result.mode === 'decoy' &&
          !isDefenseFeatureEnabled('decoy-mode')
        ) {
          setError(AUTH_INVALID_FR);
          setPin('');
          reshufflePad();
          return;
        }
        await beginWordStep(result);
      } catch (e) {
        const message =
          e instanceof Error ? e.message : PIN_CRYPTO_TIMEOUT_MESSAGE;
        setError(message);
        setPin('');
        reshufflePad();
        if (
          onVaultGateReset &&
          message === PIN_CRYPTO_TIMEOUT_MESSAGE
        ) {
          confirmAction(
            'Coffre bloqué ?',
            'La vérification a dépassé le délai de sécurité. Si le code ne fonctionne jamais (données incomplètes après un test), réinitialisez le coffre pour recommencer.',
            {
              confirmLabel: 'Réinitialiser',
              cancelLabel: 'Réessayer',
              destructive: true,
            },
            () => {
              void runVaultGateReset();
            },
          );
        }
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    },
    [
      beginWordStep,
      busy,
      onUnlocked,
      onVaultGateReset,
      padLocked,
      reshufflePad,
      runVaultGateReset,
    ],
  );

  const submitWords = useCallback(async () => {
    if (
      submitting.current ||
      busy ||
      padLocked ||
      selectedIds.length !== WORD_GUARD_PICK_COUNT
    ) {
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const ok = await withTimeout(
        verifyWordGuard(selectedIds),
        PIN_CRYPTO_TIMEOUT_MS,
        PIN_CRYPTO_TIMEOUT_MESSAGE,
      );
      if (!ok) {
        const failed = await failUnlockAttempt();
        await applyUnlockFailure(failed);
        return;
      }
      const pending = pendingUnlock.current;
      pendingUnlock.current = null;
      if (!pending) {
        const failed = await failUnlockAttempt();
        await applyUnlockFailure(failed);
        return;
      }
      await confirmUnlockSuccess();
      onUnlocked(pending);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : PIN_CRYPTO_TIMEOUT_MESSAGE,
      );
      try {
        const failed = await failUnlockAttempt();
        await applyUnlockFailure(failed);
      } catch {
        resetToPin();
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [
    applyUnlockFailure,
    busy,
    onUnlocked,
    padLocked,
    resetToPin,
    selectedIds,
  ]);

  const onDigit = (digit: string) => {
    if (busy || padLocked || step !== 'pin') return;
    setError(null);
    setPin((prev) => {
      if (prev.length >= VAULT_PIN_MAX_LEN) return prev;
      return prev + digit;
    });
  };

  const onDelete = () => {
    if (busy || padLocked || step !== 'pin') return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const onClear = () => {
    if (busy || padLocked || step !== 'pin') return;
    setError(null);
    setPin('');
  };

  const onToggleWord = (id: number) => {
    if (busy || padLocked || step !== 'words') return;
    setError(null);
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= WORD_GUARD_PICK_COUNT) {
        return prev;
      }
      return [...prev, id];
    });
  };

  const onUndoLastWord = useCallback(() => {
    if (busy || padLocked || step !== 'words') return;
    setError(null);
    setSelectedIds((prev) => (prev.length === 0 ? prev : prev.slice(0, -1)));
  }, [busy, padLocked, step]);

  const onConfirm = () => {
    if (padLocked || busy) return;
    if (step === 'pin') {
      if (pin.length < 4) return;
      void submitPin(pin);
      return;
    }
    void submitWords();
  };

  const statusLine = padLocked
    ? lockMessage ?? AUTH_INVALID_FR
    : error;

  const confirmDisabled =
    busy ||
    padLocked ||
    (step === 'pin'
      ? pin.length < 4
      : selectedIds.length !== WORD_GUARD_PICK_COUNT);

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
            {step === 'pin' ? subtitle : 'Sélectionnez vos 3 mots'}
          </OxText>
        </View>

        {step === 'pin' ? (
          <View style={styles.dots}>
            {Array.from({ length: Math.max(4, pin.length || 4) }, (_, i) => (
              <View
                key={`d-${i}`}
                style={[styles.dot, i < pin.length ? styles.dotOn : null]}
              />
            ))}
          </View>
        ) : null}

        {statusLine ? (
          <OxText variant="caption" danger style={styles.error}>
            {statusLine}
          </OxText>
        ) : (
          <View style={styles.errorSpacer} />
        )}

        {/* Compact Valider above keypad / word grid — never below (off-screen on S25). */}
        <Pressable
          onPress={onConfirm}
          disabled={confirmDisabled}
          style={({ pressed }) => [
            styles.confirm,
            confirmDisabled && styles.confirmDisabled,
            !confirmDisabled && styles.confirmReady,
            pressed && !confirmDisabled && styles.keyPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Confirmer"
          accessibilityState={{ disabled: confirmDisabled }}
        >
          <OxText
            variant="caption"
            style={[
              styles.confirmLabel,
              !confirmDisabled && styles.confirmLabelReady,
            ]}
          >
            Confirmer
          </OxText>
        </Pressable>
      </View>

      <View style={styles.body}>
        {busy ? (
          <ActivityIndicator color={colors.primary} style={styles.spinner} />
        ) : step === 'pin' ? (
          <View style={styles.padWrap}>
            <SecureNumpad
              onKey={onDigit}
              onBackspace={onDelete}
              onClear={onClear}
              disabled={padLocked}
              scrambled
              layoutEpoch={layoutEpoch}
            />
          </View>
        ) : (
          <WordGuardChallenge
            items={wordItems}
            selectedIds={selectedIds}
            onToggle={onToggleWord}
            onUndoLast={onUndoLastWord}
            disabled={padLocked}
          />
        )}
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
  spinner: {
    marginVertical: space.md,
  },
  body: {
    flexShrink: 0,
    marginTop: space.xs,
  },
  padWrap: {
    maxWidth: 320,
    width: '100%',
    alignSelf: 'center',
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
  keyPressed: {
    opacity: 0.82,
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
});
