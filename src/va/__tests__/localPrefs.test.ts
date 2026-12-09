import { describe, expect, test } from '@jest/globals';
import {
  PREF_FCM_WAKE, PREF_ONDEVICE_ENABLED, PREF_ONDEVICE_MODEL_RECORD, PREF_ONDEVICE_SHADOW,
  modelRecordStore, readBoolPref, readJsonPref, readPref, writeBoolPref, writeJsonPref, writePref,
} from '../localPrefs';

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
    expect(await readBoolPref(db, PREF_ONDEVICE_SHADOW, false)).toBe(false);
    expect(await readPref(db, PREF_ONDEVICE_ENABLED)).toBeNull();
  });

  test('লেখা-পড়া ঠিক থাকে', async () => {
    const db = fakeDb(new Map());
    expect(await writeBoolPref(db, PREF_FCM_WAKE, true)).toBe(true);
    expect(await readBoolPref(db, PREF_FCM_WAKE, false)).toBe(true);
    await writeBoolPref(db, PREF_FCM_WAKE, false);
    expect(await readBoolPref(db, PREF_FCM_WAKE, true)).toBe(false);
  });

  test('JSON pref: নষ্ট JSON হলে null, আন্দাজে মান নয়', async () => {
    const db = fakeDb(new Map());
    expect(await writeJsonPref(db, 'k', { a: 1 })).toBe(true);
    expect(await readJsonPref(db, 'k')).toEqual({ a: 1 });
    await writePref(db, 'k', '{broken');
    expect(await readJsonPref(db, 'k')).toBeNull();
  });

  test('model record store: ঠিক আকৃতির record-ই ফেরত আসে', async () => {
    const db = fakeDb(new Map());
    const store = modelRecordStore(db);
    expect(await store.read()).toBeNull();
    const record = {
      modelId: 'qwen3-0.6b-q4_k_m', fileName: 'Qwen3-0.6B.Q4_K_M.gguf',
      revision: 'abc123', exactBytes: 4096, sha256: 'b'.repeat(64), verifiedAt: 42,
    };
    await store.write(record);
    expect(await store.read()).toEqual(record);
    // আকৃতি নষ্ট record = record নেই (verify তখন ready দেবে না)
    await writePref(db, PREF_ONDEVICE_MODEL_RECORD, JSON.stringify({ ...record, sha256: 'nope' }));
    expect(await store.read()).toBeNull();
    await writePref(db, PREF_ONDEVICE_MODEL_RECORD, 'not json');
    expect(await store.read()).toBeNull();
  });
});
