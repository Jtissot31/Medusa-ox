import * as Haptics from 'expo-haptics';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  type ViewStyle,
} from 'react-native';

import { colors, radius, space, typography } from '../../constants/theme';

import { OxText } from './OxText';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'cyber';

export type OxButtonProps = {
  label: string;
  onPress: () => void;
  variant?: Variant;
  disabled?: boolean;
  loading?: boolean;
  haptic?: boolean;
  style?: ViewStyle;
};

export function OxButton({
  label,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  haptic = true,
  style,
}: OxButtonProps) {
  const handlePress = () => {
    if (disabled || loading) {
      return;
    }
    if (haptic) {
      void Haptics.impactAsync(
        variant === 'danger'
          ? Haptics.ImpactFeedbackStyle.Medium
          : Haptics.ImpactFeedbackStyle.Light,
      );
    }
    onPress();
  };

  const onFill =
    variant === 'primary' || variant === 'cyber' ? colors.bgPrimary : colors.text;

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.base,
        styles[variant],
        (disabled || loading) && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={onFill} />
      ) : (
        <OxText
          variant="label"
          style={[
            styles.label,
            (variant === 'primary' || variant === 'cyber') && styles.labelOnFill,
            variant === 'ghost' && { color: colors.textMuted },
            variant === 'secondary' && { color: colors.primary },
            variant === 'danger' && { color: colors.statusDanger },
          ]}
        >
          {label}
        </OxText>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    borderRadius: radius.button,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    backgroundColor: colors.primary,
  },
  secondary: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  ghost: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.border,
  },
  danger: {
    backgroundColor: colors.statusDangerDim,
    borderWidth: 1,
    borderColor: colors.statusDanger,
  },
  cyber: {
    backgroundColor: colors.primary,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.88,
  },
  label: {
    color: colors.text,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilySemi,
  },
  labelOnFill: {
    color: colors.bgPrimary,
    fontFamily: typography.fontFamilyBold,
  },
});
