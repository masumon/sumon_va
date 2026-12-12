import type { OwnerMemoryEntry, OwnerMemoryKind } from './api';

/** মালিকের মনে রাখা কথা — ধরনগুলো (একটি কথায় এক বা একাধিক ধরন থাকতে পারে)। */
export const OWNER_MEMORY_KINDS: OwnerMemoryKind[] = ['decision', 'preference', 'prohibition', 'fact'];
export const OWNER_MEMORY_KIND_BN: Record<OwnerMemoryKind, string> = {
  decision: 'সিদ্ধান্ত', preference: 'পছন্দ', prohibition: 'নিষেধ', fact: 'তথ্য',
};
export const OWNER_MEMORY_KIND_EN: Record<OwnerMemoryKind, string> = {
  decision: 'Decision', preference: 'Preference', prohibition: 'Never do', fact: 'Fact',
};

/** পুরোনো কথায় শুধু একটি ধরন থাকতে পারে — সবসময় তালিকা হিসেবে দাও। */
export function kindsOf(e: OwnerMemoryEntry): OwnerMemoryKind[] {
  const kinds = (e.kinds ?? []).filter((k) => OWNER_MEMORY_KINDS.includes(k));
  return kinds.length ? kinds : [e.kind];
}

/** ধরন বাছাই: চাপলে যোগ/বাদ, কিন্তু অন্তত একটি থাকতেই হবে। */
export function toggleKind(selected: OwnerMemoryKind[], kind: OwnerMemoryKind): OwnerMemoryKind[] {
  if (selected.includes(kind)) {
    return selected.length > 1 ? selected.filter((k) => k !== kind) : selected;
  }
  return OWNER_MEMORY_KINDS.filter((k) => k === kind || selected.includes(k));
}

export type OwnerMemoryFilter = 'all' | 'pinned' | OwnerMemoryKind;

/** খোঁজা + ছাঁকনি; গুরুত্বপূর্ণগুলো সবার আগে। */
export function filterOwnerMemory(
  entries: OwnerMemoryEntry[], query: string, filter: OwnerMemoryFilter,
): OwnerMemoryEntry[] {
  const q = query.trim().toLowerCase();
  const out = entries.filter((e) => {
    if (filter === 'pinned' && !e.pinned) return false;
    if (filter !== 'all' && filter !== 'pinned' && !kindsOf(e).includes(filter)) return false;
    if (!q) return true;
    const hay = `${e.text} ${kindsOf(e).map((k) => `${OWNER_MEMORY_KIND_BN[k]} ${OWNER_MEMORY_KIND_EN[k]}`).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
  return [...out].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
}
