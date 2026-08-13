import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, typography } from '../../constants/theme';

export type TgDatePillProps = {
  label: string;
};

export function TgDatePill({ label }: TgDatePillProps) {
  return (
    <View style={styles.wrap}>
      <View style={styles.pill}>
        <Text selectable={false} style={styles.text}>
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    marginVertical: space.sm,
  },
  pill: {
    backgroundColor: colors.datePill,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  text: {
    color: colors.textSecondary,
    fontSize: typography.micro,
    fontFamily: typography.fontFamilyMedium,
  },
});
