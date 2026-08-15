import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Search } from '../components/icons/lucide';
import { colors, radius, space, typography } from '../constants/theme';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { noSelectTextStyle } from '../security/clipboardGuard';

import { CadenceGuard } from './cadenceGuard';
import { SecureKeyboard } from './SecureKeyboard';
import { isSessionLocked } from './sessionLock';

export type SecureSearchBarHandle = {
  focus: () => void;
  blur: () => void;
  isFocused: () => boolean;
};

export type SecureSearchBarProps = {
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  maxLength?: number;
  /** Shown on the same row as the search field (e.g. inbox shortcut). */
  trailingAccessory?: ReactNode;
  /**
   * Content between the search row and the docked keyboard (e.g. contacts list).
   * When set, the alphabetic keyboard docks at the bottom like the chat composer.
   */
  children?: ReactNode;
  onCadenceLock?: () => void;
  onFocusedChange?: (focused: boolean) => void;
  /** Enter / search — typically dismisses the keyboard. */
  onSubmit?: () => void;
};

/**
 * Search field with in-app alphabetic SecureKeyboard only — no system TextInput
 * / soft keyboard (anti-keylogger), same model as chat composer.
 */
export const SecureSearchBar = forwardRef<
  SecureSearchBarHandle,
  SecureSearchBarProps
>(function SecureSearchBar(
  {
    value,
    onChangeText,
    placeholder = 'Rechercher',
    maxLength = 128,
    trailingAccessory,
    children,
    onCadenceLock,
    onFocusedChange,
    onSubmit,
  },
  ref,
) {
  const guard = useRef(new CadenceGuard()).current;
  const [focused, setFocused] = useState(false);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const valueRef = useRef(value);
  valueRef.current = value;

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

  useEffect(() => {
    onFocusedChange?.(focused);
  }, [focused, onFocusedChange]);

  useAndroidBackHandler(() => {
    blur();
    return true;
  }, focused);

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

  const handleSubmit = useCallback(() => {
    onSubmit?.();
    blur();
  }, [blur, onSubmit]);

  const keyboardNode = focused ? (
    <SecureKeyboard
      onKey={appendKey}
      onBackspace={backspace}
      disabled={isSessionLocked()}
      fullBleed
      fieldValue={value}
      onSubmit={handleSubmit}
    />
  ) : null;

  const fieldRow = (
    <View style={styles.row}>
      <View
        style={[styles.field, focused && styles.fieldFocused]}
        onTouchStart={focus}
        accessibilityRole="button"
        accessibilityLabel={
          focused
            ? 'Recherche contacts, clavier ouvert'
            : 'Rechercher un contact, appuyer pour afficher le clavier'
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
      {trailingAccessory}
    </View>
  );

  if (children != null) {
    return (
      <View style={styles.shellFlex}>
        {fieldRow}
        <View style={styles.listSlot}>{children}</View>
        {keyboardNode}
      </View>
    );
  }

  return (
    <View style={styles.shell}>
      {fieldRow}
      {keyboardNode}
    </View>
  );
});

const styles = StyleSheet.create({
  shell: {
    width: '100%',
    alignSelf: 'stretch',
    gap: space.md,
  },
  shellFlex: {
    flex: 1,
    minHeight: 0,
    width: '100%',
    gap: space.md,
    paddingTop: space.xl,
  },
  listSlot: {
    flex: 1,
    minHeight: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    width: '100%',
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  field: {
    flex: 1,
    minWidth: 0,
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
  fieldFocused: {
    borderColor: colors.primary,
  },
  value: {
    flex: 1,
    color: colors.text,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    paddingVertical: space.sm,
  },
  placeholder: {
    flex: 1,
    color: colors.textMuted,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    paddingVertical: space.sm,
  },
});
