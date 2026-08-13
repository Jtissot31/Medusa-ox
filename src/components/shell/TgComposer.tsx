import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChevronDown, Keyboard, Paperclip, Send } from '../icons/lucide';
import { colors, space } from '../../constants/theme';
import {
  SecureSensitiveField,
  type SecureSensitiveFieldHandle,
} from '../../keyboard';

export type TgComposerHandle = {
  /** Hide the secure keyboard (same API as Android Back dismiss-first). */
  dismissKeyboard: () => void;
  /** Show the secure keyboard. */
  focusKeyboard: () => void;
  isKeyboardVisible: () => boolean;
};

export type TgComposerProps = {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  sending?: boolean;
  disabled?: boolean;
  placeholder?: string;
};

const MIN_BOTTOM_INSET = space.sm;
const ICON_SIZE = 22;
const STROKE = 2;

export const TgComposer = forwardRef<TgComposerHandle, TgComposerProps>(
  function TgComposer(
    {
      value,
      onChangeText,
      onSend,
      sending,
      disabled,
      placeholder = 'Message',
    },
    ref,
  ) {
    const insets = useSafeAreaInsets();
    const bottomPad = Math.max(insets.bottom, MIN_BOTTOM_INSET);
    const canSend = Boolean(value.trim()) && !disabled && !sending;
    const fieldRef = useRef<SecureSensitiveFieldHandle>(null);
    /** Compact field starts collapsed — mirror SecureSensitiveField default. */
    const [keyboardOpen, setKeyboardOpen] = useState(false);

    const dismissKeyboard = useCallback(() => {
      fieldRef.current?.blur();
    }, []);

    const focusKeyboard = useCallback(() => {
      fieldRef.current?.focus();
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        dismissKeyboard,
        focusKeyboard,
        isKeyboardVisible: () => fieldRef.current?.isFocused() ?? false,
      }),
      [dismissKeyboard, focusKeyboard],
    );

    const onFocusedChange = useCallback((focused: boolean) => {
      setKeyboardOpen(focused);
    }, []);

    return (
      <View style={[styles.bar, { paddingBottom: space.md + bottomPad }]}>
        <SecureSensitiveField
          ref={fieldRef}
          label=""
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={false}
          placeholder={placeholder}
          maxLength={2000}
          compact
          onFocusedChange={onFocusedChange}
          onSubmit={() => {
            if (canSend) {
              onSend();
            }
          }}
          leadingAccessory={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                keyboardOpen ? 'Masquer le clavier' : 'Afficher le clavier'
              }
              hitSlop={8}
              onPress={() => {
                if (keyboardOpen) {
                  dismissKeyboard();
                } else {
                  focusKeyboard();
                }
              }}
              style={styles.sideIcon}
            >
              {keyboardOpen ? (
                <ChevronDown
                  size={ICON_SIZE}
                  strokeWidth={STROKE}
                  color={colors.textMuted}
                />
              ) : (
                <Keyboard
                  size={ICON_SIZE}
                  strokeWidth={STROKE}
                  color={colors.textMuted}
                />
              )}
            </Pressable>
          }
          trailingAccessory={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={canSend ? 'Envoyer' : 'Joindre'}
              disabled={disabled || sending}
              onPress={() => {
                if (canSend) {
                  onSend();
                }
              }}
              style={[
                styles.send,
                canSend && styles.sendActive,
                (disabled || sending) && styles.sendDisabled,
              ]}
            >
              {canSend ? (
                <Send size={20} strokeWidth={STROKE} color={colors.bgPrimary} />
              ) : (
                <Paperclip size={20} strokeWidth={STROKE} color={colors.textMuted} />
              )}
            </Pressable>
          }
        />
      </View>
    );
  },
);

const styles = StyleSheet.create({
  bar: {
    paddingTop: space.xs,
    backgroundColor: colors.tabBar,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  sideIcon: {
    marginBottom: 14,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  send: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  sendActive: {
    backgroundColor: colors.primary,
  },
  sendDisabled: {
    opacity: 0.45,
  },
});
