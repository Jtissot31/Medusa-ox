/**
 * First-run / migration: enroll 3 words from a fixed bank of 12.
 * choose → Continuer → confirm (reshuffled) → Confirmer → save.
 * Confirm button sits ABOVE the word grid (same S25 off-screen bug as PinSetup).
 */
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChevronLeft, Shield } from '../components/icons/lucide';
import { WordGuardChallenge } from '../components/security/WordGuardChallenge';
import { OxText } from '../components/ui';
import { colors, radius, space } from '../constants/theme';
import { resetLocalVaultGate } from '../services/security/securityVault';
import {
  getWordGuardBankItems,
  sameWordSet,
  shuffleWordGuardItems,
  WORD_GUARD_PICK_COUNT,
  type WordGuardBankItem,
} from '../services/security/wordGuardCrypto';
import { enrollWordGuard } from '../services/security/wordGuard';
import { confirmAction } from '../utils/confirmAction';
import {
  PIN_CRYPTO_TIMEOUT_MS,
  withTimeout,
} from '../utils/withTimeout';

const BACK_HIT = 40;

type Step = 'choose' | 'confirm';

function freshBank(): WordGuardBankItem[] {
  try {
    return shuffleWordGuardItems(getWordGuardBankItems());
  } catch {
    return getWordGuardBankItems();
  }
}

export type WordGuardSetupScreenProps = {
  onConfigured: () => void;
  /** After clearing the just-set primary PIN — parent shows PinSetup. */
  onBackToPinSetup: () => void;
};

export function WordGuardSetupScreen({
  onConfigured,
  onBackToPinSetup,
}: WordGuardSetupScreenProps) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('choose');
  const [items, setItems] = useState<WordGuardBankItem[]>(freshBank);
  const [firstIds, setFirstIds] = useState<number[]>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onToggle = useCallback((id: number) => {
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
  }, []);

  const onUndoLast = useCallback(() => {
    if (busy) return;
    setError(null);
    setSelectedIds((prev) => (prev.length === 0 ? prev : prev.slice(0, -1)));
  }, [busy]);

  const resetToChoose = useCallback((message: string | null) => {
    setStep('choose');
    setFirstIds([]);
    setSelectedIds([]);
    setItems(freshBank());
    setError(message);
  }, []);

  const runBackToPinSetup = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await resetLocalVaultGate();
      onBackToPinSetup();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Impossible d’effacer le code. Réessayez.',
      );
      setBusy(false);
    }
  }, [busy, onBackToPinSetup]);

  const onRequestBackToPin = useCallback(() => {
    if (busy) return;
    confirmAction(
      'Changer le code PIN ?',
      'Le code actuel sera effacé.',
      { confirmLabel: 'Changer', destructive: true },
      () => {
        void runBackToPinSetup();
      },
    );
  }, [busy, runBackToPinSetup]);

  const goConfirmStep = useCallback(() => {
    setFirstIds(selectedIds);
    setSelectedIds([]);
    setItems(freshBank());
    setStep('confirm');
    setError(null);
  }, [selectedIds]);

  const finish = useCallback(
    async (ids: number[]) => {
      setBusy(true);
      setError(null);
      try {
        await withTimeout(
          enrollWordGuard(ids),
          PIN_CRYPTO_TIMEOUT_MS,
          'Enregistrement des mots trop long. Réessayez.',
        );
        onConfigured();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      }
    },
    [onConfigured],
  );

  const onPrimaryAction = useCallback(() => {
    if (busy || selectedIds.length !== WORD_GUARD_PICK_COUNT) {
      return;
    }
    if (step === 'choose') {
      goConfirmStep();
      return;
    }
    if (!sameWordSet(selectedIds, firstIds)) {
      resetToChoose('Les mots ne correspondent pas.');
      return;
    }
    void finish(selectedIds);
  }, [
    busy,
    selectedIds,
    step,
    firstIds,
    goConfirmStep,
    resetToChoose,
    finish,
  ]);

  const confirmEnabled =
    selectedIds.length === WORD_GUARD_PICK_COUNT && !busy;
  const primaryLabel = step === 'choose' ? 'Continuer' : 'Confirmer';
  const heroCaption =
    step === 'choose'
      ? `Garde-mots — choisissez ${WORD_GUARD_PICK_COUNT} mots`
      : `Confirmez vos ${WORD_GUARD_PICK_COUNT} mots`;
  const challengeHint =
    step === 'choose'
      ? `Sélectionnez ${WORD_GUARD_PICK_COUNT} mots (${selectedIds.length}/${WORD_GUARD_PICK_COUNT})`
      : `Resélectionnez vos ${WORD_GUARD_PICK_COUNT} mots pour confirmer (${selectedIds.length}/${WORD_GUARD_PICK_COUNT})`;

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
        <View style={styles.navRow}>
          <Pressable
            onPress={onRequestBackToPin}
            disabled={busy}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Retour"
            accessibilityState={{ disabled: busy }}
            style={({ pressed }) => [
              styles.back,
              pressed && !busy && styles.backPressed,
              busy && styles.backDisabled,
            ]}
          >
            <ChevronLeft size={24} strokeWidth={2} color={colors.primary} />
          </Pressable>
          <View style={styles.navSpacer} />
        </View>

        <View style={styles.hero}>
          <Shield size={24} color={colors.primary} strokeWidth={2} />
          <OxText variant="mono" style={styles.brand}>
            MEDUSA OX
          </OxText>
          <OxText variant="caption" muted>
            {heroCaption}
          </OxText>
        </View>

        {error ? (
          <OxText variant="caption" danger style={styles.error}>
            {error}
          </OxText>
        ) : (
          <View style={styles.errorSpacer} />
        )}

        <Pressable
          onPress={onPrimaryAction}
          disabled={!confirmEnabled}
          style={({ pressed }) => [
            styles.confirm,
            !confirmEnabled && styles.confirmDisabled,
            confirmEnabled && styles.confirmReady,
            pressed && confirmEnabled && styles.keyPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={primaryLabel}
          accessibilityState={{ disabled: !confirmEnabled }}
        >
          <OxText
            variant="caption"
            style={[
              styles.confirmLabel,
              confirmEnabled && styles.confirmLabelReady,
            ]}
          >
            {primaryLabel}
          </OxText>
        </Pressable>
      </View>

      <View style={styles.body}>
        {busy ? (
          <ActivityIndicator color={colors.primary} style={styles.spinner} />
        ) : (
          <WordGuardChallenge
            items={items}
            selectedIds={selectedIds}
            onToggle={onToggle}
            onUndoLast={onUndoLast}
            hint={challengeHint}
          />
        )}
      </View>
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
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: space.xs,
  },
  back: {
    width: BACK_HIT,
    height: BACK_HIT,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  backPressed: {
    opacity: 0.7,
  },
  backDisabled: {
    opacity: 0.4,
  },
  navSpacer: {
    flex: 1,
  },
  hero: {
    alignItems: 'center',
    gap: space.xs,
  },
  brand: {
    letterSpacing: 4,
    fontSize: 13,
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
