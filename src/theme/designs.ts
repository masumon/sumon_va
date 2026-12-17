// ── SUMONIX AI · Single Unified Nocturne Glass Design System ─────────────────────────────────────
// Owner final instruction (2026-12-17): only Nocturne Glass exists across the entire app.
// Existing DesignId union ('aurora' | 'prime' | 'warm') is mapped cleanly onto Nocturne Glass so
// stored preferences and inner screens never break while rendering 100% Nocturne Glass.
import { darkColors, dimColors, lightColors, type ThemeColors } from './index';

export type DesignId = 'aurora' | 'prime' | 'warm';
export const DESIGN_IDS: DesignId[] = ['aurora', 'prime', 'warm'];
export const DEFAULT_DESIGN: DesignId = 'aurora';

type Mode = 'light' | 'dark' | 'dim';

export function getDesignColors(_id: DesignId, mode: Mode): ThemeColors {
  if (mode === 'dim') return dimColors;
  return mode === 'light' ? lightColors : darkColors;
}

export type Blob = { color: string; alpha: number; cx: string; cy: string; r: string };
export type Shadow = { shadowColor: string; shadowOpacity: number; shadowRadius: number; shadowOffset: { width: number; height: number }; elevation: number };
export type Grad2 = [string, string];

export type DesignTokens = {
  id: DesignId;
  blobs: Blob[];
  baseColor: string;
  radiusCard: number;
  radiusChip: number;
  radiusButton: number;
  radiusHero: number;
  radiusBar: number;
  cardFill: string;
  cardBorder: string;
  shadow: Shadow | null;
  heroShadow: Shadow | null;
  heroGrad: Grad2;
  ctaGrad: Grad2;
  drawerGrad: Grad2;
  barFill: string;
  barBorder: string;
  deepGreen: string;
  deepGreen2: string;
  lime: string;
  limeInk: string;
  onDeep: string;
  tiles: boolean;
};

const sh = (color: string, opacity: number, radius: number, y: number, elevation: number): Shadow => ({
  shadowColor: color,
  shadowOpacity: opacity,
  shadowRadius: radius,
  shadowOffset: { width: 0, height: y },
  elevation,
});

export function getDesignTokens(id: DesignId, mode: Mode): DesignTokens {
  const dark = mode !== 'light';
  const dim = mode === 'dim';
  const colors = getDesignColors(id, mode);
  return {
    id,
    baseColor: colors.background,
    tiles: true,
    blobs: dim
      ? []
      : dark
        ? [
            { color: '#10B981', alpha: 0.22, cx: '12%', cy: '8%', r: '46%' },
            { color: '#F59E0B', alpha: 0.16, cx: '92%', cy: '28%', r: '44%' },
            { color: '#0E7490', alpha: 0.22, cx: '14%', cy: '74%', r: '46%' },
            { color: '#10B981', alpha: 0.15, cx: '88%', cy: '92%', r: '42%' },
          ]
        : [
            { color: '#10B981', alpha: 0.13, cx: '12%', cy: '8%', r: '46%' },
            { color: '#F59E0B', alpha: 0.11, cx: '92%', cy: '28%', r: '44%' },
            { color: '#38BDF8', alpha: 0.13, cx: '14%', cy: '74%', r: '46%' },
          ],
    radiusCard: 18,
    radiusChip: 999,
    radiusButton: 12,
    radiusHero: 22,
    radiusBar: 24,
    cardFill: dark ? 'rgba(17, 27, 41, 0.72)' : 'rgba(255, 255, 255, 0.86)',
    cardBorder: colors.border,
    shadow: dim ? null : sh('#000000', dark ? 0.42 : 0.08, 18, 6, 4),
    heroShadow: dim ? null : sh('#000000', dark ? 0.50 : 0.12, 24, 10, 7),
    heroGrad: dark ? ['#0F1927', '#09101C'] : ['#E6F7F2', '#F8FAFC'],
    ctaGrad: ['#10B981', '#059669'],
    drawerGrad: dark ? ['#09101C', '#060B14'] : ['#FFFFFF', '#EDF5F7'],
    barFill: dark ? 'rgba(9, 16, 28, 0.90)' : 'rgba(255, 255, 255, 0.92)',
    barBorder: colors.border,
    deepGreen: '#09101C',
    deepGreen2: '#0F1927',
    lime: '#10B981',
    limeInk: '#ECFDF5',
    onDeep: '#34D399',
  };
}

export const DESIGN_INFO: { id: DesignId; bn: string; en: string; hintBn: string; hintEn: string; swatch: [string, string, string] }[] = [
  {
    id: 'aurora',
    bn: 'Nocturne Glass',
    en: 'Nocturne Glass',
    hintBn: 'ডার্ক-ফার্স্ট ফ্রস্টেড গ্লাস ও ৪-রঙের Context সুরক্ষা',
    hintEn: 'Dark-first frosted glass & 4-color context isolation',
    swatch: ['#060B14', '#10B981', '#F59E0B'],
  },
];
