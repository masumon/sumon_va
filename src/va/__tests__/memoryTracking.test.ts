/** Memory + Tracking client helpers: status labels and per-status counts. */
import { describe, expect, it } from '@jest/globals';
import { countStatuses, statusLabel, type TrackingItem } from '../memoryTracking';

const item = (status: TrackingItem['status']): TrackingItem => ({
  id: `${status}-1`, title: 'কাজ', due_at: null, is_done: status === 'done',
  source: 'manual', contact_id: null, who: null, status, days_overdue: 0,
});

describe('statusLabel', () => {
  it('labels every status in Bangla and English', () => {
    expect(statusLabel('stuck', true)).toBe('আটকে আছে');
    expect(statusLabel('stuck', false)).toBe('Stuck');
    expect(statusLabel('abandoned', true)).toBe('পরিত্যক্ত');
    expect(statusLabel('abandoned', false)).toBe('Abandoned');
    expect(statusLabel('overdue', true)).toBe('দেরি হচ্ছে');
    expect(statusLabel('due_soon', true)).toBe('শিগগির');
    expect(statusLabel('done', true)).toBe('শেষ');
    expect(statusLabel('no_due', false)).toBe('No date');
  });
});

describe('countStatuses', () => {
  it('counts one status per task and the total', () => {
    const counts = countStatuses([
      item('done'), item('abandoned'), item('stuck'), item('overdue'), item('due_soon'), item('open'), item('no_due'),
    ]);
    expect(counts).toEqual({ total: 7, done: 1, abandoned: 1, stuck: 1, overdue: 1, due_soon: 1, open: 1, no_due: 1, proposed: 0 });
  });

  it('counts an empty list as all zeros', () => {
    expect(countStatuses([])).toEqual({ total: 0, done: 0, abandoned: 0, stuck: 0, overdue: 0, due_soon: 0, open: 0, no_due: 0, proposed: 0 });
  });
});
