/**
 * ইন্টারনেট না থাকলে চ্যাটের "AI লেখক"-এর জন্য ফোনের ছোট AI দিয়ে খসড়া।
 * মডেল বসানো ও চালু না থাকলে, বা ফোন গরম হলে null — তখন আগের মতোই ত্রুটি দেখায়।
 * ফল শুধু খসড়া (লেখার ঘরে বসে); মালিক দেখে পাঠান।
 */
import { deviceMemory, thermalStatus } from '../../../modules/va-bridge';
import { PREF_ONDEVICE_ENABLED, readBoolPref, type PrefDb } from '../localPrefs';
import { HEAT_THERMAL_STOP } from '../onDevice';
import { verifiedModel } from './installer';
import { askLocal } from './runtime';
import { OWNER_EXAMPLES, OWNER_SYSTEM } from './prompts';
import { localBrainProven } from './selfTest';

export type LocalDraftInput = { name: string; lastMessage: string; instruction: string };

export function localDraftPrompt(i: LocalDraftInput): { system: string; user: string; examples: typeof OWNER_EXAMPLES; temperature: number } {
  const lines = [
    i.lastMessage ? `${i.name || 'একজন'} লিখেছেন: "${i.lastMessage.slice(0, 600)}"` : '',
    i.instruction ? `সুমন ভাই চান: ${i.instruction.slice(0, 300)}` : '',
  ].filter(Boolean);
  return { system: OWNER_SYSTEM, user: lines.join('\n'), examples: OWNER_EXAMPLES, temperature: 0.3 };
}

export async function localDraft(db: PrefDb, input: LocalDraftInput): Promise<string | null> {
  if (!input.lastMessage && !input.instruction) return null;
  if (!(await readBoolPref(db, PREF_ONDEVICE_ENABLED, false))) return null;
  if (!(await localBrainProven(db))) return null; // only a model that passed the real on-phone test answers
  if (thermalStatus() >= HEAT_THERMAL_STOP) return null;
  const v = await verifiedModel(db);
  if (!v) return null;
  const text = await askLocal(v.model, v.uri, deviceMemory()?.cores ?? 4, { ...localDraftPrompt(input), maxTokens: 160, timeoutMs: 50_000 });
  return text.replace(/^উত্তর:\s*/, '').replace(/^"|"$/g, '').trim() || null;
}

export type LocalAppContext = {
  status?: string;
  waiting?: number;
  urgent?: number;
  tasksOpen?: number;
  drafts?: number;
};

/**
 * Owner 2026-12-16 ("একটি সমস্যা হলে আরেকটি ধরবে"): when the assistant cannot be reached (no internet / server slow),
 * the "কথা বলুন" page and the voice conversation answer with the phone's own assistant if it is installed and on.
 * Receives the phone's latest cached app snapshot (counts & status) so even offline it stays aware of the app!
 */
export function localAnswerPrompt(question: string, ctx?: LocalAppContext): { system: string; user: string } {
  const ctxBits: string[] = [];
  if (ctx?.status) ctxBits.push(`বর্তমান অবস্থা: ${ctx.status}`);
  if (typeof ctx?.waiting === 'number') ctxBits.push(`উত্তর বাকি: ${ctx.waiting} জন`);
  if (typeof ctx?.urgent === 'number') ctxBits.push(`জরুরি: ${ctx.urgent}টি`);
  if (typeof ctx?.drafts === 'number') ctxBits.push(`খসড়া: ${ctx.drafts}টি`);
  if (typeof ctx?.tasksOpen === 'number') ctxBits.push(`বাকি কাজ: ${ctx.tasksOpen}টি`);
  const snap = ctxBits.length > 0 ? `\nঅ্যাপের সর্বশেষ সংরক্ষিত তথ্য: ${ctxBits.join(' · ')}।` : '';
  return {
    system:
      'তুমি সুমন ভাইয়ের ব্যক্তিগত ভার্চুয়াল সহকারী (SUMONIX AI), এখন ফোনের ভেতরের লোকাল AI হিসেবে চলছ। ' +
      'সুমন ভাই বাংলা, বাংলিশ বা সিলেটিতে বলতে পারেন — আগে মানে বোঝো। সবসময় ছোট (১–৩ বাক্য), গুছানো, সহজ প্রমিত বাংলায় উত্তর দাও; ইংরেজিতে নয়। ' +
      'প্রশ্নের সঙ্গে "অ্যাপের সর্বশেষ সংরক্ষিত তথ্য" দেওয়া থাকলে সেটাই ব্যবহার করে উত্তর দাও; নির্দিষ্ট চ্যাটের ভেতরের লেখা বা দাম জানা না থাকলে বলো "অনলাইন সংযোগ ফিরলে দেখে জানাচ্ছি"। কিছু বানিয়ে বলবে না।',
    user: `${snap ? `${snap}\n` : ''}সুমন ভাই বললেন: "${question.slice(0, 600)}"\nউত্তর:`,
  };
}

export async function localAnswer(db: PrefDb, question: string, ctx?: LocalAppContext): Promise<string | null> {
  if (!question.trim()) return null;
  if (!(await readBoolPref(db, PREF_ONDEVICE_ENABLED, false))) return null;
  if (!(await localBrainProven(db))) return null; // only a model that passed the real on-phone test answers
  if (thermalStatus() >= HEAT_THERMAL_STOP) return null;
  const v = await verifiedModel(db);
  if (!v) return null;
  try {
    const text = await askLocal(v.model, v.uri, deviceMemory()?.cores ?? 4, { ...localAnswerPrompt(question, ctx), maxTokens: 200, timeoutMs: 45_000 });
    return text.replace(/^উত্তর:\s*/, '').replace(/^"|"$/g, '').trim() || null;
  } catch {
    return null;
  }
}

/** True when an error means "could not reach / too slow" (then the phone's own assistant may answer). */
export function isReachError(e: unknown): boolean {
  const k = (e as { kind?: string } | null)?.kind;
  const st = (e as { status?: number } | null)?.status;
  return k === 'offline' || k === 'timeout' || st === 0 || (typeof st === 'number' && st >= 500);
}
