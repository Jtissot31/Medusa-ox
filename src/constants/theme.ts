/**
 * MEDUSA OX design tokens — sourced from Money coPilot / BudgetTracker
 * (`BudgetTracker/apps/mobile/constants/theme.ts` dark theme).
 *
 * Aesthetic: Dark Premium Minimaliste. Budget dark tokens win over legacy neon/cyber greens.
 */
import { Platform } from 'react-native';

/** Budget Proto DARK.BG / `--background` */
export const DARK_CANVAS = '#070709';

/** Figma glass card (`DARK.CARD`) */
export const CONTAINER_SURFACE = 'rgba(255, 255, 255, 0.055)';

/** Figma `DARK.BORDER` */
export const CONTAINER_BORDER = 'rgba(255, 255, 255, 0.1)';

/** Dashboard dark palette — Budget Proto */
export const dashboardPalette = {
  bg: DARK_CANVAS,
  card: CONTAINER_SURFACE,
  iconBox: 'rgba(255, 255, 255, 0.08)',
  scopeTrack: 'rgba(255, 255, 255, 0.05)',
  scopeActive: 'rgba(255, 255, 255, 0.1)',
  border: CONTAINER_BORDER,
  green: '#22C55E',
  red: '#F87171',
  text: '#FFFFFF',
  subtext: '#6E6E80',
  warning: '#FBBF24',
} as const;

/**
 * Canonical color tokens (budget dark + MEDUSA OX aliases).
 * Prefer semantic names; `bg*` / `accent*` / `status*` kept for existing callers.
 */
export const colors = {
  // —— Budget semantic ——
  background: dashboardPalette.bg,
  screenCanvas: dashboardPalette.bg,
  surface: dashboardPalette.card,
  surfaceElevated: 'rgba(255, 255, 255, 0.08)',
  modalSurface: '#111111',
  modalAction: '#1C1C20',
  input: 'rgba(255, 255, 255, 0.06)',
  border: dashboardPalette.border,
  borderSubtle: 'rgba(255, 255, 255, 0.06)',
  borderStrong: dashboardPalette.border,
  text: dashboardPalette.text,
  textSecondary: '#C8C8D8',
  textMuted: dashboardPalette.subtext,
  textDisabled: dashboardPalette.subtext,
  primary: dashboardPalette.green,
  primaryMuted: 'rgba(34, 197, 94, 0.12)',
  success: dashboardPalette.green,
  successMuted: 'rgba(34, 197, 94, 0.12)',
  danger: dashboardPalette.red,
  dangerMuted: 'rgba(248, 113, 113, 0.13)',
  warning: dashboardPalette.warning,
  warningMuted: 'rgba(251, 191, 36, 0.14)',
  alertStress: '#F97316',
  purple: '#C084FC',
  purpleMuted: 'rgba(192, 132, 252, 0.13)',
  blueMuted: 'rgba(96, 165, 250, 0.18)',
  scopeTrack: 'rgba(255, 255, 255, 0.05)',
  scopeActive: 'rgba(255, 255, 255, 0.1)',
  toggleTrackOff: 'rgba(255, 255, 255, 0.15)',
  toggleTrackOn: 'rgba(34, 197, 94, 0.32)',
  toggleThumb: '#F4F4F5',
  overlay: 'rgba(7, 7, 9, 0.72)',

  // —— MEDUSA OX aliases (call sites) ——
  bgPrimary: dashboardPalette.bg,
  bgSurface: dashboardPalette.card,
  bgInput: 'rgba(255, 255, 255, 0.06)',
  bgElevated: 'rgba(255, 255, 255, 0.08)',
  bgModal: '#111111',
  /** Primary interactive accent — budget green (replaces neon #00FF88). */
  accentCyber: dashboardPalette.green,
  accentCyberDim: 'rgba(34, 197, 94, 0.12)',
  /** Primary CTA / selection — same budget green (replaces indigo #5B67F7). */
  accentShield: dashboardPalette.green,
  accentShieldDim: 'rgba(34, 197, 94, 0.18)',
  textDim: dashboardPalette.subtext,
  statusDanger: dashboardPalette.red,
  statusDangerDim: 'rgba(248, 113, 113, 0.13)',
  statusWarning: dashboardPalette.warning,
  statusSuccess: dashboardPalette.green,
  borderFocus: dashboardPalette.green,

  // —— Chat shell (Telegram layout, solid fills only) ——
  /** Incoming bubble — opaque surface */
  bubbleIn: '#1C1C20',
  /** Outgoing bubble — solid green-tinted (no gradient) */
  bubbleOut: '#163822',
  /** Search / composer field track */
  searchTrack: '#141416',
  /** Tab bar / chrome */
  tabBar: '#0C0C0E',
  /** Date pill on chat timeline */
  datePill: '#1C1C20',
} as const;

/** Spacing scale: 4, 8, 12, 16, 24, 32 (+ hero for screen bottom) */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  hero: 48,
} as const;

/** Alias used across MEDUSA OX components */
export const space = spacing;

/** Global horizontal page padding (budget `PAGE_PADDING_HORIZONTAL`) */
export const PAGE_PADDING_HORIZONTAL = spacing.lg;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  /** Standard card corner (budget dashboard) */
  card: 18,
  xl: 18,
  xxl: 18,
  /** Buttons — budget control radius */
  button: 12,
  /** Inputs / chips */
  input: 12,
  /** Bottom sheets / modals */
  sheet: 20,
  pill: 999,
} as const;

/** Plus Jakarta Sans — Money coPilot UI face */
export const fontFamilies = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
} as const;

export const typography = {
  fontFamily: fontFamilies.regular,
  fontFamilyMedium: fontFamilies.medium,
  fontFamilySemi: fontFamilies.semibold,
  fontFamilyBold: fontFamilies.bold,
  fontFamilyHeavy: fontFamilies.extrabold,
  /** Fallback when fonts are not yet loaded */
  system: Platform.select({
    ios: 'System',
    android: 'sans-serif',
    default: 'System',
  }),
  /** Budget size scale */
  screenTitle: 22,
  title: 22,
  sectionTitle: 20,
  pageTitle: 32,
  body: 16,
  caption: 14,
  meta: 13,
  micro: 12,
  dashboardGreeting: 18,
  heroStat: 24,
  /** MEDUSA OX `OxText` size map (aligned to budget) */
  size: {
    xs: 12,
    sm: 13,
    md: 16,
    lg: 20,
    xl: 22,
    hero: 32,
  },
  lineHeight: {
    sm: 18,
    md: 22,
    lg: 26,
  },
} as const;

export const motion = {
  fast: 160,
  normal: 240,
  slow: 360,
} as const;

export type ColorToken = keyof typeof colors;
export type SpaceToken = keyof typeof space;
export type RadiusToken = keyof typeof radius;
