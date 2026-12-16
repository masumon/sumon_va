import type { BrandKey } from './BrandLogo';

/**
 * A message's source arrives as plain words ("WhatsApp", "SMS", "Facebook", "imo"…).
 * When those words name one known app, the bubble shows that app's small logo instead of
 * the name — same information, less text. Anything unknown (or two apps at once) → null,
 * and the caller keeps the words.
 */
const LABELS: [RegExp, BrandKey][] = [
  [/^whatsapp\s*business(\s*\(co\s*-?\s*existence\))?$/i, 'whatsapp-business'],
  [/^whatsapp(\s*personal)?$/i, 'whatsapp'],
  [/^messenger$/i, 'messenger'],
  [/^facebook$/i, 'facebook'],
  [/^instagram$/i, 'instagram'],
  [/^telegram$/i, 'telegram'],
  [/^(sms|এসএমএস)$/i, 'sms'],
  [/^gmail$/i, 'gmail'],
  [/^(e-?mail|ইমেইল)$/i, 'email'],
  [/^imo$/i, 'imo'],
  [/^viber$/i, 'viber'],
  [/^signal$/i, 'signal'],
  [/^line$/i, 'line'],
  [/^wechat$/i, 'wechat'],
  [/^linkedin$/i, 'linkedin'],
  [/^tiktok$/i, 'tiktok'],
];

/** The two WhatsApps look alike, so their full name stays beside the logo (owner 2026-12-16). */
export const keepNameBesideLogo = (b: BrandKey | null): boolean => b === 'whatsapp' || b === 'whatsapp-business';

export function brandFromLabel(label: string | null | undefined): BrandKey | null {
  const t = (label ?? '').trim();
  if (!t) return null;
  const hit = LABELS.find(([re]) => re.test(t));
  return hit ? hit[1] : null;
}
