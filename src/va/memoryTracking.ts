import { request } from '../../modules/va-bridge';
import { VaError } from './api';
import { resolveHttpErrorMessage } from './errors';

/**
 * Memory + Tracking client. Kept in its own file (not src/va/api.ts) so it
 * never collides with parallel follow-up work on the shared API client.
 * Same transport as api.ts: the native bridge, device token never in JS.
 */

export type MemoryFact = {
  id: string; text: string; source: string; confidence: string;
  provenance: string; status: string; at: string; inferred: boolean;
};
export type MemoryDecision = { id: string; text: string; status: 'open' | 'done'; at: string; done_at: string | null };
export type PersonMemory = {
  contact_id: string; name: string; phone: string | null; category: string | null;
  is_family: boolean; is_private: boolean;
  facts: MemoryFact[];
  person_profile: Record<string, unknown>;
  decisions: MemoryDecision[];
  counts: { facts: number; decisions_open: number; decisions_done: number; examples: number; tasks_open: number; tasks_done: number };
  ai_note: string;
};

export type TrackingStatus = 'done' | 'abandoned' | 'stuck' | 'overdue' | 'due_soon' | 'open' | 'no_due' | 'proposed';
export type TrackingItem = {
  id: string; title: string; due_at: string | null; is_done: boolean; source: string;
  contact_id: string | null; who: string | null; status: TrackingStatus; days_overdue: number;
};
export type TrackingOverview = {
  counts: Record<TrackingStatus | 'total', number>;
  by_contact: { contact_id: string | null; who: string | null; open: number; overdue: number; stuck: number; done: number; abandoned: number; proposed?: number }[];
  lists: { stuck: TrackingItem[]; overdue: TrackingItem[]; due_soon: TrackingItem[]; no_due: TrackingItem[]; open: TrackingItem[]; done: TrackingItem[]; abandoned: TrackingItem[]; proposed?: TrackingItem[] };
};

type Envelope<T> = { data: T; message?: string };

async function mtCall<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const r = await request<Envelope<T> & { detail?: unknown }>(method, path, body);
  if (r.status === 0) throw new VaError(0, 'সহকারীর সিস্টেমের সাথে সংযোগ হয়নি। ইন্টারনেট চালু করে আবার চেষ্টা করুন', 'offline');
  if (r.status === 401) throw new VaError(401, 'এই ফোনের অনুমতি বাতিল হয়েছে বা মেয়াদ শেষ। আবার জোড়া লাগান');
  if (r.status < 200 || r.status >= 300) {
    const detail = (r.data as { detail?: unknown } | null)?.detail;
    throw new VaError(r.status, resolveHttpErrorMessage(r.status, detail));
  }
  return (r.data as Envelope<T>).data;
}

export const memoryTracking = {
  memory: (id: string) => mtCall<PersonMemory>('GET', `/admin/wa/memory/${id}`),
  addDecision: (id: string, text: string) => mtCall<{ id: string }>('POST', `/admin/wa/memory/${id}/decisions`, { text }),
  completeDecision: (id: string, did: string) => mtCall<unknown>('POST', `/admin/wa/memory/${id}/decisions/${did}/done`),
  deleteDecision: (id: string, did: string) => mtCall<unknown>('DELETE', `/admin/wa/memory/${id}/decisions/${did}`),
  consolidate: (id: string) => mtCall<{ merged: number; superseded: number; archived: number }>('POST', `/admin/wa/memory/${id}/consolidate`),
  tracking: () => mtCall<TrackingOverview>('GET', '/admin/wa/tracking'),
};

/** Bangla label for a tracking status (pure — unit-tested). */
export function statusLabel(status: TrackingStatus, bn: boolean): string {
  const map: Record<TrackingStatus, { bn: string; en: string }> = {
    done: { bn: 'শেষ', en: 'Done' },
    abandoned: { bn: 'পরিত্যক্ত', en: 'Abandoned' },
    stuck: { bn: 'আটকে আছে', en: 'Stuck' },
    overdue: { bn: 'দেরি হচ্ছে', en: 'Overdue' },
    due_soon: { bn: 'শিগগির', en: 'Due soon' },
    open: { bn: 'বাকি', en: 'Pending' },
    no_due: { bn: 'তারিখ নেই', en: 'No date' },
    proposed: { bn: 'সহকারীর প্রস্তাব', en: 'Proposed' },
  };
  return bn ? map[status].bn : map[status].en;
}

/** Count items per status (pure — unit-tested). Same rule as the server: one status per task. */
export function countStatuses(items: TrackingItem[]): Record<TrackingStatus | 'total', number> {
  const counts: Record<TrackingStatus | 'total', number> = {
    total: items.length, done: 0, abandoned: 0, stuck: 0, overdue: 0, due_soon: 0, open: 0, no_due: 0, proposed: 0,
  };
  for (const it of items) counts[it.status] += 1;
  return counts;
}
