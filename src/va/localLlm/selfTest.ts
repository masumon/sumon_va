/**
 * Owner 2026-12-17: "ফোনের লোকাল AI সত্যি কাজ করছে কি না যাচাই হবে — সফল হলে তবেই স্বয়ংক্রিয়ভাবে যুক্ত হবে।"
 * A downloaded, hash-checked file is not proof that it answers. This asks the model two fixed questions on the
 * phone itself and connects it (PREF_ONDEVICE_ENABLED) only when both answers are right and arrive in time.
 * The pass is remembered per model id, so a different / re-downloaded model is tested again.
 */
import { deviceMemory, thermalStatus } from '../../../modules/va-bridge';
import { PREF_ONDEVICE_ENABLED, readJsonPref, writeBoolPref, writeJsonPref, type PrefDb } from '../localPrefs';
import { HEAT_THERMAL_STOP } from '../onDevice';
import { verifiedModel } from './installer';
import { OWNER_EXAMPLES, OWNER_SYSTEM } from './prompts';
import { askLocal } from './runtime';

export const PREF_LOCAL_SELFTEST = 'pref:ondevice_selftest';

export type SelfTestResult = { ok: boolean; modelId: string | null; at: number; ms: number; whyBn: string };

const PROBES: { q: string; ok: (a: string) => boolean }[] = [
  { q: 'দুই আর তিন যোগ করলে কত হয়? শুধু সংখ্যাটি লিখো।', ok: (a) => /(^|\D)(5|৫)(\D|$)|পাঁচ/.test(a) },
  { q: 'বাংলাদেশের রাজধানীর নাম কী? এক শব্দে লিখো।', ok: (a) => /ঢাকা|dhaka/i.test(a) },
];

/**
 * Owner 2026-12-20: "লোকাল মডেল সুন্দর ও বাস্তব উত্তর" — a model that turns
 * "Monir bhai ke bolo kal dupur 2 tay dekha hobe" into something else is NOT connected.
 * Asked exactly the way the chat draft asks (same instructions + examples).
 */
const MEANING_PROBE = {
  user: 'সুমন ভাই চান: Monir bhai ke bolo kal dupur 2 tay dekha hobe',
  ok: (a: string) => /(^|\D)(2|২)(\D|$)|দুই/.test(a) && /দুপুর/.test(a) && /[\u0980-\u09FF]/.test(a) && !/[A-Za-z]{4,}/.test(a.replace(/Monir/gi, '')),
};

/** Pure check used by tests: every probe answered and right. */
export function judgeAnswers(answers: string[]): boolean {
  return answers.length === PROBES.length + 1
    && answers.slice(0, PROBES.length).every((a, i) => !!a && PROBES[i]!.ok(a))
    && MEANING_PROBE.ok(answers[PROBES.length] ?? '');
}

export async function lastSelfTest(db: PrefDb): Promise<SelfTestResult | null> {
  return readJsonPref<SelfTestResult>(db, PREF_LOCAL_SELFTEST);
}

/** True only when the installed model is the one that passed the real test. */
export async function localBrainProven(db: PrefDb): Promise<boolean> {
  const [t, v] = await Promise.all([lastSelfTest(db), verifiedModel(db)]);
  return !!(t?.ok && v && t.modelId === v.model.id);
}

export async function runSelfTest(db: PrefDb): Promise<SelfTestResult> {
  const started = Date.now();
  const done = async (ok: boolean, modelId: string | null, whyBn: string): Promise<SelfTestResult> => {
    const r: SelfTestResult = { ok, modelId, at: Date.now(), ms: Date.now() - started, whyBn };
    await writeJsonPref(db, PREF_LOCAL_SELFTEST, r);
    await writeBoolPref(db, PREF_ONDEVICE_ENABLED, ok); // connected automatically only on a real pass
    return r;
  };
  const v = await verifiedModel(db);
  if (!v) return done(false, null, 'ফোনের বুদ্ধি এখনো নামানো হয়নি');
  if (thermalStatus() >= HEAT_THERMAL_STOP) return done(false, v.model.id, 'ফোন বেশি গরম — ঠান্ডা হলে আবার পরীক্ষা করুন');
  const answers: string[] = [];
  try {
    for (const p of PROBES) {
      answers.push(await askLocal(v.model, v.uri, deviceMemory()?.cores ?? 4, {
        system: 'তুমি একজন সহকারী। খুব ছোট করে, শুধু উত্তরটা লেখো।', user: p.q, maxTokens: 24, timeoutMs: 60_000,
      }));
    }
    answers.push(await askLocal(v.model, v.uri, deviceMemory()?.cores ?? 4, {
      system: OWNER_SYSTEM, examples: OWNER_EXAMPLES, temperature: 0.3, user: MEANING_PROBE.user, maxTokens: 80, timeoutMs: 90_000,
    }));
  } catch {
    return done(false, v.model.id, 'ফোনের বুদ্ধি চালু হলো না বা সময়মতো উত্তর দিল না');
  }
  return judgeAnswers(answers)
    ? done(true, v.model.id, '')
    : done(false, v.model.id, 'ফোনের বুদ্ধি ভুল উত্তর দিয়েছে — তাই যুক্ত করা হয়নি');
}
