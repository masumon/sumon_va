import type { ModelInstallRecord, ModelRecordStore } from './localLlm/modelStore';

/**
 * ফোনে রাখা ছোট সুইচগুলো (ফোনের ছোট মডেল, FCM জাগানো) — SQLite app_preferences-এ।
 * সার্ভারের কনফিগ নয়: এগুলো এই ফোনের সিদ্ধান্ত, সার্ভার ডাউন থাকলেও থাকতে হবে।
 * db যেকোনো { getFirstAsync, runAsync } আকৃতির অবজেক্ট হতে পারে — jest-এ নকল db দিয়ে পরীক্ষা করা যায়।
 */

export type PrefDb = {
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

/** Shadow মূল্যায়নের সুইচ — ডিফল্ট বন্ধ; চালু হলেও shadow draft কখনো পাঠানো হয় না। */
export const PREF_ONDEVICE_SHADOW = 'pref:ondevice_shadow';
/** যাচাই পাস করা মডেলের install record (JSON) — modelStore সবার শেষে লেখে। */
export const PREF_ONDEVICE_MODEL_RECORD = 'pref:ondevice_model_record';
/** মালিক নিজে যে মডেল বেছেছেন (না বাছলে ফোন দেখে নিজে বাছা হয়)। */
export const PREF_ONDEVICE_MODEL_ID = 'pref:ondevice_model_id';

/** JSON pref পড়া — নষ্ট/অর্ধেক JSON হলে null (কখনো আন্দাজে মান বানায় না)। */
export async function readJsonPref<T>(db: PrefDb, key: string): Promise<T | null> {
  const raw = await readPref(db, key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function writeJsonPref(db: PrefDb, key: string, value: unknown): Promise<boolean> {
  let raw: string;
  try {
    raw = JSON.stringify(value);
  } catch {
    return false;
  }
  if (typeof raw !== 'string') return false;
  return writePref(db, key, raw);
}

function isModelInstallRecord(v: unknown): v is ModelInstallRecord {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.modelId === 'string' && r.modelId.length > 0 &&
    typeof r.fileName === 'string' && r.fileName.endsWith('.gguf') &&
    typeof r.revision === 'string' && r.revision.length > 0 &&
    typeof r.exactBytes === 'number' && Number.isSafeInteger(r.exactBytes) && r.exactBytes > 0 &&
    typeof r.sha256 === 'string' && /^[0-9a-f]{64}$/.test(r.sha256) &&
    typeof r.verifiedAt === 'number' && Number.isFinite(r.verifiedAt)
  );
}

/**
 * modelStore-এর record রাখার জায়গা। আকৃতি না মিললে record নেই বলেই ধরা হয়
 * (verify তখন corrupt/not-downloaded দেবে, ready কখনো নয়)।
 */
export function modelRecordStore(db: PrefDb): ModelRecordStore {
  return {
    read: async () => {
      const raw = await readJsonPref<unknown>(db, PREF_ONDEVICE_MODEL_RECORD);
      return isModelInstallRecord(raw) ? raw : null;
    },
    write: async (record) => {
      const ok = await writeJsonPref(db, PREF_ONDEVICE_MODEL_RECORD, record);
      if (!ok) throw new Error('model record write failed');
    },
  };
}
