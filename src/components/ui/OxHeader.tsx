import type { ReactNode } from 'react';
import { ChevronLeft } from '../icons/lucide';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, space } from '../../constants/theme';

import { OxText } from './OxText';

const BACK_HIT = 40;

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
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <ChevronLeft size={24} strokeWidth={2} color={colors.primary} />
        </Pressable>
      ) : showSide ? (
        <View style={styles.side} />
      ) : null}
      <View style={[styles.center, !showSide && styles.centerFlush]}>
        <OxText variant="title" numberOfLines={1} style={styles.title}>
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
        <View style={styles.side} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: space.md,
  },
  back: {
    width: BACK_HIT,
    height: BACK_HIT,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  side: {
    width: BACK_HIT,
    height: BACK_HIT,
  },
  center: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: space.xs,
  },
  centerFlush: {
    alignItems: 'flex-start',
    paddingHorizontal: 0,
  },
  title: {
    width: '100%',
    textAlign: 'center',
  },
  right: {
    width: BACK_HIT,
    minHeight: BACK_HIT,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
