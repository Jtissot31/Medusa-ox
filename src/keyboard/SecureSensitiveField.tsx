import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, radius, space, typography } from '../constants/theme';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { noSelectTextStyle } from '../security/clipboardGuard';
import {
  loadDefensePreferences,
  subscribeDefensePreferences,
} from '../security/defensePreferences';
import { isDefenseFeatureEnabled } from '../security/defenseToggle';

import { prepareSecureInputSurface } from './androidKeyboardPolicy';
import { CadenceGuard } from './cadenceGuard';
import { SecureKeyboard } from './SecureKeyboard';
import { isSessionLocked } from './sessionLock';

export type SecureSensitiveFieldHandle = {
  /** Show the in-app secure keyboard (same as tapping the field). */
  focus: () => void;
  /** Hide the secure keyboard — shared by Back, hide button, and scroll-dismiss. */
  blur: () => void;
  isFocused: () => boolean;
};

export type SecureSensitiveFieldProps = {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  maxLength?: number;
  /** Mask characters in the display (still typed via virtual keyboard). */
  secureTextEntry?: boolean;
  placeholder?: string;
  onCadenceLock?: () => void;
  /** Hide hint + tighten layout (Telegram composer). */
  compact?: boolean;
  /** Icons/actions flanking the field; keyboard renders full width below. */
  leadingAccessory?: ReactNode;
  trailingAccessory?: ReactNode;
  /** Enter key → submit (e.g. send message). */
  onSubmit?: () => void;
  /** Enter inserts newline when `onSubmit` is absent. */
  multiline?: boolean;
  /** Notified when the custom keyboard is shown/hidden. */
  onFocusedChange?: (focused: boolean) => void;
};

/**
 * Sensitive input: no system IME, no clipboard paste surface, cadence-guarded
 * virtual keyboard only.
 *
 * Do not call Clipboard.setStringAsync to “scrub” on focus — Android 13+ shows
 * a system “Copié” toast on every clipboard write (including empty string).
 */
export const SecureSensitiveField = forwardRef<
  SecureSensitiveFieldHandle,
  SecureSensitiveFieldProps
>(function SecureSensitiveField(
  {
    label,
    value,
    onChangeText,
    maxLength = 256,
    secureTextEntry = true,
    placeholder = 'Saisie sécurisée…',
    onCadenceLock,
    compact = false,
    leadingAccessory,
    trailingAccessory,
    onSubmit,
    multiline = false,
    onFocusedChange,
  },
  ref,
) {
  const guard = useRef(new CadenceGuard()).current;
  /** Compact composer: start collapsed so system Back can dismiss then pop. */
  const [focused, setFocused] = useState(!compact);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const [antiKeylog, setAntiKeylog] = useState(() =>
    isDefenseFeatureEnabled('anti-keylog'),
  );
  const imePolicy = useMemo(() => prepareSecureInputSurface(), []);
  const composerLayout = compact && (leadingAccessory != null || trailingAccessory != null);

  useEffect(() => {
    void loadDefensePreferences().then((p) => {
      setAntiKeylog(Boolean(p['anti-keylog']));
    });
    return subscribeDefensePreferences((p) => {
      setAntiKeylog(Boolean(p['anti-keylog']));
    });
  }, []);

  useEffect(() => {
    onFocusedChange?.(focused);
  }, [focused, onFocusedChange]);

  const blur = useCallback(() => {
    setFocused(false);
  }, []);

  const focus = useCallback(() => {
    setFocused(true);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focus,
      blur,
      isFocused: () => focusedRef.current,
    }),
    [focus, blur],
  );

  useAndroidBackHandler(() => {
    blur();
    return true;
  }, focused);

  const valueRef = useRef(value);
  valueRef.current = value;

  const appendKey = useCallback(
    (key: string) => {
      if (isSessionLocked()) {
        onCadenceLock?.();
        return;
      }
      const sample = guard.recordKeystroke();
      if (!sample.accepted) {
        onCadenceLock?.();
        return;
      }
      onChangeText((valueRef.current + key).slice(0, maxLength));
    },
    [guard, maxLength, onCadenceLock, onChangeText],
  );

  const backspace = useCallback(() => {
    if (isSessionLocked()) {
      onCadenceLock?.();
      return;
    }
    const sample = guard.recordKeystroke();
    if (!sample.accepted) {
      onCadenceLock?.();
      return;
    }
    onChangeText(valueRef.current.slice(0, -1));
  }, [guard, onCadenceLock, onChangeText]);

  const display = secureTextEntry ? '•'.repeat(value.length) : value;

  if (!antiKeylog) {
    const systemField = (
      <TextInput
        value={value}
        onChangeText={onChangeText}
        maxLength={maxLength}
        secureTextEntry={secureTextEntry}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onSubmitEditing={onSubmit}
        multiline={multiline}
        style={[
          styles.field,
          styles.systemInput,
          composerLayout && styles.fieldComposer,
          focused &&
            (composerLayout ? styles.fieldComposerFocused : styles.fieldFocused),
        ]}
        accessibilityLabel={label || 'Champ message'}
      />
    );
    if (composerLayout) {
      return (
        <View style={styles.composerShell}>
          <View style={styles.composerRow}>
            {leadingAccessory}
            <View style={styles.composerFieldSlot}>{systemField}</View>
            {trailingAccessory}
          </View>
        </View>
      );
    }
    return (
      <View style={[styles.wrap, compact && styles.wrapCompact]}>
        {label ? <Text style={styles.label}>{label}</Text> : null}
        {systemField}
        {compact ? null : (
          <Text style={styles.hint}>Clavier système autorisé (anti-keylog off)</Text>
        )}
      </View>
    );
  }

  const fieldNode = (
    <View
      style={[
        styles.field,
        composerLayout && styles.fieldComposer,
        focused && (composerLayout ? styles.fieldComposerFocused : styles.fieldFocused),
      ]}
      // No TextInput — blocks third-party IME + paste menus by construction.
      onTouchStart={() => {
        focus();
      }}
      accessibilityRole="button"
      accessibilityLabel={
        focused ? 'Champ message, clavier ouvert' : 'Champ message, appuyer pour afficher le clavier'
      }
    >
      <Text
        selectable={false}
        style={[value ? styles.value : styles.placeholder, noSelectTextStyle]}
      >
        {value ? display : placeholder}
      </Text>
    </View>
  );

  const keyboardNode = focused ? (
    <SecureKeyboard
      onKey={appendKey}
      onBackspace={backspace}
      disabled={isSessionLocked()}
      fullBleed={composerLayout}
      fieldValue={value}
      onSubmit={onSubmit}
      multiline={multiline}
    />
  ) : null;

  if (composerLayout) {
    return (
      <View style={styles.composerShell}>
        <View style={styles.composerRow}>
          {leadingAccessory}
          <View style={styles.composerFieldSlot}>{fieldNode}</View>
          {trailingAccessory}
        </View>
        {keyboardNode}
      </View>
    );
  }

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      {fieldNode}
      {compact ? null : (
        <Text style={styles.hint}>
          Clavier interne · presse-papiers désactivé
          {imePolicy.platform === 'android' && !imePolicy.thirdPartyImeBlocked
            ? ' · IME tiers : build natif'
            : ''}
        </Text>
      )}
      {keyboardNode}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    gap: space.md,
  },
  wrapCompact: {
    gap: space.sm,
  },
  composerShell: {
    width: '100%',
    alignSelf: 'stretch',
    gap: space.md,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.md,
    paddingHorizontal: space.md,
    width: '100%',
  },
  composerFieldSlot: {
    flex: 1,
    minWidth: 0,
  },
  label: {
    color: colors.text,
    fontFamily: typography.fontFamilySemi,
    fontSize: typography.meta,
  },
  field: {
    minHeight: 48,
    backgroundColor: colors.input,
    borderRadius: radius.input,
    paddingHorizontal: space.lg,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  systemInput: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    paddingVertical: space.sm,
  },
  fieldComposer: {
    width: '100%',
    minHeight: 44,
    backgroundColor: colors.searchTrack,
    borderRadius: radius.sheet,
    borderWidth: 0,
  },
  fieldFocused: {
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.borderSubtle,
  },
  fieldComposerFocused: {
    backgroundColor: colors.searchTrack,
  },
  value: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    lineHeight: typography.lineHeight.md,
  },
  placeholder: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    lineHeight: typography.lineHeight.md,
  },
  hint: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
  },
});
