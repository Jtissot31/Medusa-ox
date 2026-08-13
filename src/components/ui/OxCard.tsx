import { StyleSheet, View, type ViewProps, type ViewStyle } from 'react-native';

import { colors, radius, space } from '../../constants/theme';

export type OxCardProps = ViewProps & {
  padded?: boolean;
  style?: ViewStyle;
};

export function OxCard({ padded = true, style, children, ...rest }: OxCardProps) {
  return (
    <View style={[styles.card, padded && styles.padded, style]} {...rest}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.bgSurface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  padded: {
    padding: space.lg,
  },
});
