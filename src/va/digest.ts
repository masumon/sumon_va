/**
 * Phase 7 (app part) — সকালের ডাইজেস্ট + খরচের হিসাব।
 *
 * ডেটা আসে আগের এন্ডপয়েন্টগুলো থেকে (নতুন কিছু লাগে না):
 * - va.report(7): counts, avg_reply_seconds
 * - va.sentAudit(30): total + items[].cost_taka (সার্ভারের হিসাব করা খরচ)
 * - config.notify.digest_time: ডাইজেস্টের সময় (ডিফল্ট ০৮:০০)
 *
 * WhatsApp API হিসাব (গবেষণা §Phase 3, 2026-10-01 থেকে): মাসে প্রথম ১,০০০ সার্ভিস
 * উত্তর ফ্রি, তারপর utility ~$০.০০৩৭/মেসেজ। "ফ্রি বাকি" তাই আনুমানিক — সার্ভার
 * এখনো মাসিক API-উত্তরের আলাদা কাউন্টার দেয় না; গত ৩০ দিনের পাঠানো ধরে হিসাব করা হয়,
 * আর স্ক্রিনে "আনুমানিক" লেখা থাকে। খরচের টাকার অঙ্ক সার্ভারের cost_taka থেকেই নেওয়া হয়,
 * নিজে ডলার-টাকা হিসাব করা হয় না।
 */

import { bd } from './bd';
import { VaError, va, type DigestLatest } from './api';

/**
 * সার্ভারের সকালের ডাইজেস্ট (GET /admin/wa/digest/latest) — 404 মানে পুরোনো
 * সার্ভার: null ফেরে, অ্যাপ নিজের হিসাবে দেখায়। অন্য ত্রুটি সত্যি করে ছোড়া হয়।
 */
export async function loadServerDigest(): Promise<DigestLatest | null> {
  try {
    return await va.digestLatest();
  } catch (e) {
    if (e instanceof VaError && e.status === 404) return null;
    throw e;
  }
}

export type DigestPendingItem = { title: string; detail?: string | null; contactId?: string | null };

/** সকালের ডাইজেস্টের বাকি তালিকা (window-rescue আইটেমসহ) — সার্ভার দিলে তবেই
 *  দেখানো হয়। আকৃতি এখনো চূড়ান্ত নয় বলে ঢিলেঢালা: স্ট্রিংয়ের তালিকা, অবজেক্টের
 *  তালিকা, বা {items: [...]} — কোনোটাই না মিললে খালি তালিকা, কখনো বানানো নয়। */
export function digestPendingItems(latest: DigestLatest | null | undefined): DigestPendingItem[] {
  const raw = latest?.pending;
  if (raw === undefined || raw === null) return [];
  const list: unknown[] = Array.isArray(raw) ? raw : (typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : []);
  const out: DigestPendingItem[] = [];
  for (const it of list) {
    if (typeof it === 'string') {
      const title = it.trim();
      if (title) out.push({ title });
      continue;
    }
    if (typeof it !== 'object' || it === null) continue;
    const r = it as Record<string, unknown>;
    const title = typeof r.title === 'string' ? r.title.trim() : typeof r.name === 'string' ? r.name.trim() : typeof r.who === 'string' ? r.who.trim() : typeof r.text === 'string' ? r.text.trim() : '';
    if (!title) continue;
    out.push({
      title,
      detail: typeof r.detail === 'string' ? r.detail : typeof r.why === 'string' ? r.why : typeof r.summary === 'string' ? r.summary : null,
      contactId: typeof r.contact_id === 'string' ? r.contact_id : typeof r.cid === 'string' ? r.cid : null,
    });
  }
  return out;
}

export const WHATSAPP_FREE_REPLIES_PER_MONTH = 1000;

export type DigestInput = {
  report: { counts: Record<string, number>; avg_reply_seconds: number | null };
  sent30: { total: number; items: { cost_taka: number }[] };
  digestTime: string;
};

/** গড় উত্তরের সময় — "গড়ে ৩ মিনিটে উত্তর" (report.tsx-এর নিয়মের মতোই)। */
export function avgReplyBn(seconds: number | null, bn: boolean): string {
  if (seconds == null) return bn ? 'এখনো হিসাব হয়নি' : 'Not measured yet';
  const m = Math.round(seconds / 60);
  if (seconds < 90) return bn ? `গড়ে ${bd(Math.round(seconds))} সেকেন্ডে উত্তর` : `Replied in ${Math.round(seconds)}s on average`;
  if (m < 90) return bn ? `গড়ে ${bd(m)} মিনিটে উত্তর` : `Replied in ${m} min on average`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return bn ? `গড়ে ${bd(h)} ঘণ্টা${r ? ` ${bd(r)} মিনিটে` : 'য়'} উত্তর` : `Replied in ${h}h${r ? ` ${r}m` : ''} on average`;
}

export function buildDigest(input: DigestInput): {
  lines: string[];
  sent30: number;
  freeRemaining: number;
  costTaka30: number;
  overFree: boolean;
} {
  const c = input.report?.counts ?? {};
  const sent30 = input.sent30?.total ?? 0;
  const freeRemaining = Math.max(0, WHATSAPP_FREE_REPLIES_PER_MONTH - sent30);
  const costTaka30 = (input.sent30?.items ?? []).reduce((s, it) => s + (Number.isFinite(it.cost_taka) ? it.cost_taka : 0), 0);
  const lines: string[] = [
    `গত ৭ দিনে ${bd(c.in ?? 0)}টি বার্তা এসেছে, ${bd(c.sent ?? 0)}টির উত্তর গেছে।`,
    `${bd(c.draft ?? 0)}টি খসড়া আপনার অপেক্ষায়, ${bd(c.failed ?? 0)}টি পাঠানো যায়নি।`,
    avgReplyBn(input.report?.avg_reply_seconds ?? null, true) + '।',
    `সকালের সারাংশ আসে ${bd(input.digestTime || '08:00')}-এ।`,
  ];
  return { lines, sent30, freeRemaining, costTaka30, overFree: sent30 > WHATSAPP_FREE_REPLIES_PER_MONTH };
}

export function costLineBn(d: { sent30: number; freeRemaining: number; costTaka30: number; overFree: boolean }): string {
  const base = `গত ৩০ দিনে ${bd(d.sent30)}টি উত্তর গেছে · ফ্রি বাকি আনুমানিক ${bd(d.freeRemaining)}টি (মাসে ${bd(WHATSAPP_FREE_REPLIES_PER_MONTH)}টি ফ্রি)`;
  if (d.costTaka30 > 0) return `${base} · সহকারীর সিস্টেমের হিসাবে খরচ ৳${bd(d.costTaka30.toFixed(2))}`;
  if (d.overFree) return `${base} · ফ্রি সীমা পেরিয়ে গেছে — বাড়তি উত্তরে সামান্য খরচ হতে পারে`;
  return `${base} · খরচ ৳০`;
}
