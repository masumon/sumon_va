import { describe, expect, test } from '@jest/globals';
import {
  OVERVIEW_FRESH_MS, OVERVIEW_OLD_MS, overviewCountsSnapshot,
  parseOverviewCountsSnapshot, snapshotAgeLabel, stalenessLevel,
} from '../staleness';
import type { Overview } from '../api';

const NOW = 1_700_000_000_000;
const base: Overview = {
  enabled: true, mode: 'auto', waiting: 3, urgent: 1, drafts: 2, queued: 0,
  failed_24h: 1, tasks_open: 4, tasks_late: 1,
  alerts_held: { count: 2, reason: 'নীরব সময়', items: [{ who: 'গোপন নাম', p: 2, why: 'নীরব সময়', ts: 'x' }] },
};

describe('staleness (overview counts snapshot)', () => {
  test('শুধু হিসাব রাখে — নাম/আইটেম (PII) কখনো নয়', () => {
    const snap = overviewCountsSnapshot(base, NOW);
    expect(snap).toEqual({
      savedAt: NOW,
      counts: { waiting: 3, urgent: 1, drafts: 2, queued: 0, failed_24h: 1, tasks_open: 4, tasks_late: 1, held: 2, sent_today: null },
    });
    expect(JSON.stringify(snap)).not.toContain('গোপন নাম');
  });

  test('sent_today থাকলে রাখে, না থাকলে null (০ বানায় না)', () => {
    expect(overviewCountsSnapshot({ ...base, sent_today: 7 }, NOW)?.counts.sent_today).toBe(7);
    expect(overviewCountsSnapshot(base, NOW)?.counts.sent_today).toBeNull();
  });

  test('ভাঙা payload থেকে snapshot বানায় না', () => {
    expect(overviewCountsSnapshot({ ...base, waiting: Number.NaN }, NOW)).toBeNull();
    expect(overviewCountsSnapshot({ ...base, urgent: -1 }, NOW)).toBeNull();
    expect(overviewCountsSnapshot(base, 0)).toBeNull();
  });

  test('parse: বাড়তি PII ফিল্ড ফেলে দেয়, ভাঙা JSON-এ null', () => {
    const raw = JSON.stringify({
      savedAt: NOW, who: 'গোপন নাম',
      counts: { waiting: 1, urgent: 0, drafts: 0, queued: 0, failed_24h: 0, tasks_open: 2, tasks_late: 0, held: 0, sent_today: 5, preview: 'গোপন লেখা' },
    });
    const snap = parseOverviewCountsSnapshot(raw);
    expect(snap?.counts).toEqual({ waiting: 1, urgent: 0, drafts: 0, queued: 0, failed_24h: 0, tasks_open: 2, tasks_late: 0, held: 0, sent_today: 5 });
    expect(JSON.stringify(snap)).not.toContain('গোপন');
    expect(parseOverviewCountsSnapshot('not json')).toBeNull();
    expect(parseOverviewCountsSnapshot(null)).toBeNull();
    expect(parseOverviewCountsSnapshot(JSON.stringify({ savedAt: NOW, counts: { waiting: 1 } }))).toBeNull();
  });

  test('stalenessLevel: fresh / stale / old / unknown', () => {
    expect(stalenessLevel(NOW, NOW + OVERVIEW_FRESH_MS)).toBe('fresh');
    expect(stalenessLevel(NOW, NOW + OVERVIEW_FRESH_MS + 1)).toBe('stale');
    expect(stalenessLevel(NOW, NOW + OVERVIEW_OLD_MS + 1)).toBe('old');
    expect(stalenessLevel(null, NOW)).toBe('unknown');
    expect(stalenessLevel(0, NOW)).toBe('unknown');
    expect(stalenessLevel(NOW + 60000, NOW)).toBe('fresh'); // ঘড়ি পিছিয়ে গেলে পুরোনো বলে না
  });

  test('snapshotAgeLabel: এইমাত্র / মিনিট / ঘণ্টা / দিন, সংখ্যা fmt দিয়ে', () => {
    expect(snapshotAgeLabel(NOW, NOW + 30000, true)).toBe('এইমাত্র');
    expect(snapshotAgeLabel(NOW, NOW + 5 * 60000, true, (v) => `(${v})`)).toBe('(5) মিনিট আগে');
    expect(snapshotAgeLabel(NOW, NOW + 3 * 3600000, false)).toBe('3 h ago');
    expect(snapshotAgeLabel(NOW, NOW + 2 * 86400000, true, String)).toBe('2 দিন আগে');
    expect(snapshotAgeLabel(null, NOW, true)).toBe('সময় জানা নেই');
  });
});
