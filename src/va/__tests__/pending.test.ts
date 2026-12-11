/**
 * বাকি কাজের তালিকা — সার্ভারের /admin/wa/pending আকৃতি ({counts, items}) আর
 * পুরোনো সার্ভারের fallback যেন কখনো সংখ্যা বানিয়ে না দেখায় (অজানা =
 * unavailable, খালি নয়; held waiting-এর ভেতরে বলে মোটে দুবার গোনা নয়)।
 * এখানে সেই সত্যি-দেখানোর নিয়মগুলোই পরীক্ষা করা হয়।
 */
import { describe, expect, test } from '@jest/globals';
import { buildFallbackPending, normalizePending, overdueInfo } from '../pending';
import type { Overview } from '../api';

const overview = (patch: Partial<Overview> = {}): Overview => ({
  enabled: false, mode: 'shadow', waiting: 2, urgent: 1, drafts: 1, queued: 0, failed_24h: 3,
  tasks_open: 4, tasks_late: 1,
  alerts_held: { count: 1, items: [{ who: 'রহিম', p: 2, why: 'quiet', ts: '2026-12-10T10:00:00Z', cid: 'c1' }] },
  ...patch,
} as Overview);

describe('normalizePending (সার্ভারের /admin/wa/pending)', () => {
  test('সার্ভারের আসল আকৃতি: {counts, items}, kind একবচনে', () => {
    const d = normalizePending({
      counts: { waiting: 50, urgent: 3, held: 2, drafts: 1, queued: 0, failed_24h: 1, tasks_open: 2, tasks_proposed: 1, tasks_late: 1, tasks_long_overdue: 1, tasks_abandoned: 0, suggestions: 1, total: 55 },
      items: [
        { kind: 'failed', id: 'm1', contact_id: 'c2', title: 'করিম', detail: 'পাঠানো যায়নি', priority: null, due_at: null, created_at: '2026-12-11T07:00:00Z', late: false, long_overdue: false, proposed: false, unread: null },
        { kind: 'waiting', id: 'c9', contact_id: 'c9', title: 'জামাল', detail: 'দাম জানতে চান', priority: 4, due_at: null, created_at: '2026-12-11T06:00:00Z', late: false, long_overdue: false, proposed: false, unread: 2 },
        { kind: 'held', id: 'c1', contact_id: 'c1', title: 'রহিম', detail: 'quiet', priority: 5, due_at: null, created_at: '2026-12-10T10:00:00Z', late: false, long_overdue: false, proposed: false, unread: 1 },
        { kind: 'draft', id: 'm2', contact_id: 'c3', title: 'সালাম', detail: 'খসড়া লেখা', priority: null, due_at: null, created_at: '2026-12-11T05:00:00Z', late: false, long_overdue: false, proposed: false, unread: null },
        { kind: 'task', id: 't1', contact_id: null, title: 'রহিমকে দাম জানানো', detail: '', priority: null, due_at: '2026-12-01T10:00:00Z', created_at: '2026-11-30T10:00:00Z', late: true, long_overdue: true, proposed: false, unread: null },
        { kind: 'task', id: 't2', contact_id: null, title: 'AI প্রস্তাব', detail: '', priority: null, due_at: null, created_at: '2026-12-11T04:00:00Z', late: false, long_overdue: false, proposed: true, unread: null },
        { kind: 'suggestion', id: 'n1', contact_id: 'c1', title: 'হয়তো শেষ?', detail: 'কাজটি হয়তো হয়ে গেছে', priority: null, due_at: null, created_at: '2026-12-11T03:00:00Z', late: false, long_overdue: false, proposed: false, unread: null },
      ],
    });
    expect(d.source).toBe('server');
    // count items-এর চেয়ে বড় হতে পারে (তালিকা সীমিত) — counts-ই আসল সংখ্যা
    expect(d.sections.waiting.count).toBe(50);
    expect(d.sections.waiting.items).toHaveLength(1);
    expect(d.sections.waiting.items[0]?.priority).toBe(4);
    expect(d.sections.held.count).toBe(2);
    expect(d.sections.held.items[0]?.priority).toBe(5);
    expect(d.sections.tasks.count).toBe(2);
    expect(d.sections.tasks.items[0]?.overdue).toBe(true);
    expect(d.sections.tasks.items[0]?.longOverdue).toBe(true);
    expect(d.sections.tasks.items[0]?.ts).toBe('2026-12-01T10:00:00Z');
    // প্রস্তাবিত কাজ প্রস্তাবিতই থাকে, নিশ্চিত নয়
    expect(d.sections.tasks.items[1]?.proposed).toBe(true);
    expect(d.sections.drafts.count).toBe(1);
    expect(d.sections.failed.count).toBe(1);
    expect(d.sections.suggestions.count).toBe(1);
    // মোট সার্ভারের নিয়মে — held (2) waiting-এর ভেতরে, দুবার গোনা নয়
    expect(d.total).toBe(55);
  });

  test('counts না থাকলে মোট নিজে হিসাব, held বাদে', () => {
    const d = normalizePending({
      tasks: [{ id: 't1', title: 'কাজ', due_at: '2026-12-01T10:00:00Z' }],
      waiting: { count: 2, items: [{ contact_id: 'c9', name: 'করিম' }] },
      held: { count: 1, items: [{ who: 'রহিম', p: 4, why: 'quiet', ts: '2026-12-10T10:00:00Z', cid: 'c1' }] },
      drafts: 1,
      failed: 0,
    });
    expect(d.sections.held.items[0]?.priority).toBe(4);
    expect(d.total).toBe(2 + 1 + 0 + 1);
  });

  test('শুধু items, কিছু অংশ নেই — বাকিগুলো unavailable, মোট বানানো নয়', () => {
    const d = normalizePending({
      items: [
        { kind: 'task', id: 't1', title: 'কাজ এক' },
        { kind: 'held', who: 'রহিম', priority: 5 },
        { kind: 'unknown-kind', title: 'বাদ' },
      ],
    });
    expect(d.sections.tasks.count).toBe(1);
    expect(d.sections.held.count).toBe(1);
    expect(d.sections.waiting.unavailable).toBe(true);
    expect(d.sections.waiting.count).toBeNull();
    expect(d.total).toBeNull();
  });

  test('অজানা/খালি আকৃতি এলে সব অংশ unavailable, সংখ্যা বানানো নয়', () => {
    for (const raw of [null, undefined, 42, 'x', {}, { tasks: 'nope' }]) {
      const d = normalizePending(raw);
      expect(d.total).toBeNull();
      expect(d.sections.tasks.count).toBeNull();
      expect(d.sections.tasks.unavailable).toBe(true);
    }
  });
});

describe('buildFallbackPending (পুরোনো সার্ভার)', () => {
  test('overview-র সংখ্যা আর তালিকা মিলিয়ে সত্যি মোট (held দুবার নয়)', () => {
    const d = buildFallbackPending({
      overview: overview(),
      tasksOpen: [
        { id: 't1', title: 'কাজ', due_at: null, is_done: false, source: 'owner' },
        { id: 't2', title: 'প্রস্তাব', due_at: null, is_done: false, source: 'ai', proposed: true },
      ],
      held: { count: 1, items: [{ who: 'রহিম', p: 2, why: 'quiet', ts: '2026-12-10T10:00:00Z', cid: 'c1' }] },
      waiting: { items: [], total: 2 },
      drafts: { items: [], total: 1 },
      failed: { items: [], total: 3 },
    });
    expect(d.source).toBe('fallback');
    // প্রস্তাবিত কাজ তালিকায় থাকে, কিন্তু ব্যাজসহ — নিশ্চিত হিসেবে নয়
    expect(d.sections.tasks.count).toBe(2);
    expect(d.sections.tasks.items[1]?.proposed).toBe(true);
    expect(d.sections.held.items[0]?.priority).toBe(2);
    // পুরোনো সার্ভারে "হয়তো শেষ" প্রস্তাবের উৎস নেই
    expect(d.sections.suggestions.unavailable).toBe(true);
    expect(d.total).toBe(2 + 1 + 3 + 2);
  });

  test('কোনো অংশ আনা না গেলে unavailable — খালি দেখানো নয়', () => {
    const d = buildFallbackPending({
      overview: null, tasksOpen: null, held: null, waiting: null, drafts: null, failed: null,
    });
    expect(d.total).toBeNull();
    for (const k of ['tasks', 'waiting', 'held', 'drafts', 'failed', 'suggestions'] as const) {
      expect(d.sections[k].unavailable).toBe(true);
      expect(d.sections[k].count).toBeNull();
    }
  });

  test('held-alerts না এলে overview-র held তালিকাই সত্যি', () => {
    const d = buildFallbackPending({
      overview: overview(), tasksOpen: null, held: null, waiting: null, drafts: null, failed: null,
    });
    expect(d.sections.held.count).toBe(1);
    expect(d.sections.held.items[0]?.title).toBe('রহিম');
    expect(d.sections.held.unavailable).toBe(false);
    // বাকি অংশের সংখ্যা overview থেকে জানা, তালিকা নেই — সংখ্যা তবু সত্যি
    expect(d.sections.waiting.count).toBe(2);
    expect(d.sections.waiting.unavailable).toBe(false);
  });
});

describe('overdueInfo', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  test('মেয়াদ না থাকলে বা ভবিষ্যতে হলে দেরি নয়', () => {
    expect(overdueInfo(null, now)).toEqual({ overdue: false, longOverdue: false });
    expect(overdueInfo('2026-12-12T12:00:00Z', now)).toEqual({ overdue: false, longOverdue: false });
    expect(overdueInfo('ভুল তারিখ', now)).toEqual({ overdue: false, longOverdue: false });
  });
  test('৭ দিনের কম দেরি vs অনেক দিনের দেরি', () => {
    expect(overdueInfo('2026-12-10T12:00:00Z', now)).toEqual({ overdue: true, longOverdue: false });
    expect(overdueInfo('2026-12-01T12:00:00Z', now)).toEqual({ overdue: true, longOverdue: true });
  });
});
