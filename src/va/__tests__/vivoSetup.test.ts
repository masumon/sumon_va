import { describe, expect, test } from '@jest/globals';
import { VIVO_STEPS, fcmEffective, fcmNoteBn, vivoDoneCount, vivoStepDone } from '../vivoSetup';

describe('vivoSetup (Phase 10 — Vivo চেকলিস্ট + FCM)', () => {
  test('চার ধাপই আছে — High background power, অটোস্টার্ট, Recents লক, ব্যাটারি ছাড়', () => {
    expect(VIVO_STEPS.map((s) => s.key)).toEqual([
      'high-bg-power',
      'autostart',
      'recents-lock',
      'battery-unrestricted',
    ]);
    for (const s of VIVO_STEPS) {
      expect(s.titleBn.length).toBeGreaterThan(3);
      expect(s.howBn.length).toBeGreaterThan(0);
    }
  });

  test('ব্যাটারি ছাড় ব্রিজ থেকে পড়া যায়; বাকিগুলো মালিকের টিক — ভান করা হয় না', () => {
    expect(vivoStepDone('battery-unrestricted', { batteryExempt: true, serviceAlive: true })).toBe(true);
    expect(vivoStepDone('battery-unrestricted', { batteryExempt: false, serviceAlive: false })).toBe(false);
    expect(vivoStepDone('autostart', { batteryExempt: true, serviceAlive: true })).toBeNull();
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
    expect(fcmNoteBn({ switchOn: true, firebaseConfigured: false })).toContain('Firebase এখনো বসানো হয়নি');
  });
});
