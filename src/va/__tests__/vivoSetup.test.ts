import { describe, expect, test } from '@jest/globals';
import { VIVO_STEPS, fcmEffective, fcmNoteBn, vivoDoneCount, vivoStepDone } from '../vivoSetup';

describe('vivoSetup (Phase 10 — Vivo চেকলিস্ট + FCM)', () => {
  test('পাঁচ ধাপ, পেজ অনুযায়ী সাজানো — ব্যাটারির দুটি, অ্যাপ-তথ্যের দুটি (Pause-if-unused সহ), শেষে Recents', () => {
    expect(VIVO_STEPS.map((s) => s.key)).toEqual([
      'high-bg-power',
      'battery-unrestricted',
      'autostart',
      'pause-if-unused',
      'recents-lock',
    ]);
    for (const s of VIVO_STEPS) {
      expect(s.titleBn.length).toBeGreaterThan(3);
      expect(s.howBn.length).toBeGreaterThan(0);
      expect(s.howBn.length).toBeLessThanOrEqual(2); // পরিষ্কার ধাপ: কোথায় যাবেন + কী করবেন
    }
    const pause = VIVO_STEPS.find((s) => s.key === 'pause-if-unused');
    expect(pause?.open).toBe('app');
    expect(pause?.howBn.join(' ')).toContain('Pause app activity if unused');
    expect(pause?.howBn.join(' ')).toContain('বন্ধ করুন');
    expect(pause?.doneLabelBn).toContain('বন্ধ');
  });

  test('অটোস্টার্ট ও High background power ধাপে আসল Vivo পাতা খোলে — অ্যাপ-তথ্যের ভুল পথ নয়', () => {
    const autostart = VIVO_STEPS.find((s) => s.key === 'autostart');
    expect(autostart?.open).toBe('autostart');
    const autostartHow = autostart?.howBn.join(' ') ?? '';
    expect(autostartHow).toContain('Autostart');
    expect(autostartHow).toContain('খুঁজুন');
    expect(autostartHow).not.toContain('সেটিংস → অ্যাপ → এই অ্যাপ → অটোস্টার্ট');

    const highBg = VIVO_STEPS.find((s) => s.key === 'high-bg-power');
    expect(highBg?.open).toBe('vivoPower');
    expect(highBg?.howBn.join(' ') ?? '').toContain('Background power consumption management');
  });

  test('ব্যাটারি ছাড় ব্রিজ থেকে পড়া যায়; বাকিগুলো মালিকের টিক — ভান করা হয় না', () => {
    expect(vivoStepDone('battery-unrestricted', { batteryExempt: true, serviceAlive: true })).toBe(true);
    expect(vivoStepDone('battery-unrestricted', { batteryExempt: false, serviceAlive: false })).toBe(false);
    expect(vivoStepDone('autostart', { batteryExempt: true, serviceAlive: true })).toBeNull();
    expect(vivoStepDone('pause-if-unused', { batteryExempt: true, serviceAlive: true })).toBeNull();
    expect(vivoStepDone('recents-lock', { batteryExempt: true, serviceAlive: true })).toBeNull();
    expect(vivoDoneCount([
      { key: 'battery-unrestricted', done: true },
      { key: 'autostart', done: null },
    ])).toBe(1);
  });

  test('FCM: Firebase না থাকলে সুইচ চালু থাকলেও কিছু হয় না (inert)', () => {
    expect(fcmEffective({ switchOn: true, firebaseConfigured: false })).toBe(false);
    expect(fcmEffective({ switchOn: false, firebaseConfigured: true })).toBe(false);
    expect(fcmEffective({ switchOn: true, firebaseConfigured: true })).toBe(true);
    expect(fcmNoteBn({ switchOn: true, firebaseConfigured: false })).toContain('জাগানোর ব্যবস্থা এখনো বসানো হয়নি');
  });
});
