import { describe, expect, it } from '@jest/globals';
import type { OwnerMemoryEntry } from '../api';
import { filterOwnerMemory, kindsOf, toggleKind } from '../ownerMemory';

const e = (p: Partial<OwnerMemoryEntry>): OwnerMemoryEntry => ({
  id: '1', kind: 'fact', text: 'কথা', created_at: '2026-12-12T00:00:00Z', superseded_by: null, ...p,
});

describe('মালিকের মনে রাখা কথা', () => {
  it('একাধিক ধরন বাছা যায়, শেষটি তোলা যায় না', () => {
    expect(toggleKind(['decision'], 'prohibition')).toEqual(['decision', 'prohibition']);
    expect(toggleKind(['decision', 'prohibition'], 'decision')).toEqual(['prohibition']);
    expect(toggleKind(['decision'], 'decision')).toEqual(['decision']);
  });
  it('পুরোনো এক-ধরনের কথা তালিকা হিসেবে আসে', () => {
    expect(kindsOf(e({ kind: 'preference' }))).toEqual(['preference']);
    expect(kindsOf(e({ kinds: ['fact', 'decision'] }))).toEqual(['fact', 'decision']);
  });
  it('খোঁজা, ধরন ছাঁকনি ও গুরুত্বপূর্ণ আগে', () => {
    const list = [
      e({ id: 'a', text: 'সকালে সারাংশ চাই', kinds: ['preference'] }),
      e({ id: 'b', text: 'গ্রুপে উত্তর দেবে না', kinds: ['decision', 'prohibition'], pinned: true }),
      e({ id: 'c', text: 'দোকান শুক্রবার বন্ধ', kinds: ['fact'] }),
    ];
    expect(filterOwnerMemory(list, '', 'all').map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(filterOwnerMemory(list, 'গ্রুপে', 'all').map((x) => x.id)).toEqual(['b']);
    expect(filterOwnerMemory(list, '', 'prohibition').map((x) => x.id)).toEqual(['b']);
    expect(filterOwnerMemory(list, '', 'pinned').map((x) => x.id)).toEqual(['b']);
    expect(filterOwnerMemory(list, 'নিষেধ', 'all').map((x) => x.id)).toEqual(['b']);
    expect(filterOwnerMemory(list, 'নেই এমন', 'all')).toEqual([]);
  });
});
