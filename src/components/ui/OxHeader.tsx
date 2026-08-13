import type { ReactNode } from 'react';
import { ChevronLeft } from '../icons/lucide';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, space } from '../../constants/theme';

import { OxText } from './OxText';

export type OxHeaderProps = {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
};

export function OxHeader({ title, subtitle, onBack, right }: OxHeaderProps) {
  const showSide = Boolean(onBack || right);
  return (
    <View style={styles.row}>
      {onBack ? (
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <View style={styles.backInner}>
            <ChevronLeft size={20} strokeWidth={2} color={colors.primary} />
            <OxText variant="label" cyber>
              Retour
            </OxText>
          </View>
        </Pressable>
      ) : showSide ? (
        <View style={styles.backSpacer} />
      ) : null}
      <View style={[styles.center, !showSide && styles.centerFlush]}>
        <OxText variant="title" numberOfLines={1}>
          {title}
        </OxText>
        {subtitle ? (
          <OxText variant="caption" numberOfLines={1}>
            {subtitle}
          </OxText>
        ) : null}
      </View>
      {right ? (
        <View style={styles.right}>{right}</View>
      ) : showSide ? (
        <View style={styles.backSpacer} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginBottom: space.md,
  },
  back: {
    minWidth: 72,
  },
  backInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  backSpacer: {
    minWidth: 72,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  centerFlush: {
    alignItems: 'flex-start',
  },
  right: {
    minWidth: 72,
    alignItems: 'flex-end',
  },
  pressed: {
    opacity: 0.7,
  },
});
