import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, radius, space } from '../../constants/theme';

import { OxButton } from './OxButton';
import { OxText } from './OxText';

export type OxModalProps = {
  visible: boolean;
  title: string;
  message?: string;
  onClose: () => void;
  children?: ReactNode;
  primaryLabel?: string;
  onPrimary?: () => void;
  primaryVariant?: 'primary' | 'danger' | 'cyber';
  primaryLoading?: boolean;
  secondaryLabel?: string;
};

export function OxModal({
  visible,
  title,
  message,
  onClose,
  children,
  primaryLabel,
  onPrimary,
  primaryVariant = 'primary',
  primaryLoading,
  secondaryLabel = 'Annuler',
}: OxModalProps) {
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, space.sm);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: space.xxl + bottomPad }]}>
          <View style={styles.handle} />
          <OxText variant="title">{title}</OxText>
          {message ? (
            <OxText variant="caption" style={styles.message}>
              {message}
            </OxText>
          ) : null}
          {children}
          <View style={styles.actions}>
            {primaryLabel && onPrimary ? (
              <OxButton
                label={primaryLabel}
                onPress={onPrimary}
                variant={primaryVariant}
                loading={primaryLoading}
              />
            ) : null}
            <OxButton label={secondaryLabel} onPress={onClose} variant="ghost" />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    /** Opaque modal surface — budget confirm sheets (no glass) */
    backgroundColor: colors.bgModal,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    gap: space.md,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: space.sm,
  },
  message: {
    lineHeight: 20,
    color: colors.textSecondary,
  },
  actions: {
    gap: space.sm,
    marginTop: space.sm,
  },
});
