import type { Contact } from './api';

/**
 * Home "আপনার সিদ্ধান্ত লাগবে": family members with unread messages, then other urgent people,
 * then everyone with a ready reply — each person ONCE, in that order.
 */
export function decisionList(family: Contact[], urgent: Contact[], drafts: Contact[]): Contact[] {
  const seen = new Set<string>();
  const ordered = [...family.filter((x) => x.unread > 0), ...urgent.filter((x) => !x.is_family), ...drafts];
  return ordered.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}
