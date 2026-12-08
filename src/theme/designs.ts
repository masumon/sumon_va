// ── Sumon VA · three design themes ───────────────────────────────────────────────────────────────
// A "সবুজ সতেজ" (the owner-approved demo look, 2026-12-09 — the default) · B "প্রিমিয়াম" ·
// C "রঙিন উষ্ণ" (the two older looks, kept for anyone who already chose one).
// Each design has a light and a dark palette; the existing low-light "dim" mode stays as it was for every design.
// Everything here is visual: no screen logic reads these values except to paint itself.
// Text colours follow meaning in every design: ink = normal, danger = red, warning = amber (a pure yellow is unreadable on
// light backgrounds), success = green, info = blue, primary = the design's action colour.
import { dimColors, type ThemeColors } from './index';

export type DesignId = 'aurora' | 'prime' | 'warm';
export const DESIGN_IDS: DesignId[] = ['aurora', 'prime', 'warm'];
export const DEFAULT_DESIGN: DesignId = 'aurora';

type Mode = 'light' | 'dark' | 'dim';

const lightA: ThemeColors = { background: '#EEF3EC', surface: '#FFFFFF', surfaceMuted: '#F6F9F3', surfaceSunken: '#E3EADF', primary: '#073B2E', primaryPressed: '#052E25', primaryTint: '#DDF2DF', onPrimary: '#FFFFFF', accent: '#3E6B0F', textPrimary: '#10231C', textSecondary: '#3D4F45', textMuted: '#5C6B61', border: '#E3EADF', borderStrong: '#C4D3BE', success: '#177245', warning: '#96600A', danger: '#C93B3B', info: '#2563B8', overlay: 'rgba(5, 35, 27, 0.5)' };
const darkA: ThemeColors = { background: '#0C1A15', surface: '#16261F', surfaceMuted: '#1B2F26', surfaceSunken: '#0A1511', primary: '#C8F169', primaryPressed: '#A9DC55', primaryTint: '#1D3D2C', onPrimary: '#173D08', accent: '#C8F169', textPrimary: '#EEF6EC', textSecondary: '#C9DCCB', textMuted: '#A7B8AB', border: '#284035', borderStrong: '#3D5A49', success: '#6FD598', warning: '#F2C14E', danger: '#FF9A9A', info: '#8FC1F5', overlay: 'rgba(0, 0, 0, 0.66)' };

const lightB: ThemeColors = { background: '#F1F5F9', surface: '#FFFFFF', surfaceMuted: '#E2E8F0', surfaceSunken: '#CBD5E1', primary: '#0F766E', primaryPressed: '#115E59', primaryTint: '#CCFBF1', onPrimary: '#FFFFFF', accent: '#0284C7', textPrimary: '#0F172A', textSecondary: '#334155', textMuted: '#475569', border: '#E2E8F0', borderStrong: '#CBD5E1', success: '#15803D', warning: '#B45309', danger: '#DC2626', info: '#0284C7', overlay: 'rgba(15, 23, 42, 0.55)' };
const darkB: ThemeColors = { background: '#0B1120', surface: '#131C31', surfaceMuted: '#1E293B', surfaceSunken: '#090E1A', primary: '#2DD4BF', primaryPressed: '#14B8A6', primaryTint: '#134E4A', onPrimary: '#042F2E', accent: '#38BDF8', textPrimary: '#F8FAFC', textSecondary: '#CBD5E1', textMuted: '#94A3B8', border: '#1E293B', borderStrong: '#334155', success: '#4ADE80', warning: '#FBBF24', danger: '#F87171', info: '#38BDF8', overlay: 'rgba(0, 0, 0, 0.7)' };

const lightC: ThemeColors = { background: '#FFF7ED', surface: '#FFFFFF', surfaceMuted: '#FFEDD5', surfaceSunken: '#FDE3C3', primary: '#C2410C', primaryPressed: '#9A3412', primaryTint: '#FFEDD5', onPrimary: '#FFFFFF', accent: '#DB2777', textPrimary: '#1F2937', textSecondary: '#44403C', textMuted: '#57534E', border: '#F1E4D3', borderStrong: '#E5CDB0', success: '#15803D', warning: '#B45309', danger: '#B91C1C', info: '#1D4ED8', overlay: 'rgba(31, 24, 18, 0.5)' };
const darkC: ThemeColors = { background: '#1C1410', surface: '#2A1D16', surfaceMuted: '#36261D', surfaceSunken: '#150F0B', primary: '#FB923C', primaryPressed: '#F97316', primaryTint: '#3D2A1D', onPrimary: '#2A1205', accent: '#F472B6', textPrimary: '#FFF7ED', textSecondary: '#E7D5C4', textMuted: '#B8A594', border: '#4A3527', borderStrong: '#634632', success: '#86EFAC', warning: '#FCD34D', danger: '#FCA5A5', info: '#93C5FD', overlay: 'rgba(0, 0, 0, 0.7)' };

const PALETTES: Record<DesignId, { light: ThemeColors; dark: ThemeColors }> = {
  aurora: { light: lightA, dark: darkA },
  prime: { light: lightB, dark: darkB },
  warm: { light: lightC, dark: darkC },
};

export function getDesignColors(id: DesignId, mode: Mode): ThemeColors {
  if (mode === 'dim') return dimColors;
  return PALETTES[id][mode];
}

export type Blob = { color: string; alpha: number; cx: string; cy: string; r: string };
export type Shadow = { shadowColor: string; shadowOpacity: number; shadowRadius: number; shadowOffset: { width: number; height: number }; elevation: number };
export type Grad2 = [string, string];

/** What a design adds on top of the colours: corner sizes, translucent card fill, shadow, gradients and the background art. */
export type DesignTokens = {
  id: DesignId;
  blobs: Blob[];
  baseColor: string;
  radiusCard: number; radiusChip: number; radiusButton: number; radiusHero: number; radiusBar: number;
  cardFill: string; cardBorder: string; shadow: Shadow | null; heroShadow: Shadow | null;
  heroGrad: Grad2; ctaGrad: Grad2; drawerGrad: Grad2;
  barFill: string; barBorder: string;
  /** Fixed deep-green surface (hero / bottom bar / voice) and the lime that sits on it. These do
   *  not flip in dark mode — in the demo the bar and hero stay deep green at night too. */
  deepGreen: string; deepGreen2: string; lime: string; limeInk: string; onDeep: string;
  /** Tinted, coloured icon tiles (drawer, lists) instead of plain outline icons. */
  tiles: boolean;
};

const sh = (color: string, opacity: number, radius: number, y: number, elevation: number): Shadow => ({ shadowColor: color, shadowOpacity: opacity, shadowRadius: radius, shadowOffset: { width: 0, height: y }, elevation });

export function getDesignTokens(id: DesignId, mode: Mode): DesignTokens {
  const dark = mode !== 'light';
  const dim = mode === 'dim';
  const colors = getDesignColors(id, mode);
  const base = {
    id, baseColor: colors.background,
    // low-light mode stays calm: no background art, no coloured glow
    blobs: [] as Blob[], tiles: true,
  };
  if (id === 'aurora') {
    return {
      ...base,
      blobs: dim ? [] : dark
        ? [{ color: '#C8F169', alpha: 0.07, cx: '12%', cy: '2%', r: '55%' }, { color: '#07503C', alpha: 0.35, cx: '96%', cy: '30%', r: '50%' }]
        : [{ color: '#C8F169', alpha: 0.12, cx: '12%', cy: '2%', r: '55%' }, { color: '#DDF2DF', alpha: 0.5, cx: '96%', cy: '30%', r: '50%' }],
      radiusCard: 28, radiusChip: 999, radiusButton: 999, radiusHero: 32, radiusBar: 32,
      cardFill: dim ? colors.surface : colors.surface,
      cardBorder: colors.border,
      shadow: dim ? null : sh('#073B2E', dark ? 0.35 : 0.09, 15, 5, 3),
      heroShadow: dim ? null : sh('#073B2E', 0.3, 22, 10, 7),
      heroGrad: ['#07503C', '#052E25'], ctaGrad: dark ? ['#C8F169', '#A9DC55'] : ['#07503C', '#052E25'], drawerGrad: ['#07503C', '#052E25'],
      barFill: '#073B2E', barBorder: 'rgba(200,241,105,0.16)',
      deepGreen: '#073B2E', deepGreen2: '#07503C', lime: '#C8F169', limeInk: '#173D08', onDeep: '#C8F169',
    };
  }
  if (id === 'prime') {
    return {
      ...base,
      blobs: dim ? [] : dark
        ? [{ color: '#0F766E', alpha: 0.22, cx: '14%', cy: '4%', r: '55%' }, { color: '#0284C7', alpha: 0.18, cx: '96%', cy: '30%', r: '50%' }]
        : [{ color: '#0D9488', alpha: 0.12, cx: '14%', cy: '4%', r: '55%' }, { color: '#0284C7', alpha: 0.12, cx: '96%', cy: '30%', r: '50%' }],
      radiusCard: 28, radiusChip: 999, radiusButton: 999, radiusHero: 32, radiusBar: 32,
      cardFill: dim ? colors.surface : colors.surface,
      cardBorder: dim ? colors.border : dark ? 'rgba(148,163,184,0.18)' : '#E2E8F0',
      shadow: dim ? null : sh('#0F172A', dark ? 0.35 : 0.07, 14, 4, 2),
      heroShadow: dim ? null : sh('#0F766E', 0.28, 20, 8, 6),
      heroGrad: dim ? ['#16261E', '#0A1511'] : ['#0F172A', '#0F766E'], ctaGrad: dim ? ['#B9D97E', '#9CC25F'] : ['#0F766E', '#0284C7'], drawerGrad: dim ? ['#16261E', '#0A1511'] : ['#0F172A', '#0F766E'],
      deepGreen: '#0F172A', deepGreen2: '#0F766E', lime: '#C8F169', limeInk: '#173D08', onDeep: '#FFFFFF',
      barFill: dim ? colors.surface : dark ? 'rgba(16,22,45,0.98)' : 'rgba(255,255,255,0.98)', barBorder: dim ? colors.border : dark ? 'rgba(148,163,184,0.18)' : '#E2E8F0',
    };
  }
  return {
    ...base,
    blobs: dim ? [] : dark
      ? [{ color: '#EA580C', alpha: 0.22, cx: '92%', cy: '4%', r: '52%' }, { color: '#0F766E', alpha: 0.16, cx: '6%', cy: '42%', r: '50%' }]
      : [{ color: '#FDBA74', alpha: 0.26, cx: '92%', cy: '4%', r: '52%' }, { color: '#5EEAD4', alpha: 0.20, cx: '6%', cy: '42%', r: '50%' }],
    radiusCard: 28, radiusChip: 999, radiusButton: 999, radiusHero: 32, radiusBar: 32,
    cardFill: dim ? colors.surface : colors.surface, cardBorder: dim ? colors.border : colors.border,
    shadow: dim ? null : sh(dark ? '#000000' : '#9A3412', dark ? 0.35 : 0.08, 14, 4, 2),
    heroShadow: dim ? null : sh('#EA580C', 0.35, 18, 8, 6),
    heroGrad: dim ? ['#16261E', '#0A1511'] : ['#EA580C', '#DB2777'], ctaGrad: dim ? ['#B9D97E', '#9CC25F'] : ['#EA580C', '#DB2777'], drawerGrad: dim ? ['#16261E', '#0A1511'] : ['#EA580C', '#DB2777'],
    deepGreen: '#7C2D12', deepGreen2: '#9A3412', lime: '#C8F169', limeInk: '#173D08', onDeep: '#FFFFFF',
    barFill: dim ? colors.surface : colors.surface, barBorder: dim ? colors.border : colors.border,
  };
}

/** The list the Settings screen shows. `swatch` = three colours that identify the design at a glance. */
export const DESIGN_INFO: { id: DesignId; bn: string; en: string; hintBn: string; hintEn: string; swatch: [string, string, string] }[] = [
  { id: 'aurora', bn: 'সবুজ সতেজ', en: 'Fresh green', hintBn: 'হালকা সবুজ পটভূমি, গাঢ় সবুজ ও লেবু-সবুজ', hintEn: 'Pale sage, deep green and lime', swatch: ['#07503C', '#052E25', '#C8F169'] },
  { id: 'prime', bn: 'প্রিমিয়াম', en: 'Premium', hintBn: 'গভীর রং, জ্বলজ্বলে গ্রেডিয়েন্ট', hintEn: 'Deep colour with glowing gradients', swatch: ['#4F46E5', '#0891B2', '#F59E0B'] },
  { id: 'warm', bn: 'রঙিন উষ্ণ', en: 'Warm and colourful', hintBn: 'উষ্ণ রং, বড় গোল কার্ড', hintEn: 'Warm colours, big rounded cards', swatch: ['#EA580C', '#DB2777', '#86EFAC'] },
];

// ── Section keys ──────────────────────────────────────────────────────────────────────────────────────────────
// Which part of the app a screen belongs to. Colour no longer follows the section (see applySection);
// the key remains for callers that group or label screens.
export type SectionColor = { primary: string; pressed: string; grad: Grad2 };
const sec = (primary: string, pressed: string, a: string, b: string): SectionColor => ({ primary, pressed, grad: [a, b] });

/** Solid `primary` is always dark enough for white text (≥ 4.5:1); the gradient stops are for big white headlines. */
const SECTIONS: Record<string, SectionColor> = {
  home: sec('#0F766E', '#115E59', '#0F766E', '#0891B2'),         // teal → cyan
  inbox: sec('#6D28D9', '#5B21B6', '#7C3AED', '#C026D3'),        // violet → magenta
  tasks: sec('#B45309', '#92400E', '#D97706', '#EA580C'),        // amber → orange
  channels: sec('#BE185D', '#9D174D', '#DB2777', '#E11D48'),     // rose
  more: sec('#334155', '#1E293B', '#475569', '#0F766E'),         // slate → teal
  settings: sec('#3730A3', '#312E81', '#4F46E5', '#6366F1'),     // indigo (selected chips must not look grey)
  setup: sec('#15803D', '#166534', '#15803D', '#0F766E'),        // green
  assistant: sec('#5B21B6', '#4C1D95', '#6D28D9', '#4F46E5'),    // deep violet (rules, routine, replies, simulate)
  report: sec('#047857', '#065F46', '#047857', '#0E7490'),       // emerald → teal
  health: sec('#B91C1C', '#991B1B', '#DC2626', '#EA580C'),       // red → orange
  ai: sec('#6D28D9', '#5B21B6', '#7C3AED', '#DB2777'),           // violet → pink
  // platforms: their own brand colours (solid side darkened enough for white text)
  whatsapp: sec('#0F7B6C', '#0B6358', '#128C7E', '#25D366'),
  messenger: sec('#0A66D1', '#0852A8', '#0A7CFF', '#7C3AED'),
  instagram: sec('#C2255C', '#9F1D4A', '#E1306C', '#F77737'),
  telegram: sec('#0B76A8', '#095E86', '#229ED9', '#0088CC'),
  linkedin: sec('#0A66C2', '#08519B', '#0A66C2', '#0077B5'),
  tiktok: sec('#111827', '#000000', '#111827', '#EE1D52'),
  facebook: sec('#1565D8', '#1051AE', '#1877F2', '#0A5AD1'),
  sms: sec('#C2410C', '#9A3412', '#F97316', '#EA580C'),
  email: sec('#B91C1C', '#991B1B', '#DC2626', '#B91C1C'),
  imo: sec('#0369A1', '#075985', '#0EA5E9', '#2563EB'),
  viber: sec('#59267C', '#451C60', '#7360F2', '#59267C'),
  line: sec('#047857', '#065F46', '#06C755', '#00B900'),
  wechat: sec('#047857', '#065F46', '#07C160', '#059669'),
  signal: sec('#1D4ED8', '#1E40AF', '#3A76F0', '#2C6BED'),
};

/** Which colour a screen gets, from its path. Unknown paths (login, pair, lock, custom apps) keep the design's own colour. */
export function sectionKeyFor(pathname: string): string | null {
  const p = pathname.split('?')[0] ?? '';
  if (p === '/' || p === '') return 'home';
  const m = p.match(/^\/m\/([^/]+)/u);
  if (m) return SECTIONS[m[1]!] ? m[1]! : 'channels';
  const first = p.split('/')[1] ?? '';
  const map: Record<string, string> = {
    inbox: 'inbox', contact: 'inbox', tasks: 'tasks', channels: 'channels', more: 'more', settings: 'settings', setup: 'setup', about: 'more', tour: 'home',
    rules: 'assistant', f0: 'assistant', routine: 'assistant', scripts: 'assistant', simulate: 'assistant', report: 'report', health: 'health', ai: 'ai',
  };
  return map[first] ?? null;
}

/**
 * The demo has one identity on every screen — deep green and lime — so a section no longer
 * recolours the app (the old rainbow-per-section heroes are gone). Kept as a pass-through so
 * callers and `sectionKeyFor` keep working unchanged.
 */
export function applySection(_key: string | null, _mode: Mode, colors: ThemeColors, design: DesignTokens): { colors: ThemeColors; design: DesignTokens } {
  return { colors, design };
}
