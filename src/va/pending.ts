/**
 * বাকি কাজ — এক জায়গায় সত্যি তালিকা (open tasks + waiting contacts + held alerts
 * + drafts + failed + "হয়তো শেষ" প্রস্তাব)।
 *
 * সার্ভারের GET /admin/wa/pending থাকলে সেটাই একমাত্র উৎস:
 *   { counts: {waiting, held, drafts, failed_24h, tasks_open, suggestions, total, …},
 *     items: [{kind: 'task'|'waiting'|'held'|'draft'|'failed'|'suggestion', id,
 *              contact_id, title, detail, priority, due_at, created_at, late,
 *              long_overdue, proposed, unread}] }
 * মোট (total) সার্ভারের নিয়মেই: waiting + drafts + failed + tasks + suggestions —
 * আটকে থাকা (held) মানুষ প্রায় সবাই waiting-এর ভেতরেই আছে, তাই দুবার গোনা হয় না।
 *
 * পুরোনো সার্ভারে এন্ডপয়েন্ট নেই (404) — তখন overview/tasks/held-alerts/contacts
 * থেকে একই তালিকা বানানো হয়, আর স্ক্রিনে সত্যি করে লেখা থাকে এটা আলাদা তালিকা
 * থেকে দেখানো হচ্ছে। সংখ্যা কখনো বানানো হয় না: যে অংশের তথ্য পাওয়া যায়নি, তার
 * count null আর unavailable সত্য থাকে, যাতে স্ক্রিন "দেখা যাচ্ছে না" দেখাতে পারে —
 * খালি তালিকা দেখিয়ে ভুল না বলে।
 */

import { VaError, va, type Contact, type Overview, type Task } from './api';

export type PendingSectionKey = 'tasks' | 'waiting' | 'held' | 'drafts' | 'failed' | 'suggestions';

export type PendingItem = {
  key: string;
  title: string;
  detail?: string | null;
  ts?: string | null;
  /** কাজের ক্ষেত্রে: মেয়াদ পার হয়েছে কি না (due_at / সার্ভারের late থেকে)। */
  overdue?: boolean;
  /** অনেক দিনের দেরি (সার্ভারের long_overdue, বা অ্যাপের হিসাবে ৭+ দিন)। */
  longOverdue?: boolean;
  /** নিশ্চিত হয়নি এমন প্রস্তাবিত কাজ — কখনো নিশ্চিত হিসেবে দেখানো হয় না। */
  proposed?: boolean;
  /** জরুরির মাত্রা ১–৫ (waiting/held আইটেমে) — ব্যাখ্যা labels.ts-এ। */
  priority?: number;
  contactId?: string | null;
  taskId?: string | null;
};

export type PendingSection = {
  /** জানা থাকলে সংখ্যা; তথ্য না পেলে null — কখনো ০ বানিয়ে দেখানো হয় না। */
  count: number | null;
  items: PendingItem[];
  /** সত্য: এই অংশের তথ্য আনা যায়নি (খালি নয়, অজানা)। */
  unavailable: boolean;
};

export type PendingData = {
  source: 'server' | 'fallback';
  at: string | null;
  sections: Record<PendingSectionKey, PendingSection>;
  /** waiting + drafts + failed + tasks (+ suggestions জানা থাকলে); কোনোটা অজানা থাকলে null। */
  total: number | null;
};

export const PENDING_SECTIONS: PendingSectionKey[] = ['tasks', 'waiting', 'held', 'drafts', 'failed', 'suggestions'];

const SECTION_LABEL: Record<PendingSectionKey, { bn: string; en: string }> = {
  tasks: { bn: 'খোলা কাজ', en: 'Open tasks' },
  waiting: { bn: 'উত্তর বাকি', en: 'Waiting for a reply' },
  held: { bn: 'আটকে থাকা জরুরি জানান', en: 'Waiting urgent messages' },
  drafts: { bn: 'খসড়া রেডি', en: 'Drafts ready' },
  failed: { bn: 'পাঠানো যায়নি', en: 'Failed to send' },
  suggestions: { bn: 'হয়তো শেষ হয়েছে?', en: 'Maybe done?' },
};

export function pendingSectionLabel(key: PendingSectionKey, bn: boolean): string {
  const l = SECTION_LABEL[key];
  return bn ? l.bn : l.en;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const asString = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

const asCount = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;

/** মেয়াদ পার হয়েছে কি না, আর ৭+ দিনের দেরি কি না — tasks.tsx-এর নিয়মের মতোই। */
export function overdueInfo(dueAt: string | null | undefined, nowMs = Date.now()): { overdue: boolean; longOverdue: boolean } {
  if (!dueAt) return { overdue: false, longOverdue: false };
  const ms = Date.parse(dueAt);
  if (!Number.isFinite(ms) || ms >= nowMs) return { overdue: false, longOverdue: false };
  return { overdue: true, longOverdue: nowMs - ms >= 7 * 24 * 60 * 60 * 1000 };
}

/** মোটের নিয়ম সার্ভারের মতোই — held waiting-এর ভেতরে, তাই আলাদা করে যোগ নয়। */
function pendingTotal(sections: Record<PendingSectionKey, PendingSection>): number | null {
  const parts = [sections.waiting.count, sections.drafts.count, sections.failed.count, sections.tasks.count];
  if (parts.some((c) => c === null)) return null;
  return (parts as number[]).reduce((a, b) => a + b, 0) + (sections.suggestions.count ?? 0);
}

function itemFromUnknown(raw: unknown, section: PendingSectionKey, index: number): PendingItem | null {
  if (typeof raw === 'string') {
    const title = raw.trim();
    return title ? { key: `${section}-${index}`, title } : null;
  }
  if (!isRecord(raw)) return null;
  const title = asString(raw.title) ?? asString(raw.name) ?? asString(raw.who) ?? asString(raw.label) ?? asString(raw.text);
  if (!title) return null;
  const dueAt = asString(raw.due_at);
  const ts = section === 'tasks'
    ? (dueAt ?? asString(raw.created_at) ?? asString(raw.ts))
    : (asString(raw.ts) ?? asString(raw.created_at) ?? asString(raw.at) ?? asString(raw.last_message_at) ?? dueAt);
  const contactId = asString(raw.contact_id) ?? asString(raw.cid) ?? null;
  const taskId = asString(raw.task_id) ?? (section === 'tasks' ? asString(raw.id) : null);
  const od = overdueInfo(dueAt ?? null);
  return {
    key: `${section}-${asString(raw.id) ?? asString(raw.task_id) ?? contactId ?? index}`,
    title,
    detail: asString(raw.detail) ?? asString(raw.why) ?? asString(raw.need) ?? asString(raw.summary) ?? asString(raw.preview) ?? null,
    ts: ts ?? null,
    overdue: raw.overdue === true || raw.late === true || od.overdue,
    longOverdue: raw.long_overdue === true || od.longOverdue,
    proposed: raw.proposed === true,
    priority: typeof raw.priority === 'number' ? raw.priority : typeof raw.p === 'number' ? raw.p : undefined,
    contactId,
    taskId,
  };
}

/** একটা অংশের মান: সংখ্যা | তালিকা | {count, items} | কিছু না — সবই গ্রহণযোগ্য। */
function sectionFromUnknown(raw: unknown, section: PendingSectionKey): PendingSection {
  if (raw === undefined || raw === null) return { count: null, items: [], unavailable: true };
  if (typeof raw === 'number') {
    const c = asCount(raw);
    return c === null ? { count: null, items: [], unavailable: true } : { count: c, items: [], unavailable: false };
  }
  if (Array.isArray(raw)) {
    const items = raw.map((it, i) => itemFromUnknown(it, section, i)).filter((it): it is PendingItem => it !== null);
    return { count: items.length, items, unavailable: false };
  }
  if (isRecord(raw)) {
    const count = asCount(raw.count) ?? asCount(raw.total);
    const list = Array.isArray(raw.items) ? raw.items : Array.isArray(raw.list) ? raw.list : null;
    if (list === null) return count === null ? { count: null, items: [], unavailable: true } : { count, items: [], unavailable: false };
    const items = list.map((it, i) => itemFromUnknown(it, section, i)).filter((it): it is PendingItem => it !== null);
    return { count: count ?? items.length, items, unavailable: false };
  }
  return { count: null, items: [], unavailable: true };
}

const SECTION_KEYS: Record<PendingSectionKey, string[]> = {
  tasks: ['tasks', 'open_tasks'],
  waiting: ['waiting', 'waiting_contacts', 'waiting_list'],
  held: ['held', 'held_alerts', 'alerts_held'],
  drafts: ['drafts', 'drafts_list', 'drafts_ready'],
  failed: ['failed', 'failed_list', 'failed_messages'],
  suggestions: ['suggestions', 'suggestions_list'],
};

/** counts অবজেক্টে প্রতি অংশের সংখ্যা কোন নামে আসে (সার্ভারের আকৃতি)। */
const COUNT_KEYS: Record<PendingSectionKey, string[]> = {
  tasks: ['tasks_open', 'tasks'],
  waiting: ['waiting'],
  held: ['held'],
  drafts: ['drafts'],
  failed: ['failed_24h', 'failed'],
  suggestions: ['suggestions'],
};

/** items তালিকার kind → অংশ (সার্ভার একবচনে পাঠায়: task/draft/suggestion)। */
const KIND_TO_SECTION: Record<string, PendingSectionKey> = {
  task: 'tasks', tasks: 'tasks',
  waiting: 'waiting',
  held: 'held',
  draft: 'drafts', drafts: 'drafts',
  failed: 'failed',
  suggestion: 'suggestions', suggestions: 'suggestions',
};

function firstPresent(raw: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (raw[k] !== undefined) return raw[k];
  return undefined;
}

const unavailableSection = (): PendingSection => ({ count: null, items: [], unavailable: true });

/** সার্ভারের /admin/wa/pending উত্তর → একরকম PendingData। অজানা আকৃতি এলে অংশগুলো
 *  unavailable থাকে — কখনো অনুমান করে সংখ্যা বসানো হয় না। */
export function normalizePending(raw: unknown): PendingData {
  const sections: Record<PendingSectionKey, PendingSection> = {
    tasks: unavailableSection(), waiting: unavailableSection(), held: unavailableSection(),
    drafts: unavailableSection(), failed: unavailableSection(), suggestions: unavailableSection(),
  };
  if (!isRecord(raw)) return { source: 'server', at: null, sections, total: null };
  const at = asString(raw.at) ?? asString(raw.generated_at) ?? null;
  for (const key of PENDING_SECTIONS) {
    const v = firstPresent(raw, SECTION_KEYS[key]);
    if (v !== undefined) sections[key] = sectionFromUnknown(v, key);
  }
  // একটাই items তালিকা, প্রতিটি item-এর kind দিয়ে ভাগ করা — সার্ভারের আসল আকৃতি।
  if (Array.isArray(raw.items)) {
    const buckets: Record<PendingSectionKey, unknown[]> = { tasks: [], waiting: [], held: [], drafts: [], failed: [], suggestions: [] };
    for (const it of raw.items) {
      if (!isRecord(it)) continue;
      const kind = asString(it.kind);
      const section = kind ? KIND_TO_SECTION[kind] : undefined;
      if (section) buckets[section].push(it);
    }
    for (const key of PENDING_SECTIONS) {
      if (sections[key].unavailable && buckets[key].length > 0) sections[key] = sectionFromUnknown(buckets[key], key);
    }
  }
  // counts থাকলে সেটাই আসল সংখ্যা (items তালিকা সীমিত হতে পারে, count নয়)।
  const counts = isRecord(raw.counts) ? raw.counts : null;
  if (counts) {
    for (const key of PENDING_SECTIONS) {
      const c = asCount(firstPresent(counts, COUNT_KEYS[key]));
      if (c !== null) sections[key] = { ...sections[key], count: c, unavailable: false };
    }
  }
  const total = counts ? (asCount(counts.total) ?? pendingTotal(sections)) : pendingTotal(sections);
  return { source: 'server', at, sections, total };
}

function contactToItem(c: Contact, section: PendingSectionKey, index: number): PendingItem {
  return {
    key: `${section}-${c.id}`,
    title: c.name?.trim() || c.phone || `contact-${index}`,
    detail: c.need ?? c.summary ?? c.preview ?? null,
    ts: c.last_message_at,
    priority: c.priority,
    contactId: c.id,
  };
}

function taskToItem(t: Task): PendingItem {
  const od = overdueInfo(t.due_at);
  return {
    key: `tasks-${t.id}`,
    title: t.title,
    detail: t.contact_name ?? t.contact_phone ?? null,
    ts: t.due_at,
    overdue: od.overdue,
    longOverdue: od.longOverdue,
    proposed: t.proposed === true,
    taskId: t.id,
  };
}

export type FallbackParts = {
  overview: Overview | null;
  tasksOpen: Task[] | null;
  held: { count: number; items: { who: string; p: number; why: string; ts: string; cid?: string; contact_id?: string }[] } | null;
  waiting: { items: Contact[]; total: number } | null;
  drafts: { items: Contact[]; total: number } | null;
  failed: { items: Contact[]; total: number } | null;
};

/** পুরোনো সার্ভারের fallback: overview + tasks + held-alerts + contacts থেকে একই
 *  তালিকা। কোনো অংশ আনা না গেলে সেই অংশ unavailable — খালি দেখানো হয় না।
 *  "হয়তো শেষ" প্রস্তাবের কোনো পুরোনো উৎস নেই, তাই সেই অংশ unavailable থাকে। */
export function buildFallbackPending(parts: FallbackParts): PendingData {
  const ov = parts.overview;
  const sections: Record<PendingSectionKey, PendingSection> = {
    // প্রস্তাবিত কাজও তালিকায় থাকে, কিন্তু "প্রস্তাবিত — নিশ্চিত নয়" ব্যাজসহ (সার্ভারের মতোই)।
    tasks: parts.tasksOpen === null
      ? { count: ov?.tasks_open ?? null, items: [], unavailable: ov?.tasks_open === undefined }
      : { count: parts.tasksOpen.length, items: parts.tasksOpen.map(taskToItem), unavailable: false },
    waiting: parts.waiting === null
      ? { count: ov?.waiting ?? null, items: [], unavailable: ov?.waiting === undefined }
      : { count: parts.waiting.total, items: parts.waiting.items.map((c, i) => contactToItem(c, 'waiting', i)), unavailable: false },
    held: parts.held === null
      ? (ov?.alerts_held
        ? { count: ov.alerts_held.count, items: ov.alerts_held.items.map((it, i) => ({ key: `held-${it.cid ?? it.contact_id ?? i}`, title: it.who, detail: it.why || null, ts: it.ts, priority: it.priority, contactId: it.cid ?? it.contact_id ?? null })), unavailable: false }
        : unavailableSection())
      : { count: parts.held.count, items: parts.held.items.map((it, i) => ({ key: `held-${it.cid ?? it.contact_id ?? i}`, title: it.who, detail: it.why || null, ts: it.ts, priority: it.p, contactId: it.cid ?? it.contact_id ?? null })), unavailable: false },
    drafts: parts.drafts === null
      ? { count: ov?.drafts ?? null, items: [], unavailable: ov?.drafts === undefined }
      : { count: parts.drafts.total, items: parts.drafts.items.map((c, i) => contactToItem(c, 'drafts', i)), unavailable: false },
    failed: parts.failed === null
      ? { count: ov?.failed_24h ?? null, items: [], unavailable: ov?.failed_24h === undefined }
      : { count: parts.failed.total, items: parts.failed.items.map((c, i) => contactToItem(c, 'failed', i)), unavailable: false },
    suggestions: unavailableSection(),
  };
  return { source: 'fallback', at: null, sections, total: pendingTotal(sections) };
}

async function settled<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch { return null; }
}

/** Pending তালিকা আনে: /admin/wa/pending থাকলে সার্ভারেরটা, না থাকলে (404) পুরোনো
 *  এন্ডপয়েন্টগুলো থেকে fallback। অন্য কোনো ত্রুটি (নেট নেই, ৫০০) সত্যি করে
 *  ছোড়া হয় — fallback দিয়ে ঢাকা হয় না। */
export async function loadPending(): Promise<PendingData> {
  try {
    const raw = await va.pending();
    return normalizePending(raw);
  } catch (e) {
    if (!(e instanceof VaError) || e.status !== 404) throw e;
  }
  const [overview, tasksOpen, held, waiting, drafts, failed] = await Promise.all([
    settled(va.overview()),
    settled(va.tasks('open')),
    settled(va.heldAlerts()),
    settled(va.contacts('waiting', '', 1)),
    settled(va.contacts('drafts', '', 1)),
    settled(va.contacts('failed', '', 1)),
  ]);
  return buildFallbackPending({ overview, tasksOpen, held, waiting, drafts, failed });
}
