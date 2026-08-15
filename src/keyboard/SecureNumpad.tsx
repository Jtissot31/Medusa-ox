import { useCallback, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Delete } from '../components/icons/lucide';
import { colors, DARK_CANVAS, radius, space, typography } from '../constants/theme';

import {
  CLASSIC_NUMPAD_DIGITS,
  digitRowsFromFlat,
  shuffleNumpadDigits,
} from './numpadLayout';
import { safeImpactAsync } from './safeHaptics';

export { shuffleNumpadDigits } from './numpadLayout';

const KEY_GAP = 6;
const KEY_HEIGHT = 52;
const KEY_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 } as const;
const KEY_FACE = '#2A2A2E';
const KEY_FACE_PRESSED = '#3A3A40';
const KEY_ICON_SIZE = 22;
const KEY_ICON_STROKE = 2.25;

export type SecureNumpadProps = {
  onKey: (key: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  disabled?: boolean;
  /**
   * When true, digit positions (0–9) are randomized. Clear / backspace stay fixed.
   * Accessibility still announces the digit value, not the grid position.
   */
  scrambled?: boolean;
  /**
   * Bump to force a new shuffle (e.g. each PIN screen presentation or failed attempt).
   * Ignored when `scrambled` is false.
   */
  layoutEpoch?: number;
};

type NumpadKeyProps = {
  label?: string;
  accessibilityLabel: string;
  onActivate: () => void;
  disabled?: boolean;
  icon?: boolean;
  muted?: boolean;
};

function NumpadKey({
  label,
  accessibilityLabel,
  onActivate,
  disabled,
  icon,
  muted,
}: NumpadKeyProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={KEY_HIT_SLOP}
      // Avoid unstable_pressDelay — caused missed / doubled presses on some Android OEMs.
      style={({ pressed }) => [
        styles.key,
        muted && styles.keyMuted,
        pressed && styles.keyPressed,
      ]}
      onPress={() => {
        if (disabled) {
          return;
        }
        // Digit first — never let haptics block or abort PIN entry.
        try {
          onActivate();
        } catch {
          // Parent guards should catch; never remount from a key handler.
        }
        safeImpactAsync();
      }}
      disabled={disabled}
    >
      {icon ? (
        <Delete
          size={KEY_ICON_SIZE}
          strokeWidth={KEY_ICON_STROKE}
          color={colors.text}
        />
      ) : (
        <Text style={styles.keyLabel} pointerEvents="none">
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * Phone-style virtual numpad (anti-keylogger). Digits never go through the
 * system IME — same security model as {@link SecureKeyboard}.
 * Optional scramble layout when « Clavier aléatoire » is enabled.
 */
export function SecureNumpad({
  onKey,
  onBackspace,
  onClear,
  disabled,
  scrambled = false,
  layoutEpoch = 0,
}: SecureNumpadProps) {
  const onKeyRef = useRef(onKey);
  const onBackspaceRef = useRef(onBackspace);
  const onClearRef = useRef(onClear);
  onKeyRef.current = onKey;
  onBackspaceRef.current = onBackspace;
  onClearRef.current = onClear;

  const flatDigits = useMemo(() => {
    if (!scrambled) {
      return [...CLASSIC_NUMPAD_DIGITS];
    }
    // `layoutEpoch` is the reshuffle trigger (new presentation / failed PIN).
    void layoutEpoch;
    return shuffleNumpadDigits();
  }, [scrambled, layoutEpoch]);

  const digitRows = useMemo(() => digitRowsFromFlat(flatDigits), [flatDigits]);
  const zeroDigit = flatDigits[9]!;

  const handleDigit = useCallback((digit: string) => {
    onKeyRef.current(digit);
  }, []);

  return (
    <View
      style={styles.root}
      pointerEvents={disabled ? 'none' : 'box-none'}
      accessibilityLabel={
        scrambled
          ? 'Pavé numérique sécurisé, disposition aléatoire'
          : 'Pavé numérique sécurisé'
      }
    >
      {digitRows.map((row, rowIndex) => (
        <View key={`row-${rowIndex}-${row.join('')}`} style={styles.row}>
          {row.map((digit, colIndex) => (
            <NumpadKey
              key={`d-${rowIndex}-${colIndex}-${digit}`}
              label={digit}
              accessibilityLabel={`Chiffre ${digit}`}
              disabled={disabled}
              onActivate={() => handleDigit(digit)}
            />
          ))}
        </View>
      ))}
      <View style={styles.row}>
        <NumpadKey
          label="C"
          accessibilityLabel="Effacer"
          disabled={disabled}
          muted
          onActivate={() => onClearRef.current()}
        />
        <NumpadKey
          label={zeroDigit}
          accessibilityLabel={`Chiffre ${zeroDigit}`}
          disabled={disabled}
          onActivate={() => handleDigit(zeroDigit)}
        />
        <NumpadKey
          icon
          accessibilityLabel="Retour arrière"
          disabled={disabled}
          muted
          onActivate={() => onBackspaceRef.current()}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: DARK_CANVAS,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    gap: KEY_GAP,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: KEY_GAP,
  },
  key: {
    flex: 1,
    height: KEY_HEIGHT,
    borderRadius: 7,
    backgroundColor: KEY_FACE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyMuted: {
    backgroundColor: colors.surfaceElevated,
  },
  keyPressed: {
    backgroundColor: KEY_FACE_PRESSED,
    opacity: 0.88,
    // No transform scale — can glitch Pressable hit targets on Samsung / RN 0.81.
  },
  keyLabel: {
    color: colors.text,
    fontSize: 22,
    fontFamily: typography.fontFamilyBold,
    fontWeight: '700',
  },
});
