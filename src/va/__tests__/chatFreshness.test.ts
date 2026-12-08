import { describe, expect, test } from '@jest/globals';
import { CHAT_STALE_AFTER_MS, dedupeThreadMessages, needsRefreshOnReturn } from '../chatFreshness';
import { menuAnchor, shouldAutoScrollToBottom, shouldShowScrollDown } from '../chatScroll';

describe('chatFreshness (Phase 10 — চ্যাট সতেজতা)', () => {
  test('একই ছবি তিনবার এলে দুইবার লুকানো হয় — শুধু হুবহু মিললে', () => {
    const rows = [
      { id: '1', kind: 'image', media_id: 'm1', created_at: '2026-12-08T07:00:00Z' },
      { id: '2', kind: 'image', media_id: 'm1', created_at: '2026-12-08T07:00:00Z' },
      { id: '3', kind: 'image', media_id: 'm1', created_at: '2026-12-08T07:00:00Z' },
      { id: '4', kind: 'text', media_id: null, created_at: '2026-12-08T07:01:00Z' },
      { id: '5', kind: 'image', media_id: 'm1', created_at: '2026-12-08T07:02:00Z' },
    ];
    expect(dedupeThreadMessages(rows).map((r) => r.id)).toEqual(['1', '4', '5']);
  });

  test('ব্যাকগ্রাউন্ড থেকে ফিরে: ৩০ সেকেন্ডের বেশি দূরে থাকলে বা ১৫ সেকেন্ডের পুরনো লোড হলে রিফ্রেশ', () => {
    expect(needsRefreshOnReturn({ lastLoadedAtMs: 1000, nowMs: 1000 + CHAT_STALE_AFTER_MS + 1, awayMs: 1000 })).toBe(true);
    expect(needsRefreshOnReturn({ lastLoadedAtMs: 1000, nowMs: 2000, awayMs: 1000 })).toBe(false);
    expect(needsRefreshOnReturn({ lastLoadedAtMs: 1000, nowMs: 2000, awayMs: 31_000 })).toBe(true);
    expect(needsRefreshOnReturn({ lastLoadedAtMs: null, nowMs: 2000, awayMs: 0 })).toBe(true);
  });
});

describe('chatScroll (নিচে যাওয়ার তীর + ⋮ মেনুর অবস্থান)', () => {
  test('তীর শুধু উপরে উঠলেই দেখায়; নিচে থাকলে নয়', () => {
    expect(shouldShowScrollDown({ offsetY: 0, contentHeight: 2000, layoutHeight: 600 })).toBe(true);
    expect(shouldShowScrollDown({ offsetY: 1300, contentHeight: 2000, layoutHeight: 600 })).toBe(false);
    expect(shouldShowScrollDown({ offsetY: 1270, contentHeight: 2000, layoutHeight: 600 })).toBe(true);
  });

  test('নতুন বার্তা এলে শুধু আগে থেকে নিচে থাকলে নিজে নিচে যায়', () => {
    expect(shouldAutoScrollToBottom({ offsetY: 1300, contentHeight: 2000, layoutHeight: 600 })).toBe(true);
    expect(shouldAutoScrollToBottom({ offsetY: 0, contentHeight: 2000, layoutHeight: 600 })).toBe(false);
  });

  test('⋮ মেনু ডান-উপরে, কমপ্যাক্ট — নিচের শিট নয়', () => {
    const a = menuAnchor({ insetsTop: 24, screenWidth: 400 });
    expect(a.top).toBe(80);
    expect(a.right).toBe(8);
    expect(a.width).toBeLessThanOrEqual(300);
    expect(a.maxHeight).toBeGreaterThan(0);
  });
});
