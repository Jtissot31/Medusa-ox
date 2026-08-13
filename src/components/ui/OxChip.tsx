import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet } from 'react-native';

import { colors, radius, space, typography } from '../../constants/theme';

import { OxText } from './OxText';

export type OxChipProps = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  danger?: boolean;
};

export function OxChip({ label, selected, onPress, danger }: OxChipProps) {
  return (
    <Pressable
      disabled={!onPress}
      onPress={() => {
        void Haptics.selectionAsync();
        onPress?.();
      }}
      style={[
        styles.chip,
        selected && styles.chipOn,
        danger && selected && styles.chipDanger,
      ]}
    >
      <OxText
        variant="label"
        style={[
          styles.label,
          selected && styles.labelOn,
          danger && selected && { color: colors.statusDanger },
        ]}
      >
        {label}
      </OxText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.bgInput,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryMuted,
  },
  chipDanger: {
    borderColor: colors.statusDanger,
    backgroundColor: colors.statusDangerDim,
  },
  label: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  labelOn: {
    color: colors.primary,
  },
});
