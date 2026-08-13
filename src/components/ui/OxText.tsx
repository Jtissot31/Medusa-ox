import { Text, type TextProps, type TextStyle } from 'react-native';

import { colors, typography } from '../../constants/theme';

type Variant = 'hero' | 'title' | 'body' | 'caption' | 'label' | 'mono';

const variantStyle: Record<Variant, TextStyle> = {
  hero: {
    fontSize: typography.size.hero,
    fontFamily: typography.fontFamilyHeavy,
    color: colors.text,
    letterSpacing: -0.8,
    lineHeight: 38,
  },
  title: {
    fontSize: typography.size.lg,
    fontFamily: typography.fontFamilyHeavy,
    color: colors.text,
    letterSpacing: -0.4,
    lineHeight: 24,
  },
  body: {
    fontSize: typography.size.md,
    fontFamily: typography.fontFamily,
    color: colors.text,
    lineHeight: typography.lineHeight.md,
  },
  caption: {
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    color: colors.textMuted,
    lineHeight: typography.caption + 4,
  },
  label: {
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
    color: colors.text,
  },
  mono: {
    fontSize: typography.micro,
    fontFamily: typography.fontFamilyMedium,
    color: colors.primary,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
};

export type OxTextProps = TextProps & {
  variant?: Variant;
  muted?: boolean;
  danger?: boolean;
  cyber?: boolean;
};

export function OxText({
  variant = 'body',
  muted,
  danger,
  cyber,
  style,
  ...rest
}: OxTextProps) {
  return (
    <Text
      style={[
        variantStyle[variant],
        muted && { color: colors.textMuted },
        danger && { color: colors.statusDanger },
        cyber && { color: colors.primary },
        style,
      ]}
      {...rest}
    />
  );
}
