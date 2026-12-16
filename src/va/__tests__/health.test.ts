import { describe, expect, test } from '@jest/globals';
import type { BridgeStatus } from '../../../modules/va-bridge';
import { computeIssues } from '../health';

const NOW = 1_700_000_000_000;

/** সব জরুরি অনুমতি দেওয়া, সিঙ্ক সদ্য হয়েছে — যাতে শুধু লিসেনারের সমস্যাটাই দেখা যায়। */
function baseBridge(overrides: Partial<BridgeStatus> = {}): BridgeStatus {
  return {
    paired: true,
    notificationAccess: true,
    smsReceive: true,
    smsSend: true,
    phoneState: true,
    callLog: true,
    postNotifications: true,
    batteryExempt: true,
    dndAccess: true,
    serviceAlive: true,
    queued: 0,
    lastOk: NOW,
    lastError: null,
    pollSeconds: 30,
    packages: [],
    accountName: null,
    accountEmail: null,
    activity: false,
    alertUrgent: 0,
    alertImportant: 0,
    alertNormal: 0,
    alertVolume: 0,
    location: false,
    contacts: false,
    storage: false,
    exactAlarm: false,
    fullScreen: false,
    ...overrides,
  };
}

function keys(bridge: BridgeStatus): string[] {
  return computeIssues({ bridge, overview: null, overviewError: null, channels: null, hub: null, now: NOW }).map((i) => i.key);
}

describe('health — লিসেনার যুক্ত না থাকলে সতর্কতা', () => {
  test('অনুমতি চালু কিন্তু লিসেনার যুক্ত নয় → listener-unbound সমস্যা', () => {
    expect(keys(baseBridge({ notificationAccess: true, listenerConnected: false }))).toContain('listener-unbound');
  });

  test('লিসেনার যুক্ত থাকলে কোনো listener-unbound সমস্যা নয়', () => {
    expect(keys(baseBridge({ notificationAccess: true, listenerConnected: true }))).not.toContain('listener-unbound');
  });

  test('পুরোনো বিল্ডে listenerConnected অজানা (undefined) → কোনো সমস্যা ধরা হয় না', () => {
    expect(keys(baseBridge({ notificationAccess: true, listenerConnected: undefined }))).not.toContain('listener-unbound');
  });
});

describe('মালিক ২০২৬-১২-১৬: অ্যাপ খোলার সাথে সাথে "সংযোগ নেই" নয়', () => {
  const inputs = (bridge: BridgeStatus, extra: Partial<Parameters<typeof computeIssues>[0]> = {}) =>
    ({ bridge, overview: null, overviewError: null, channels: null, hub: null, now: NOW, ...extra });

  test('খোলার প্রথম ৪৫ সেকেন্ডে পুরোনো সংযোগের সময় দেখে সতর্কতা নেই', () => {
    const b = baseBridge({ lastOk: NOW - 10 * 60_000, lastError: 'সিঙ্ক ব্যর্থ: SocketTimeoutException' });
    const keys = computeIssues(inputs(b, { sinceOpenMs: 5_000 })).map((i) => i.key);
    expect(keys).not.toContain('sync-stale');
    expect(keys).not.toContain('sync-error');
  });

  test('খোলার পর যোগাযোগ না হলে লাল নয়, শান্ত "যোগ হচ্ছে"', () => {
    const issues = computeIssues(inputs(baseBridge(), { overviewError: 'x', sinceOpenMs: 3_000 }));
    expect(issues.find((i) => i.key === 'connecting')?.severity).toBe('info');
    expect(issues.find((i) => i.key === 'offline')).toBeUndefined();
  });

  test('৩ মিনিটের কম পুরোনো হলে সতর্কতা নেই, ৫ মিনিটের বেশি হলে আছে', () => {
    expect(computeIssues(inputs(baseBridge({ lastOk: NOW - 3 * 60_000 }), { sinceOpenMs: 120_000 })).map((i) => i.key)).not.toContain('sync-stale');
    expect(computeIssues(inputs(baseBridge({ lastOk: NOW - 6 * 60_000 }), { sinceOpenMs: 120_000 })).map((i) => i.key)).toContain('sync-stale');
  });

  test('কারিগরি ভুলের নাম কখনো দেখায় না', () => {
    const b = baseBridge({ lastOk: NOW - 4 * 60_000, lastError: 'সিঙ্ক ব্যর্থ: SocketTimeoutException' });
    const e = computeIssues(inputs(b, { sinceOpenMs: 120_000 })).find((i) => i.key === 'sync-error');
    expect(e?.whyBn).not.toMatch(/Exception/);
  });
});

describe('এমুলেটর ২০২৬-১২-১৬: জরুরি থামানো চালু থাকলে "সব ঠিক" পাতায় তা লেখা থাকে', () => {
  const ov = (extra: Record<string, unknown>) => ({ enabled: true, mode: 'auto', waiting: 0, urgent: 0, drafts: 0, queued: 0, failed_24h: 0, tasks_open: 0, tasks_late: 0, ...extra }) as never;
  const keysFor = (o: unknown) => computeIssues({ bridge: baseBridge(), overview: o as never, overviewError: null, channels: null, hub: null, now: NOW }).map((i) => i.key);

  test('থামানো → "সহকারী থামানো আছে", বোতাম আবার চালানোর পাতায়', () => {
    const issue = computeIssues({ bridge: baseBridge(), overview: ov({ emergency_stop: true }), overviewError: null, channels: null, hub: null, now: NOW }).find((i) => i.key === 'assistant-stopped');
    expect(issue?.bn).toBe('সহকারী থামানো আছে');
    expect(issue?.fix?.route).toBe('/master-plan');
  });
  test('থামানো আর বন্ধ একসাথে দুটো সতর্কতা নয়', () => {
    const k = keysFor(ov({ emergency_stop: true, enabled: false }));
    expect(k).toContain('assistant-stopped');
    expect(k).not.toContain('assistant-off');
  });
  test('চালু থাকলে কোনোটাই নয়', () => {
    const k = keysFor(ov({ emergency_stop: false }));
    expect(k).not.toContain('assistant-stopped');
    expect(k).not.toContain('assistant-off');
  });
});
