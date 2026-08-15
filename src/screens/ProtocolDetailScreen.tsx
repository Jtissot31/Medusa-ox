/**
 * Détail d’un protocole listé sur Profil → Protocoles.
 * Copy issue du catalogue (SecurityProtocols / DeepAnalysis) — pas d’invention.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Ban, ChevronLeft, ShieldCheck } from '../components/icons/lucide';
import { OxCard, OxScreen, OxText } from '../components/ui';
import { colors, radius, space, typography } from '../constants/theme';
import {
  getProtocolDetail,
  type ProtocolId,
} from '../security/protocolCatalog';

export type ProtocolDetailScreenProps = {
  protocolId: ProtocolId;
  onBack: () => void;
};

export function ProtocolDetailScreen({
  protocolId,
  onBack,
}: ProtocolDetailScreenProps) {
  const detail = getProtocolDetail(protocolId);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.backChip, pressed && styles.pressed]}
          accessibilityLabel="Retour aux protocoles"
        >
          <ChevronLeft size={20} strokeWidth={2} color={colors.primary} />
          <OxText variant="label" cyber>
            Retour
          </OxText>
        </Pressable>
        <Text style={[styles.brand, styles.brandCentered]} numberOfLines={1}>
          Protocole
        </Text>
        <View style={styles.backSpacer} />
      </View>

      <OxScreen contentStyle={styles.scrollContent}>
        <OxCard style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <ShieldCheck size={22} strokeWidth={2} color={colors.primary} />
          </View>
          <OxText variant="title">{detail.title}</OxText>
          <OxText variant="caption" cyber>
            {detail.status}
          </OxText>
        </OxCard>

        <OxCard style={styles.sectionCard}>
          <OxText variant="label">Dans cette app</OxText>
          <OxText variant="body" muted style={styles.bodyText}>
            {detail.whatItDoes}
          </OxText>
        </OxCard>

        <OxCard style={styles.sectionCard}>
          <OxText variant="label">Limites plateforme</OxText>
          <OxText variant="body" muted style={styles.bodyText}>
            {detail.platformLimits}
          </OxText>
        </OxCard>

        <OxCard style={styles.sectionCard}>
          <OxText variant="label">À ne pas confondre</OxText>
          {detail.limitations.map((line, i) => (
            <View
              key={line}
              style={[styles.limitRow, i > 0 && styles.limitDivider]}
            >
              <Ban size={16} strokeWidth={2} color={colors.warning} />
              <OxText variant="caption" muted style={styles.limitText}>
                {line}
              </OxText>
            </View>
          ))}
        </OxCard>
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
  heroCard: {
    gap: space.sm,
    alignItems: 'flex-start',
  },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryMuted,
    borderWidth: 1,
    borderColor: colors.primary + '44',
  },
  sectionCard: {
    gap: space.sm,
  },
  bodyText: {
    lineHeight: 22,
  },
  limitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  limitDivider: {
    marginTop: space.sm,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
  limitText: {
    flex: 1,
    lineHeight: 18,
  },
  pressed: {
    opacity: 0.72,
  },
});
