import { StyleSheet, View } from 'react-native';

import { colors, space } from '../../constants/theme';

import { OxText } from './OxText';

export type OxStatusDotProps = {
  ok: boolean;
  label: string;
  detail: string;
  warn?: boolean;
};

export function OxStatusDot({ ok, label, detail, warn }: OxStatusDotProps) {
  const color = warn
    ? colors.statusWarning
    : ok
      ? colors.primary
      : colors.textMuted;
  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <View style={styles.text}>
        <OxText variant="label">{label}</OxText>
        <OxText variant="caption">{detail}</OxText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 5,
  },
  text: {
    flex: 1,
    gap: 2,
  },
});
