import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { Shield } from '../icons/lucide';
import type { VisualProtectionReason } from '../../hooks/useVisualProtection';
import { colors, radius, space, typography } from '../../constants/theme';

export type VisualProtectionOverlayProps = {
  visible: boolean;
  reason: VisualProtectionReason;
  blurOpacity: SharedValue<number>;
};

function warningCopy(reason: VisualProtectionReason): { title: string; body: string } {
  switch (reason) {
    case 'capture':
      return {
        title: 'Capture ou diffusion détectée',
        body: 'L’interface est masquée. Arrêtez l’enregistrement ou la projection pour continuer.',
      };
    case 'motion':
      return {
        title: 'Mouvement brusque',
        body: 'Contenu masqué automatiquement — remettez l’appareil en position stable.',
      };
    case 'proximity':
      return {
        title: 'Obstacle détecté',
        body: 'Variation lumineuse suspecte — contenu masqué par précaution.',
      };
    case 'background':
      return {
        title: 'Application en arrière-plan',
        body: 'Contenu masqué',
      };
    default:
      return {
        title: 'Protection visuelle',
        body: 'Contenu masqué',
      };
  }
}

/**
 * Full-screen security cover driven by Reanimated blurOpacity (UI thread).
 * Web: solid overlay (no native capture events).
 */
export function VisualProtectionOverlay({
  visible,
  reason,
  blurOpacity,
}: VisualProtectionOverlayProps) {
  const anim = useAnimatedStyle(() => ({
    opacity: blurOpacity.value,
  }));

  if (!visible && reason === 'none') {
    return null;
  }

  const copy = warningCopy(reason);
  const showWarning = reason === 'capture' || reason === 'motion' || reason === 'proximity';

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[styles.overlay, anim]}
      accessibilityLabel={copy.title}
      accessibilityViewIsModal
    >
      <View style={styles.card}>
        {showWarning ? (
          <Shield size={28} strokeWidth={2.2} color={colors.statusDanger} />
        ) : null}
        <Text style={styles.brand}>MEDUSA OX</Text>
        <Text style={[styles.title, showWarning && styles.titleDanger]}>{copy.title}</Text>
        <Text style={styles.body}>{copy.body}</Text>
        {Platform.OS === 'web' ? (
          <Text style={styles.meta}>
            Web : détection native de capture indisponible — masquage AppState / manuel uniquement.
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2000,
    paddingHorizontal: space.xl,
  },
  card: {
    backgroundColor: colors.bgModal,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.xl,
    paddingVertical: space.xl,
    alignItems: 'center',
    maxWidth: 360,
    gap: space.sm,
  },
  brand: {
    color: colors.primary,
    fontSize: typography.dashboardGreeting,
    fontFamily: typography.fontFamilyBold,
    letterSpacing: 2,
    marginTop: space.sm,
  },
  title: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
    textAlign: 'center',
  },
  titleDanger: {
    color: colors.statusDanger,
  },
  body: {
    color: colors.textMuted,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
    lineHeight: typography.lineHeight.sm,
  },
  meta: {
    marginTop: space.sm,
    color: colors.textDim,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
});
