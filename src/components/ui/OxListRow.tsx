import { ChevronRight } from '../icons/lucide';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, space, typography } from '../../constants/theme';

import { OxText } from './OxText';

export type OxListRowProps = {
  title: string;
  meta?: string;
  badge?: string;
  onPress?: () => void;
  danger?: boolean;
};

export function OxListRow({ title, meta, badge, onPress, danger }: OxListRowProps) {
  const content = (
    <View style={styles.inner}>
      <View style={styles.text}>
        <OxText variant="label" danger={danger} numberOfLines={1}>
          {title}
        </OxText>
        {meta ? (
          <OxText variant="caption" numberOfLines={1}>
            {meta}
          </OxText>
        ) : null}
      </View>
      {badge ? (
        <OxText variant="mono" style={styles.badge}>
          {badge}
        </OxText>
      ) : null}
      {onPress ? (
        <ChevronRight size={20} strokeWidth={2} color={colors.textMuted} />
      ) : null}
    </View>
  );

  if (!onPress) {
    return <View style={styles.row}>{content}</View>;
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    backgroundColor: colors.bgSurface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  text: {
    flex: 1,
    gap: space.xs,
  },
  badge: {
    fontSize: typography.micro - 1,
  },
  pressed: {
    opacity: 0.88,
    borderColor: colors.primary,
    backgroundColor: colors.surfaceElevated,
  },
});
