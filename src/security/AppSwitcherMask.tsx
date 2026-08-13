import { Platform, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, typography } from '../constants/theme';

type Props = {
  visible: boolean;
};

/** JS privacy cover when the app backgrounds. Native iOS blur is also enabled. */
export function AppSwitcherMask({ visible }: Props) {
  if (Platform.OS === 'web' || !visible) {
    return null;
  }

  return (
    <View style={styles.overlay} pointerEvents="auto" accessibilityLabel="Écran masqué">
      <View style={styles.card}>
        <Text style={styles.brand}>MEDUSA OX</Text>
        <Text style={styles.hint}>Contenu masqué</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  card: {
    backgroundColor: colors.bgModal,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.xl + 4,
    paddingVertical: space.xl - 2,
  },
  brand: {
    color: colors.primary,
    fontSize: typography.dashboardGreeting,
    fontFamily: typography.fontFamilyBold,
    letterSpacing: 2,
    textAlign: 'center',
  },
  hint: {
    color: colors.textMuted,
    marginTop: space.sm,
    textAlign: 'center',
    fontFamily: typography.fontFamily,
    fontSize: typography.caption,
  },
});
