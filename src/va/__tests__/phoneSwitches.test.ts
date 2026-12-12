import { describe, expect, test } from '@jest/globals';
import { phoneSwitchState } from '../phoneSwitches';
import { PERMISSIONS, specialDefs } from '../permissions';
import type { BridgeStatus } from '../../../modules/va-bridge';

describe('phoneSwitchState (Accessibility + ব্যাটারি, এক কার্ড)', () => {
  test('দুটোই চালু থাকলে bothOn, কিছু বাকি নেই', () => {
    expect(phoneSwitchState({ accessibilityOn: true, batteryExempt: true }))
      .toEqual({ accessibilityOn: true, batteryOn: true, bothOn: true, missing: [] });
  });

  test('যেটা বন্ধ, ঠিক সেটাই বাকি বলে — ভান করে না', () => {
    expect(phoneSwitchState({ accessibilityOn: false, batteryExempt: true }).missing).toEqual(['accessibility']);
    expect(phoneSwitchState({ accessibilityOn: true, batteryExempt: false }).missing).toEqual(['battery']);
    expect(phoneSwitchState({ accessibilityOn: false, batteryExempt: false }).missing).toEqual(['accessibility', 'battery']);
  });

  test('পুরোনো বিল্ডে accessibilityOn না থাকলে isAccessibilityEnabled()-এর উত্তরটাই সত্য', () => {
    expect(phoneSwitchState({ batteryExempt: true }, true).accessibilityOn).toBe(true);
    expect(phoneSwitchState({ batteryExempt: true }, false).accessibilityOn).toBe(false);
    expect(phoneSwitchState({ batteryExempt: true }).accessibilityOn).toBe(false);
    // নতুন বিল্ডের উত্তর থাকলে fallback উপেক্ষা হয়
    expect(phoneSwitchState({ accessibilityOn: false, batteryExempt: true }, true).accessibilityOn).toBe(false);
  });
});

describe('অনুমতি তালিকায় Accessibility ধাপ', () => {
  const def = PERMISSIONS.find((p) => p.key === 'accessibility');

  test('তালিকায় আছে, সেটিংস খোলার বোতামসহ, আর বিশেষ-অনুমতি হাঁটায়ও আসে', () => {
    expect(def).toBeTruthy();
    expect(typeof def?.open).toBe('function');
    expect(specialDefs().map((d) => d.key)).toContain('accessibility');
  });

  test('ok() আসল অবস্থা পড়ে — চালু হলেই টিক, বন্ধ হলে নয়', () => {
    const base = { batteryExempt: true } as BridgeStatus;
    expect(def?.ok({ ...base, accessibilityOn: true })).toBe(true);
    expect(def?.ok({ ...base, accessibilityOn: false })).toBe(false);
    expect(def?.ok(base)).toBe(false);
  });
});
