/**
 * Lock screen — PIN entry + optional shake-to-wipe.
 * Never reveals whether primary / decoy / duress matched.
 */
import { Accelerometer } from 'expo-sensors';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Delete, Lock } from '../components/icons/lucide';
import { OxText } from '../components/ui';
import { colors, radius, space, typography } from '../constants/theme';
import {
  executeDuressPurge,
  getSecurityVaultOptions,
  unlockWithPin,
  VAULT_PIN_MAX_LEN,
  type VaultUnlockSuccess,
} from '../services/security/securityVault';

export type LockScreenUnlock =
  | Extract<VaultUnlockSuccess, { ok: true; mode: 'primary' | 'decoy' }>
  | { ok: true; mode: 'purged' };

export type LockScreenProps = {
  onUnlocked: (result: LockScreenUnlock) => void;
  /** Shown under brand — generic, no mode hints. */
  subtitle?: string;
};

const SHAKE_THRESHOLD = 2.4;
const SHAKE_COOLDOWN_MS = 2500;

export function LockScreen({
  onUnlocked,
  subtitle = 'Entrez votre code',
}: LockScreenProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shakeEnabled, setShakeEnabled] = useState(false);
  const submitting = useRef(false);
  const lastShakeAt = useRef(0);

  useEffect(() => {
    void getSecurityVaultOptions().then((opts) => {
      setShakeEnabled(opts.shakeToWipe && Platform.OS !== 'web');
    });
  }, []);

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
    if (!shakeEnabled || busy) {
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
  }, [shakeEnabled, busy, runPurge]);

  const submitPin = useCallback(
    async (value: string) => {
      if (submitting.current || busy) return;
      submitting.current = true;
      setBusy(true);
      setError(null);
      try {
        const result = await unlockWithPin(value);
        if (!result.ok) {
          setError(result.error);
          setPin('');
          return;
        }
        if (result.mode === 'duress') {
          const purge = await executeDuressPurge();
          if (!purge.exited) {
            onUnlocked({ ok: true, mode: 'purged' });
          }
          return;
        }
        onUnlocked(result);
      } catch {
        setError('Code incorrect.');
        setPin('');
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    },
    [busy, onUnlocked],
  );

  const onDigit = (digit: string) => {
    if (busy) return;
    setError(null);
    setPin((prev) => {
      if (prev.length >= VAULT_PIN_MAX_LEN) return prev;
      const next = prev + digit;
      if (next.length >= 4) {
        // Auto-submit when user pauses is awkward; submit at 6 if they keep going,
        // or provide OK. We submit when length hits a common unlock length via OK only.
      }
      return next;
    });
  };

  const onDelete = () => {
    if (busy) return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const onConfirm = () => {
    if (pin.length < 4 || busy) return;
    void submitPin(pin);
  };

  return (
    <View style={styles.root}>
      <View style={styles.hero}>
        <Lock size={28} color={colors.primary} strokeWidth={2} />
        <OxText variant="mono" style={styles.brand}>
          Money coPilot
        </OxText>
        <OxText variant="caption" muted>
          {subtitle}
        </OxText>
      </View>

      <View style={styles.dots}>
        {Array.from({ length: Math.max(4, pin.length || 4) }, (_, i) => (
          <View
            key={`d-${i}`}
            style={[styles.dot, i < pin.length ? styles.dotOn : null]}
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

      {busy ? (
        <ActivityIndicator color={colors.primary} style={styles.spinner} />
      ) : (
        <View style={styles.pad}>
          {(['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const).map(
            (key, idx) => {
              if (key === '') {
                return <View key={`empty-${idx}`} style={styles.key} />;
              }
              if (key === 'del') {
                return (
                  <Pressable
                    key="del"
                    onPress={onDelete}
                    style={({ pressed }) => [
                      styles.key,
                      pressed && styles.keyPressed,
                    ]}
                    accessibilityLabel="Effacer"
                  >
                    <Delete size={22} color={colors.text} strokeWidth={2} />
                  </Pressable>
                );
              }
              return (
                <Pressable
                  key={key}
                  onPress={() => onDigit(key)}
                  style={({ pressed }) => [
                    styles.key,
                    pressed && styles.keyPressed,
                  ]}
                  accessibilityLabel={`Chiffre ${key}`}
                >
                  <Text style={styles.keyLabel}>{key}</Text>
                </Pressable>
              );
            },
          )}
        </View>
      )}

      <Pressable
        onPress={onConfirm}
        disabled={pin.length < 4 || busy}
        style={({ pressed }) => [
          styles.confirm,
          (pin.length < 4 || busy) && styles.confirmDisabled,
          pressed && styles.keyPressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel="Valider"
      >
        <OxText variant="label">Valider</OxText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    paddingHorizontal: space.lg,
    paddingTop: 72,
    paddingBottom: space.xl,
    justifyContent: 'flex-start',
    gap: space.lg,
  },
  hero: {
    alignItems: 'center',
    gap: space.sm,
    marginBottom: space.md,
  },
  brand: {
    letterSpacing: 1.2,
    fontSize: 16,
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
    marginVertical: space.xl,
  },
  pad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
    maxWidth: 320,
    alignSelf: 'center',
  },
  key: {
    width: 88,
    height: 56,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyPressed: {
    opacity: 0.82,
  },
  keyLabel: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilySemi,
  },
  confirm: {
    marginTop: space.md,
    alignSelf: 'center',
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.primaryMuted,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  confirmDisabled: {
    opacity: 0.4,
  },
});
