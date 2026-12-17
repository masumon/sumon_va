// ── SUMONIX AI · Master Nocturne Glass Design System (1:1 HTML Source of Truth) ─────────────────────
// Dark-first (#060B14 / #0A1522 / #07191A) + Light Preview (#EDF5F7 / #FFFFFF).
// 4-Color Context Isolation: Emerald (#10B981 Personal/Sylheti), Ocean (#38BDF8 Family/Vault),
// Amber Gold (#F59E0B ABO ENTERPRISE), Crimson (#F87171 P1 Urgent/Blocked).
// One clean sans face everywhere (owner 2026-12-17: "ফন্ট আরোও প্রফেশনাল"): Hind Siliguri, titles in its bold weights.

export const brand = {
  deepGreen: '#09101C',
  green2: '#0A1522',
  deepest: '#060B14',
  lime: '#10B981',
  limeInk: '#ECFDF5',
  mint: 'rgba(16, 185, 129, 0.14)',
  blue: 'rgba(14, 58, 77, 0.48)',
  peach: 'rgba(245, 158, 11, 0.14)',
  lavender: 'rgba(56, 189, 248, 0.16)',
  pink: 'rgba(220, 83, 83, 0.15)',
  yellow: 'rgba(245, 158, 11, 0.18)',
} as const;

export const fonts = {
  regular: 'HindSiliguri_400Regular',
  medium: 'HindSiliguri_500Medium',
  semibold: 'HindSiliguri_600SemiBold',
  bold: 'HindSiliguri_700Bold',
  displayMedium: 'HindSiliguri_600SemiBold',
  displaySemibold: 'HindSiliguri_600SemiBold',
  displayBold: 'HindSiliguri_700Bold',
  displayExtraBold: 'HindSiliguri_700Bold',
  numRegular: 'HindSiliguri_400Regular',
  numMedium: 'HindSiliguri_500Medium',
  numSemibold: 'HindSiliguri_600SemiBold',
  numBold: 'HindSiliguri_700Bold',
} as const;

export const darkColors = {
  background: '#060B14',
  surface: '#111B29',
  surfaceMuted: '#0A1522',
  surfaceSunken: '#040810',
  primary: '#10B981',
  primaryPressed: '#059669',
  primaryTint: 'rgba(16, 185, 129, 0.14)',
  onPrimary: '#ECFDF5',
  accent: '#34D399',
  textPrimary: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  border: 'rgba(148, 163, 184, 0.20)',
  borderStrong: 'rgba(16, 185, 129, 0.38)',
  success: '#34D399',
  warning: '#FBBF24',
  danger: '#F87171',
  info: '#38BDF8',
  overlay: 'rgba(4, 8, 16, 0.62)',
} as const;

export const lightColors = {
  background: '#EDF5F7',
  surface: '#FFFFFF',
  surfaceMuted: '#F4F9FC',
  surfaceSunken: '#DCEAEF',
  primary: '#10B981',
  primaryPressed: '#059669',
  primaryTint: 'rgba(16, 185, 129, 0.14)',
  onPrimary: '#FFFFFF',
  accent: '#059669',
  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
  border: 'rgba(15, 157, 138, 0.22)',
  borderStrong: 'rgba(16, 185, 129, 0.38)',
  success: '#059669',
  warning: '#D97706',
  danger: '#DC2626',
  info: '#0284C7',
  overlay: 'rgba(15, 23, 42, 0.50)',
} as const;

export const dimColors = {
  background: '#040810',
  surface: '#0B1421',
  surfaceMuted: '#09101C',
  surfaceSunken: '#02050A',
  primary: '#10B981',
  primaryPressed: '#059669',
  primaryTint: 'rgba(16, 185, 129, 0.12)',
  onPrimary: '#ECFDF5',
  accent: '#34D399',
  textPrimary: '#E2E8F0',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  border: 'rgba(148, 163, 184, 0.16)',
  borderStrong: 'rgba(16, 185, 129, 0.30)',
  success: '#34D399',
  warning: '#F59E0B',
  danger: '#F87171',
  info: '#38BDF8',
  overlay: 'rgba(0, 0, 0, 0.76)',
} as const;

export type ThemeColors = { [K in keyof typeof lightColors]: string };
export type AppThemeMode = 'light' | 'dark' | 'dim';
export function getThemeColors(mode: AppThemeMode): ThemeColors {
  return mode === 'light' ? lightColors : mode === 'dim' ? dimColors : darkColors;
}

// 4px/8px Nocturne Spacing Scale
export const spacing = { xxs: 4, xs: 4, sm: 8, smd: 12, md: 16, mdPlus: 20, lg: 24, xl: 32, lgPlus: 40, xxl: 48 } as const;
export const layout = {
  compactHorizontal: 13,
  regularHorizontal: 20,
  contentMaxWidth: 760,
  expandedNavWidth: 104,
  compactNavHeight: 62,
  minTouchTarget: 44,
  iconButtonSize: 34,
  snackbarMaxWidth: 680,
  dialogMaxWidth: 520,
  readableMaxWidth: 420,
  feedbackZIndex: 950,
} as const;
export const breakpoints = { compactWindow: 600, mediumWindow: 840, expandedNavigation: 840, wideContent: 900, largeWindow: 1200 } as const;
export type WindowSizeClass = 'compact' | 'medium' | 'expanded';
export function getWindowSizeClass(width: number): WindowSizeClass {
  return width < breakpoints.compactWindow ? 'compact' : width < breakpoints.mediumWindow ? 'medium' : 'expanded';
}

// Handbook §04 Typography Hierarchy:
// Noto Serif Bengali for H1 / H2 / Card Titles · Hind Siliguri for Body / Buttons / Tabs / Badges (never Serif on Eyebrow/Badge!)
export const typography = {
  label: { fontSize: 12, lineHeight: 16, letterSpacing: 0.2, fontFamily: fonts.bold },
  caption: { fontSize: 11, lineHeight: 15, fontFamily: fonts.semibold },
  section: { fontSize: 10.5, lineHeight: 14, letterSpacing: 0.8, fontFamily: fonts.bold },
  meta: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.semibold },
  input: { fontSize: 13.5, lineHeight: 20, fontFamily: fonts.medium },
  bodySmall: { fontSize: 12.2, lineHeight: 18, fontFamily: fonts.medium },
  body: { fontSize: 13, lineHeight: 20, fontFamily: fonts.medium },
  callout: { fontSize: 13.5, lineHeight: 20, fontFamily: fonts.semibold },
  cardTitle: { fontSize: 14.5, lineHeight: 19, fontFamily: fonts.displayBold },
  heading: { fontSize: 17.5, lineHeight: 23, fontFamily: fonts.displayBold },
  dialogTitle: { fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold },
  title: { fontSize: 20, lineHeight: 26, fontFamily: fonts.displayExtraBold },
  titleLarge: { fontSize: 22, lineHeight: 29, fontFamily: fonts.displayExtraBold },
  display: { fontSize: 24, lineHeight: 31, fontFamily: fonts.displayExtraBold },
  numeric: { fontSize: 14, lineHeight: 19, fontFamily: fonts.bold },
} as const;

export const radius = { xs: 8, sm: 10, md: 12, lg: 16, xl: 18, xxl: 22, pill: 999, chip: 999, button: 12, card: 18, dialog: 24, sheet: 24 } as const;
export const control = { inputHeight: 42, buttonHeight: 40, rowMinHeight: 54, iconSize: 19, iconButtonSize: 34, smallIconContainer: 38, listIconContainer: 38, searchHeight: 42, textareaMinHeight: 140, titleIconSize: 38, previewCloseSize: 34, chipHeight: 34, heroBadge: 68 } as const;
export const icon = { xs: 15, sm: 17, md: 19, lg: 24, xl: 34 } as const;
export const opacity = { disabled: 0.45, pressed: 0.94, muted: 0.68, overlay: 0.56 } as const;
export const border = { thin: 1, medium: 1.5 } as const;
export const motion = { fast: 150, standard: 220, slow: 320 } as const;

export const elevation = {
  soft: { shadowColor: '#000000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  card: { shadowColor: '#000000', shadowOpacity: 0.36, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  raised: { shadowColor: '#10B981', shadowOpacity: 0.28, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  floating: { shadowColor: '#000000', shadowOpacity: 0.48, shadowRadius: 26, shadowOffset: { width: 0, height: 12 }, elevation: 10 },
} as const;

export const lightAccents = {
  green: { base: '#10B981', soft: 'rgba(16, 185, 129, 0.14)', on: '#059669', border: 'rgba(16, 185, 129, 0.38)' },
  blue: { base: '#0284C7', soft: 'rgba(14, 116, 144, 0.12)', on: '#0369A1', border: 'rgba(56, 189, 248, 0.36)' },
  orange: { base: '#F59E0B', soft: 'rgba(245, 158, 11, 0.14)', on: '#B45309', border: 'rgba(245, 158, 11, 0.38)' },
  yellow: { base: '#D97706', soft: 'rgba(245, 158, 11, 0.14)', on: '#92400E', border: 'rgba(245, 158, 11, 0.34)' },
  red: { base: '#DC2626', soft: 'rgba(220, 83, 83, 0.14)', on: '#B91C1C', border: 'rgba(248, 113, 113, 0.38)' },
  purple: { base: '#0E7490', soft: 'rgba(14, 116, 144, 0.14)', on: '#0369A1', border: 'rgba(56, 189, 248, 0.34)' },
} as const;

export const darkAccents = {
  green: { base: '#10B981', soft: 'rgba(16, 185, 129, 0.14)', on: '#34D399', border: 'rgba(16, 185, 129, 0.38)' },
  blue: { base: '#38BDF8', soft: 'rgba(14, 58, 77, 0.48)', on: '#7DD3FC', border: 'rgba(56, 189, 248, 0.34)' },
  orange: { base: '#F59E0B', soft: 'rgba(245, 158, 11, 0.14)', on: '#FBBF24', border: 'rgba(245, 158, 11, 0.38)' },
  yellow: { base: '#FBBF24', soft: 'rgba(245, 158, 11, 0.14)', on: '#FDE68A', border: 'rgba(245, 158, 11, 0.38)' },
  red: { base: '#F87171', soft: 'rgba(220, 83, 83, 0.15)', on: '#FCA5A5', border: 'rgba(248, 113, 113, 0.38)' },
  purple: { base: '#38BDF8', soft: 'rgba(14, 58, 77, 0.48)', on: '#BAE6FD', border: 'rgba(56, 189, 248, 0.34)' },
} as const;

export type AccentName = keyof typeof lightAccents;
export type AccentRole = { base: string; soft: string; on: string; border: string };
export type ThemeAccents = typeof lightAccents | typeof darkAccents;
export const dimAccents = darkAccents;
export function getThemeAccents(mode: AppThemeMode): ThemeAccents {
  return mode === 'light' ? lightAccents : darkAccents;
}

export type GlassTokens = {
  tint: 'light' | 'dark';
  intensity: number;
  scrim: string;
  navScrim: string;
  navSolid: string;
  dialog: string;
  border: string;
  highlight: string;
};
export const lightGlass: GlassTokens = {
  tint: 'light',
  intensity: 24,
  scrim: 'rgba(255, 255, 255, 0.78)',
  navScrim: 'rgba(255, 255, 255, 0.90)',
  navSolid: '#FFFFFF',
  dialog: 'rgba(255, 255, 255, 0.94)',
  border: 'rgba(15, 157, 138, 0.22)',
  highlight: 'rgba(255, 255, 255, 0.92)',
};
export const darkGlass: GlassTokens = {
  tint: 'dark',
  intensity: 26,
  scrim: 'rgba(17, 27, 41, 0.68)',
  navScrim: 'rgba(9, 16, 28, 0.88)',
  navSolid: '#09101C',
  dialog: 'rgba(9, 16, 28, 0.94)',
  border: 'rgba(148, 163, 184, 0.20)',
  highlight: 'rgba(255, 255, 255, 0.11)',
};
export function getGlassTokens(mode: AppThemeMode): GlassTokens {
  return mode === 'light' ? lightGlass : darkGlass;
}

export const gradients = {
  brand: ['#10B981', '#059669'],
  heroBrand: ['#0A1522', '#060B14', '#07191A'],
  hero: ['#EDF5F7', '#F1F5FF'],
  sky: ['rgba(14, 58, 77, 0.54)', 'rgba(11, 20, 33, 0.74)'],
  warmth: ['rgba(245, 158, 11, 0.18)', 'rgba(17, 27, 41, 0.72)'],
  surfaceLight: ['#FFFFFF', '#F4F9FC'],
  surfaceDark: ['#142030', '#0B1421'],
} as const;
export type GradientName = keyof typeof gradients;

export type PriorityToken = 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
export type MemoryKindToken = 'NOTE' | 'FACT' | 'PREFERENCE' | 'EVENT' | 'REFLECTION';
export function priorityColor(colors: ThemeColors, priority: PriorityToken): string {
  return priority === 'URGENT' ? colors.danger : priority === 'HIGH' ? colors.warning : priority === 'LOW' ? colors.textMuted : colors.primary;
}
export function priorityAccentName(priority: PriorityToken): AccentName {
  return priority === 'URGENT' ? 'red' : priority === 'HIGH' ? 'orange' : priority === 'MEDIUM' ? 'blue' : 'green';
}
export function memoryKindAccentName(kind: MemoryKindToken): AccentName {
  return kind === 'FACT' ? 'blue' : kind === 'PREFERENCE' ? 'purple' : kind === 'EVENT' ? 'orange' : kind === 'REFLECTION' ? 'yellow' : 'green';
}
export type MemoryKindIcon = 'note-text-outline' | 'lightbulb-on-outline' | 'heart-outline' | 'calendar-star' | 'thought-bubble-outline' | 'bookmark-outline';
export function memoryKindIcon(kind: MemoryKindToken | null | undefined): MemoryKindIcon {
  switch (kind) {
    case 'FACT': return 'lightbulb-on-outline';
    case 'PREFERENCE': return 'heart-outline';
    case 'EVENT': return 'calendar-star';
    case 'REFLECTION': return 'thought-bubble-outline';
    case 'NOTE': return 'note-text-outline';
    default: return 'bookmark-outline';
  }
}
