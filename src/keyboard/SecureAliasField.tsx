import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Search } from '../components/icons/lucide';
import { colors, radius, space, typography } from '../constants/theme';
import { noSelectTextStyle } from '../security/clipboardGuard';

import { CadenceGuard } from './cadenceGuard';
import {
  appendOxPadKey,
  backspaceOxPad,
  OX_ALIAS_MAX_LEN,
} from './oxAliasPad';
import { SecureNumpad } from './SecureNumpad';
import { isSessionLocked } from './sessionLock';

export type SecureAliasFieldProps = {
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  disabled?: boolean;
  onSubmit?: () => void;
  onCadenceLock?: () => void;
};

/**
 * Alias search field with an in-app numeric pad only (OX-XXX-XXX).
 * No system TextInput — blocks IME / rubber-ducky injection, matching chat.
 * Numpad is always scrambled (like LockScreen), independent of « Clavier aléatoire ».
 */
export function SecureAliasField({
  value,
  onChangeText,
  placeholder = 'OX-849-204',
  disabled = false,
  onCadenceLock,
}: SecureAliasFieldProps) {
  const guard = useRef(new CadenceGuard()).current;
  const valueRef = useRef(value);
  valueRef.current = value;
  const locked = disabled || isSessionLocked();
  /** Always scramble — preference only affects PIN setup; reshuffle each show. */
  const [layoutEpoch, setLayoutEpoch] = useState(0);

  useEffect(() => {
    // Fresh scramble on every mount (Add Contact remounts on each visit).
    setLayoutEpoch((n) => n + 1);
  }, []);

  const gated = useCallback(
    (apply: (current: string) => string) => {
      if (isSessionLocked()) {
        onCadenceLock?.();
        return;
      }
      const sample = guard.recordKeystroke();
      if (!sample.accepted) {
        onCadenceLock?.();
        return;
      }
      onChangeText(apply(valueRef.current).slice(0, OX_ALIAS_MAX_LEN));
    },
    [guard, onCadenceLock, onChangeText],
  );

  const onPadKey = useCallback(
    (key: string) => {
      gated((current) => appendOxPadKey(current, key, 'numeric'));
    },
    [gated],
  );

  const onBackspace = useCallback(() => {
    gated((current) => backspaceOxPad(current, 'numeric'));
  }, [gated]);

  const onClear = useCallback(() => {
    gated(() => '');
  }, [gated]);

  return (
    <View style={styles.wrap}>
      <View
        style={styles.field}
        accessibilityRole="text"
        accessibilityLabel={
          value
            ? `Alias ${value}`
            : 'Alias, saisie au pavé numérique interne'
        }
      >
        <Search size={18} strokeWidth={2} color={colors.textMuted} />
        <Text
          selectable={false}
          numberOfLines={1}
          style={[value ? styles.value : styles.placeholder, noSelectTextStyle]}
        >
          {value || placeholder}
        </Text>
      </View>

      <SecureNumpad
        onKey={onPadKey}
        onBackspace={onBackspace}
        onClear={onClear}
        disabled={locked}
        scrambled
        layoutEpoch={layoutEpoch}
      />

      <Text style={styles.hint}>
        Clavier système désactivé · protection anti-keylogger
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.sm,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.searchTrack,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    minHeight: 40,
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  value: {
    flex: 1,
    color: colors.text,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilySemi,
    letterSpacing: 0.4,
  },
  placeholder: {
    flex: 1,
    color: colors.textMuted,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
  },
  hint: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
  },
});
