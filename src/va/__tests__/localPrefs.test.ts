import { describe, expect, test } from '@jest/globals';
import { PREF_FCM_WAKE, PREF_ONDEVICE_ENABLED, readBoolPref, readPref, writeBoolPref } from '../localPrefs';

function fakeDb(store: Map<string, string>) {
  return {
    getFirstAsync: async (_sql: string, params: unknown[]) => {
      const v = store.get(String(params[0]));
      return v === undefined ? null : { value: v };
    },
    runAsync: async (_sql: string, params: unknown[]) => {
      store.set(String(params[0]), String(params[1]));
    },
  };
}

describe('localPrefs (ফোনের সুইচ সংরক্ষণ)', () => {
  test('সুইচগুলো ডিফল্টে বন্ধ — ফোনের ছোট মডেল, FCM দুটোই', async () => {
    const db = fakeDb(new Map());
    expect(await readBoolPref(db, PREF_ONDEVICE_ENABLED, false)).toBe(false);
    expect(await readBoolPref(db, PREF_FCM_WAKE, false)).toBe(false);
    expect(await readPref(db, PREF_ONDEVICE_ENABLED)).toBeNull();
  });

  test('লেখা-পড়া ঠিক থাকে', async () => {
    const db = fakeDb(new Map());
    expect(await writeBoolPref(db, PREF_FCM_WAKE, true)).toBe(true);
    expect(await readBoolPref(db, PREF_FCM_WAKE, false)).toBe(true);
    await writeBoolPref(db, PREF_FCM_WAKE, false);
    expect(await readBoolPref(db, PREF_FCM_WAKE, true)).toBe(false);
  });
});
