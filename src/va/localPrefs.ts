/**
 * ফোনে রাখা ছোট সুইচগুলো (ফোনের ছোট মডেল, FCM জাগানো) — SQLite app_preferences-এ।
 * সার্ভারের কনফিগ নয়: এগুলো এই ফোনের সিদ্ধান্ত, সার্ভার ডাউন থাকলেও থাকতে হবে।
 * db যেকোনো { getFirstAsync, runAsync } আকৃতির অবজেক্ট হতে পারে — jest-এ নকল db দিয়ে পরীক্ষা করা যায়।
 */

type PrefDb = {
  getFirstAsync: (sql: string, params: (string | number | null)[]) => Promise<{ value: string } | null | undefined>;
  runAsync: (sql: string, params: (string | number | null)[]) => Promise<unknown>;
};

export async function readPref(db: PrefDb, key: string): Promise<string | null> {
  try {
    const row = await db.getFirstAsync('SELECT value FROM app_preferences WHERE key = ?', [key]);
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function writePref(db: PrefDb, key: string, value: string): Promise<boolean> {
  try {
    await db.runAsync('INSERT OR REPLACE INTO app_preferences (key, value) VALUES (?, ?)', [key, value]);
    return true;
  } catch {
    return false;
  }
}

export async function readBoolPref(db: PrefDb, key: string, fallback = false): Promise<boolean> {
  const v = await readPref(db, key);
  if (v === '1') return true;
  if (v === '0') return false;
  return fallback;
}

export async function writeBoolPref(db: PrefDb, key: string, value: boolean): Promise<boolean> {
  return writePref(db, key, value ? '1' : '0');
}

export const PREF_ONDEVICE_ENABLED = 'pref:ondevice_enabled';
export const PREF_FCM_WAKE = 'pref:fcm_wake';
export const PREF_VIVO_DONE = 'pref:vivo_done';
