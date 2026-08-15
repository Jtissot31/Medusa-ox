/**
 * Alias OX- — copy, QR, Ghost Mode, regenerate, delete.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AliasSettingsCard } from '../components/AliasSettingsCard';
import { ChevronLeft } from '../components/icons/lucide';
import { OxScreen, OxText } from '../components/ui';
import type { IdentityKeypair } from '../crypto';
import { colors, space, typography } from '../constants/theme';

export type AliasSettingsScreenProps = {
  identity: IdentityKeypair;
  onBack: () => void;
};

export function AliasSettingsScreen({
  identity,
  onBack,
}: AliasSettingsScreenProps) {
  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.backChip, pressed && styles.pressed]}
          accessibilityLabel="Retour"
        >
          <ChevronLeft size={20} strokeWidth={2} color={colors.primary} />
          <OxText variant="label" cyber>
            Retour
          </OxText>
        </Pressable>
        <Text style={[styles.brand, styles.brandCentered]} numberOfLines={1}>
          Alias OX-
        </Text>
        <View style={styles.backSpacer} />
      </View>

      <OxScreen contentStyle={styles.scrollContent}>
        <AliasSettingsCard identity={identity} />
      </OxScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.sm,
  },
  backChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 72,
  },
  backSpacer: {
    minWidth: 72,
  },
  brand: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  brandCentered: {
    flex: 1,
    textAlign: 'center',
  },
  scrollContent: {
    paddingTop: space.xs,
    gap: space.md,
  },
  pressed: {
    opacity: 0.72,
  },
});
