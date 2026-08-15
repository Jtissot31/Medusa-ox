import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ComponentType } from 'react';
import type { StyleProp, ViewProps, ViewStyle } from 'react-native';

import {
  Check,
  Crop,
  Mail,
  Minus,
  Plus,
  RefreshCw,
  ScanLine,
  Sparkles,
  Trash,
  X,
  type LucideIcon,
} from '../icons/lucide';
import { colors, radius, space, typography } from '../../constants/theme';

type BlurViewProps = ViewProps & {
  intensity?: number;
  tint?: 'light' | 'dark' | 'default';
  experimentalBlurMethod?: 'none' | 'dimezisBlurView';
  style?: StyleProp<ViewStyle>;
};

/**
 * Lazy / optional blur: top-level `import { BlurView } from 'expo-blur'`
 * crashes when the native binary lacks ExpoBlurView (stale dev client).
 */
function loadBlurView(): ComponentType<BlurViewProps> | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-blur') as { BlurView: ComponentType<BlurViewProps> };
    return mod.BlurView;
  } catch {
    return null;
  }
}

const NativeBlurView = loadBlurView();

export type LiquidGlassToolbarMode = 'default' | 'crop';

export type LiquidGlassToolbarProps = {
  bottomInset: number;
  mode?: LiquidGlassToolbarMode;
  /** True when metadata residue count is 0 — Nettoyer shows Propre. */
  clean: boolean;
  cleaning?: boolean;
  sharing?: boolean;
  onAnalyser: () => void;
  onNettoyer: () => void;
  onPartager: () => void;
  onModifier: () => void;
  onSupprimer: () => void;
  /** Crop-mode actions (required when mode === 'crop'). */
  cropBusy?: boolean;
  onCropCancel?: () => void;
  onCropZoomOut?: () => void;
  onCropZoomIn?: () => void;
  onCropReset?: () => void;
  onCropConfirm?: () => void;
};

type ToolDef = {
  id: string;
  label: string;
  Icon: LucideIcon;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  tint?: string;
};

/**
 * Bottom liquid-glass toolbar for the vault fullscreen viewer
 * (blur + translucent pill, icon + short French label).
 * `mode: 'crop'` swaps tools for free-crop controls.
 */
export function LiquidGlassToolbar({
  bottomInset,
  mode = 'default',
  clean,
  cleaning = false,
  sharing = false,
  onAnalyser,
  onNettoyer,
  onPartager,
  onModifier,
  onSupprimer,
  cropBusy = false,
  onCropCancel,
  onCropZoomOut,
  onCropZoomIn,
  onCropReset,
  onCropConfirm,
}: LiquidGlassToolbarProps) {
  const tools: ToolDef[] =
    mode === 'crop'
      ? [
          {
            id: 'crop-cancel',
            label: 'Annuler',
            Icon: X,
            onPress: () => onCropCancel?.(),
            disabled: cropBusy,
          },
          {
            id: 'crop-ratio',
            label: 'Ratio libre',
            Icon: Crop,
            onPress: () => undefined,
            disabled: true,
            tint: colors.primary,
          },
          {
            id: 'crop-zoom-out',
            label: 'Zoom −',
            Icon: Minus,
            onPress: () => onCropZoomOut?.(),
            disabled: cropBusy,
          },
          {
            id: 'crop-zoom-in',
            label: 'Zoom +',
            Icon: Plus,
            onPress: () => onCropZoomIn?.(),
            disabled: cropBusy,
          },
          {
            id: 'crop-reset',
            label: 'Réinit.',
            Icon: RefreshCw,
            onPress: () => onCropReset?.(),
            disabled: cropBusy,
          },
          {
            id: 'crop-confirm',
            label: 'Valider',
            Icon: Check,
            onPress: () => onCropConfirm?.(),
            disabled: cropBusy,
            tint: colors.success,
          },
        ]
      : [
          {
            id: 'analyser',
            label: 'Analyser',
            Icon: ScanLine,
            onPress: onAnalyser,
          },
          {
            id: 'nettoyer',
            label: clean ? 'Propre' : 'Nettoyer',
            Icon: clean ? Check : Sparkles,
            onPress: onNettoyer,
            disabled: clean || cleaning,
            tint: clean ? colors.success : undefined,
          },
          {
            id: 'modifier',
            label: 'Modifier',
            Icon: Crop,
            onPress: onModifier,
          },
          {
            id: 'partager',
            label: 'Partager',
            Icon: Mail,
            onPress: onPartager,
            disabled: sharing,
          },
          {
            id: 'supprimer',
            label: 'Supprimer',
            Icon: Trash,
            onPress: onSupprimer,
            danger: true,
          },
        ];

  const bottomPad = Math.max(bottomInset, space.sm) + space.sm;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { paddingBottom: bottomPad }]}
    >
      <View style={styles.pillClip}>
        {NativeBlurView ? (
          <NativeBlurView
            intensity={Platform.OS === 'ios' ? 55 : 40}
            tint="dark"
            experimentalBlurMethod={
              Platform.OS === 'android' ? 'dimezisBlurView' : undefined
            }
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.blurFallback]} />
        )}
        <View style={styles.pillOverlay} />
        <View style={styles.row}>
          {tools.map((tool) => {
            const Icon = tool.Icon;
            const tint = tool.danger
              ? colors.danger
              : tool.tint ?? colors.text;
            return (
              <Pressable
                key={tool.id}
                onPress={tool.onPress}
                disabled={tool.disabled}
                style={({ pressed }) => [
                  styles.item,
                  pressed && !tool.disabled && styles.itemPressed,
                  tool.disabled &&
                    tool.id !== 'crop-ratio' &&
                    styles.itemDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel={tool.label}
                accessibilityState={{ disabled: tool.disabled === true }}
              >
                <Icon size={18} strokeWidth={2} color={tint} />
                <Text
                  style={[
                    styles.label,
                    tool.danger && styles.labelDanger,
                    tool.tint ? { color: tool.tint } : null,
                  ]}
                  numberOfLines={1}
                >
                  {tool.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 12,
    paddingHorizontal: space.md,
  },
  pillClip: {
    borderRadius: radius.xl,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor:
      Platform.OS === 'web'
        ? 'rgba(12, 12, 14, 0.72)'
        : 'rgba(12, 12, 14, 0.28)',
    ...(Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
        } as object)
      : null),
  },
  blurFallback: {
    backgroundColor: 'rgba(12, 12, 14, 0.72)',
  },
  pillOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: 14,
  },
  itemPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  itemDisabled: {
    opacity: 0.55,
  },
  label: {
    color: colors.text,
    fontSize: 9,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
    maxWidth: '100%',
  },
  labelDanger: {
    color: colors.danger,
  },
});
