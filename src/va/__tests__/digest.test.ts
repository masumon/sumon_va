import { describe, expect, test } from '@jest/globals';
import { WHATSAPP_FREE_REPLIES_PER_MONTH, avgReplyBn, buildDigest, costLineBn, digestPendingItems } from '../digest';

describe('digest (Phase 7 — সকালের হিসাব + খরচ)', () => {
  test('ফ্রি সীমা ১,০০০/মাস — বাকি আনুমানিক হিসাব', () => {
    expect(WHATSAPP_FREE_REPLIES_PER_MONTH).toBe(1000);
    const d = buildDigest({
      report: { counts: { in: 50, sent: 40, draft: 5, failed: 2 }, avg_reply_seconds: 180 },
      sent30: { total: 250, items: [{ cost_taka: 0 }, { cost_taka: 0 }] },
      digestTime: '08:00',
    });
    expect(d.sent30).toBe(250);
    expect(d.freeRemaining).toBe(750);
    expect(d.overFree).toBe(false);
    expect(d.costTaka30).toBe(0);
    expect(d.lines[0]).toContain('৫০টি');
  });

  test('ফ্রি সীমা পেরোলে বাকি শূন্য, overFree সত্য', () => {
    const d = buildDigest({
      report: { counts: {}, avg_reply_seconds: null },
      sent30: { total: 1200, items: [{ cost_taka: 12.5 }] },
      digestTime: '',
    });
    expect(d.freeRemaining).toBe(0);
    expect(d.overFree).toBe(true);
    expect(costLineBn(d)).toContain('৳১২.৫০');
  });

  test('গড় উত্তরের সময় — বাংলা অঙ্কে', () => {
    expect(avgReplyBn(45, true)).toContain('৪৫ সেকেন্ডে');
    expect(avgReplyBn(180, true)).toContain('৩ মিনিটে');
    expect(avgReplyBn(null, true)).toContain('হিসাব হয়নি');
  });
});

describe('digestPendingItems (সকালের ডাইজেস্টের বাকি তালিকা)', () => {
  const base = { at: null, time: '08:00', lines: ['☀ সকালের সারাংশ'] };
  test('সার্ভার বাকি তালিকা না দিলে খালি — বানানো নয়', () => {
    expect(digestPendingItems(null)).toEqual([]);
    expect(digestPendingItems(undefined)).toEqual([]);
    expect(digestPendingItems(base)).toEqual([]);
    expect(digestPendingItems({ ...base, pending: 'nope' })).toEqual([]);
  });
  test('স্ট্রিংয়ের তালিকা', () => {
    expect(digestPendingItems({ ...base, pending: ['রহিমের উত্তর বাকি', '  '] }))
      .toEqual([{ title: 'রহিমের উত্তর বাকি' }]);
  });
  test('অবজেক্টের তালিকা (window-rescue আইটেমসহ)', () => {
    const items = digestPendingItems({
      ...base,
      pending: [
        { title: 'করিম', detail: '24 ঘণ্টার জানালা শেষ হওয়ার আগে উত্তর', contact_id: 'c7' },
        { who: 'রহিম', why: 'আটকে থাকা অ্যালার্ট', cid: 'c1' },
        { detail: 'নাম নেই — বাদ' },
      ],
    });
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({ title: 'করিম', detail: '24 ঘণ্টার জানালা শেষ হওয়ার আগে উত্তর', contactId: 'c7' });
    expect(items[1]?.contactId).toBe('c1');
  });
  test('{items: [...]} আকৃতি', () => {
    expect(digestPendingItems({ ...base, pending: { items: ['একটি কাজ'] } }))
      .toEqual([{ title: 'একটি কাজ' }]);
  });
});
