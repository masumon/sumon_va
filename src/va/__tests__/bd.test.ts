/** Audit F5: Bangla digit + placeholder helpers used on nearly every screen. */
import { describe, expect, it } from '@jest/globals';
import { bd, fillOwner, num } from '../bd';

describe('bd / num', () => {
  it('converts Latin digits to Bangla digits and leaves other characters alone', () => {
    expect(bd(12)).toBe('১২');
    expect(bd('Order 407, total 1,250')).toBe('Order ৪০৭, total ১,২৫০');
    expect(bd('no digits')).toBe('no digits');
    expect(bd(0)).toBe('০');
  });

  it('num respects the language switch', () => {
    expect(num(25, true)).toBe('২৫');
    expect(num(25, false)).toBe('25');
  });
});

describe('fillOwner', () => {
  it('fills the {owner} placeholder and falls back to a friendly name', () => {
    expect(fillOwner('{owner} এখন ব্যস্ত', 'Rahim')).toBe('Rahim এখন ব্যস্ত');
    expect(fillOwner('{owner} এখন ব্যস্ত', '')).toBe('সুমন ভাই এখন ব্যস্ত');
    expect(fillOwner('{owner} is busy', null, { bn: false })).toBe('Sumon is busy');
  });

  it('never repeats the owner name an older draft already prefixed', () => {
    expect(fillOwner('সুমন ভাই {owner} এখন ঘুমাচ্ছেন।', 'সুমন ভাই')).toBe('সুমন ভাই এখন ঘুমাচ্ছেন।');
  });

  it('fills assistant/reply_by only when provided', () => {
    expect(fillOwner('আমি {assistant}', 'X', { assistant: 'সহকারী' })).toBe('আমি সহকারী');
    expect(fillOwner('আমি {assistant}', 'X')).toBe('আমি {assistant}');
  });
});
