import { describe, expect, test } from '@jest/globals';
import { WHATSAPP_FREE_REPLIES_PER_MONTH, avgReplyBn, buildDigest, costLineBn } from '../digest';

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
