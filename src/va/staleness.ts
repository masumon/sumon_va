/**
 * Overview snapshot + staleness (pure logic, unit-tested).
 *
 * Only counts are ever snapshotted — never names, previews, held-alert items,
 * or any other PII — so the snapshot is safe to keep on disk and lets Home say
 * honestly "this is the last known count, from X ago" when the server cannot
 * be reached, instead of showing old numbers as if they were live (or a blank).
 */
import type { Overview } from './api';

export type OverviewCounts = {
  waiting: number;
  urgent: number;
  drafts: number;
  queued: number;
  failed_24h: number;
  tasks_open: number;
  tasks_late: number;
  held: number;
  /** Optional on older servers; null when the server did not send it. */
  sent_today: number | null;
};

export type OverviewCountsSnapshot = {
  /** Epoch ms when these counts were last confirmed by a successful fetch. */
  savedAt: number;
  counts: OverviewCounts;
};

/** Poll is 30 s and the API cache is 20 s, so under ~90 s is still "current". */
export const OVERVIEW_FRESH_MS = 90_000;
/** Past this, counts must be labelled old, not just "not fresh". */
export const OVERVIEW_OLD_MS = 15 * 60_000;

function countOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
}

/** Build a counts-only snapshot from an overview payload; null if it is malformed. */
export function overviewCountsSnapshot(o: Overview, now: number): OverviewCountsSnapshot | null {
  if (!o || !Number.isFinite(now) || now <= 0) return null;
  const waiting = countOrNull(o.waiting);
  const urgent = countOrNull(o.urgent);
  const drafts = countOrNull(o.drafts);
  const queued = countOrNull(o.queued);
  const failed = countOrNull(o.failed_24h);
  const tasksOpen = countOrNull(o.tasks_open);
  const tasksLate = countOrNull(o.tasks_late);
  if (waiting === null || urgent === null || drafts === null || queued === null
    || failed === null || tasksOpen === null || tasksLate === null) return null;
  return {
    savedAt: now,
    counts: {
      waiting,
      urgent,
      drafts,
      queued,
      failed_24h: failed,
      tasks_open: tasksOpen,
      tasks_late: tasksLate,
      held: countOrNull(o.alerts_held?.count) ?? 0,
      sent_today: countOrNull(o.sent_today),
    },
  };
}

/**
 * Parse a stored snapshot. Only the known count fields are picked out — any
 * extra field that somehow got stored (names, items, previews) is dropped,
 * never passed through.
 */
export function parseOverviewCountsSnapshot(raw: string | null | undefined): OverviewCountsSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const p = parsed as { savedAt?: unknown; counts?: unknown };
  const savedAt = typeof p.savedAt === 'number' && Number.isFinite(p.savedAt) && p.savedAt > 0 ? p.savedAt : null;
  if (savedAt === null || !p.counts || typeof p.counts !== 'object') return null;
  const c = p.counts as Record<string, unknown>;
  const waiting = countOrNull(c.waiting);
  const urgent = countOrNull(c.urgent);
  const drafts = countOrNull(c.drafts);
  const queued = countOrNull(c.queued);
  const failed = countOrNull(c.failed_24h);
  const tasksOpen = countOrNull(c.tasks_open);
  const tasksLate = countOrNull(c.tasks_late);
  const held = countOrNull(c.held);
  if (waiting === null || urgent === null || drafts === null || queued === null
    || failed === null || tasksOpen === null || tasksLate === null || held === null) return null;
  return {
    savedAt,
    counts: {
      waiting, urgent, drafts, queued, failed_24h: failed,
      tasks_open: tasksOpen, tasks_late: tasksLate, held,
      sent_today: countOrNull(c.sent_today),
    },
  };
}

export type StalenessLevel = 'fresh' | 'stale' | 'old' | 'unknown';

export function stalenessLevel(updatedAt: number | null | undefined, now: number): StalenessLevel {
  if (!updatedAt || !Number.isFinite(updatedAt) || updatedAt <= 0) return 'unknown';
  const age = now - updatedAt;
  if (age < 0) return 'fresh'; // clock moved backwards; do not claim the data is old
  if (age <= OVERVIEW_FRESH_MS) return 'fresh';
  if (age <= OVERVIEW_OLD_MS) return 'stale';
  return 'old';
}

/** "এইমাত্র" / "৫ মিনিট আগে" / "just now" / "5 min ago" — fmt localises the digits. */
export function snapshotAgeLabel(
  updatedAt: number | null | undefined,
  now: number,
  bn: boolean,
  fmt: (v: number) => string = String,
): string {
  if (!updatedAt || !Number.isFinite(updatedAt) || updatedAt <= 0) return bn ? 'সময় জানা নেই' : 'time unknown';
  const ageMs = Math.max(0, now - updatedAt);
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 1) return bn ? 'এইমাত্র' : 'just now';
  if (minutes < 60) return bn ? `${fmt(minutes)} মিনিট আগে` : `${fmt(minutes)} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return bn ? `${fmt(hours)} ঘণ্টা আগে` : `${fmt(hours)} h ago`;
  const days = Math.floor(hours / 24);
  return bn ? `${fmt(days)} দিন আগে` : `${fmt(days)} d ago`;
}
