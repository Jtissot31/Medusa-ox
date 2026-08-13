import * as Haptics from 'expo-haptics';
import { Plus, type LucideIcon } from '../icons/lucide';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, space, typography } from '../../constants/theme';

export type TgFabProps = {
  onPress: () => void;
  accessibilityLabel?: string;
  /** Defaults to Plus (discussions). Pass QrCode / ScanLine for QR flows. */
  Icon?: LucideIcon;
  /** Optional FR label — renders an extended pill FAB (icon + text). */
  label?: string;
  /**
   * Extra space above safe-area bottom. Defaults to `TG_FAB_BOTTOM_OFFSET`
   * (clears floating tab bar). Use a smaller value on full-screen routes
   * without the tab bar.
   */
  bottomOffset?: number;
};

/**
 * Shared default bottom offset so every FAB clears the floating pill tab bar.
 * Effective style: `{ bottom: insets.bottom + TG_FAB_BOTTOM_OFFSET }` (~110–120+).
 */
export const TG_FAB_BOTTOM_OFFSET = 110;

export function TgFab({
  onPress,
  accessibilityLabel = 'Nouvelle discussion',
  Icon = Plus,
  label,
  bottomOffset = TG_FAB_BOTTOM_OFFSET,
}: TgFabProps) {
  const insets = useSafeAreaInsets();
  const bottom = insets.bottom + bottomOffset;
  const a11y = accessibilityLabel ?? label ?? 'Action';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onPress();
      }}
      style={({ pressed }) => [
        label ? styles.fabLabeled : styles.fab,
        { bottom },
        pressed && styles.pressed,
      ]}
    >
      <Icon
        size={label ? 22 : 28}
        strokeWidth={2.5}
        color={colors.bgPrimary}
      />
      {label ? (
        <Text style={styles.fabLabel} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: space.lg,
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  fabLabeled: {
    position: 'absolute',
    right: space.lg,
    height: 52,
    paddingHorizontal: space.md,
    borderRadius: 26,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  fabLabel: {
    color: colors.bgPrimary,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilySemi,
    maxWidth: 160,
  },
  pressed: {
    opacity: 0.9,
  },
});
