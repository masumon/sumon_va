/**
 * Phase 0 (app part) — "AI কী দেখল" (AI disclosure audit)।
 *
 * সার্ভার এজেন্ট এই এন্ডপয়েন্ট বানাচ্ছে: GET /admin/wa/privacy/ai-audit?days=7
 * ফেরত (metadata-only — আসল লেখা কখনো নয়):
 *   { days, total, items: [{ at, provider, model, kind, chars, pseudonymized, tier }] }
 * kind: 'chat' | 'translate' | 'vision' | 'writing' | 'json' | 'voice' | 'photo'
 * tier: 'tier0-local' | 'tier1-masked' | 'tier2-pass' — ছদ্মনাম হয়েছে কি না তার হিসাব।
 * এন্ডপয়েন্ট না থাকলে (404) স্ক্রিন সৎভাবে বলে "এখনো তৈরি হয়নি", ভুল তথ্য দেখায় না।
 */

import { bd } from './bd';

export const AI_AUDIT_ENDPOINT = '/admin/wa/privacy/ai-audit';

export type AiAuditKind = 'chat' | 'translate' | 'vision' | 'writing' | 'json' | 'voice' | 'photo';
export type AiAuditTier = 'tier0-local' | 'tier1-masked' | 'tier2-pass';

export type AiAuditEntry = {
  at: string;
  provider: string;
  model?: string | null;
  kind: AiAuditKind;
  /** কত অক্ষর পাঠানো হয়েছে (আসল লেখা নয়, শুধু মাপ)। */
  chars: number;
  pseudonymized: boolean;
  tier: AiAuditTier;
};

export type AiAudit = { days: number; total: number; items: AiAuditEntry[] };

export const AI_AUDIT_KIND_BN: Record<AiAuditKind, string> = {
  chat: 'উত্তর লেখা',
  translate: 'অনুবাদ',
  vision: 'ছবি বোঝা',
  writing: 'খসড়া লেখা',
  json: 'বার্তা বিশ্লেষণ',
  voice: 'ভয়েস বোঝা',
  photo: 'ছবি বোঝা',
};

export function tierBn(tier: AiAuditTier): string {
  if (tier === 'tier0-local') return 'ফোনেই ছিল, ইন্টারনেটে যায়নি';
  if (tier === 'tier1-masked') return 'নাম-নম্বর লুকিয়ে পাঠানো হয়েছে ✓';
  return 'সরাসরি পাঠানো হয়েছে';
}

/** এক নজরে হিসাব: কোন সেবা কতবার, কতটুকু, ছদ্মনাম কতবার। */
export function summarizeAudit(items: AiAuditEntry[]): {
  total: number;
  byProvider: { provider: string; count: number; chars: number }[];
  masked: number;
  unmasked: number;
  localOnly: number;
} {
  const by = new Map<string, { count: number; chars: number }>();
  let masked = 0;
  let unmasked = 0;
  let localOnly = 0;
  for (const it of items) {
    const cur = by.get(it.provider) ?? { count: 0, chars: 0 };
    cur.count += 1;
    cur.chars += Math.max(0, it.chars || 0);
    by.set(it.provider, cur);
    if (it.tier === 'tier0-local') localOnly += 1;
    else if (it.pseudonymized) masked += 1;
    else unmasked += 1;
  }
  return {
    total: items.length,
    byProvider: [...by.entries()]
      .map(([provider, v]) => ({ provider, ...v }))
      .sort((a, b) => b.count - a.count),
    masked,
    unmasked,
    localOnly,
  };
}

/** একটা সারির বাংলা বিবরণ — কখন, কোন সেবা, কী কাজ, কতটুকু, লুকানো হয়েছে কি না। */
export function auditRowBn(e: AiAuditEntry): string {
  const size = e.chars >= 1000 ? `${bd((e.chars / 1000).toFixed(1))} হাজার অক্ষর` : `${bd(e.chars)} অক্ষর`;
  const kindLabel = AI_AUDIT_KIND_BN[e.kind] ?? String(e.kind || 'কাজ');
  return `${e.provider}${e.model ? ` (${e.model})` : ''} · ${kindLabel} · ${size} · ${e.pseudonymized ? 'নাম-নম্বর লুকানো ✓' : tierBn(e.tier)}`;
}
