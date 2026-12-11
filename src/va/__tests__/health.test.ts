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
