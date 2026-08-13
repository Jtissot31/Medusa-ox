import { StyleSheet, View, type ViewStyle } from 'react-native';

import { User } from '../icons/lucide';
import { colors } from '../../constants/theme';

export type TgAvatarProps = {
  /** Used for accessibility; avatar shows a contact icon, not initials. */
  label: string;
  /** @deprecated No longer affects appearance */
  seed?: string;
  size?: number;
  style?: ViewStyle;
  /** Reserved for future profile photo support */
  photoUrl?: string;
};

function iconSizeForAvatar(size: number): number {
  if (size < 40) {
    return 18;
  }
  if (size < 48) {
    return 20;
  }
  return Math.round(size * 0.44);
}

export function TgAvatar({ label, size = 52, style }: TgAvatarProps) {
  const iconSize = iconSizeForAvatar(size);
  return (
    <View
      style={[
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
        },
        style,
      ]}
      accessibilityLabel={label}
    >
      <User size={iconSize} strokeWidth={1.75} color={colors.textSecondary} />
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
});
