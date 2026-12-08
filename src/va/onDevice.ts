/**
 * Phase 5 — ফোনের ছোট মডেল (on-device small model), সংকীর্ণ কাজে শুধু।
 *
 * নীতিগুলো (গবেষণা প্রতিবেদন §3.6, ফেজ ৫):
 * - মডেল কখনো APK-তে বান্ডল হয় না (৪৮৪ MB) — প্রথম চালুতে ডাউনলোড, সুইচের পেছনে, ডিফল্টে বন্ধ।
 * - শুধু সংকীর্ণ কাজ: বিষয় বাছাই, তারিখ/টাকার অঙ্ক বের করা, ছোট সারাংশ। চূড়ান্ত উত্তর কখনো লেখে না।
 * - ফোন গরম হলে থামে (heat throttling): ডিউটি-সাইকেল + নেটিভ thermal status।
 * - বাংলা/সিলেটি মান যাচাই হয়নি — UI-তে সবসময় "পরীক্ষামূলক" লেখা থাকে।
 *
 * এই ফাইলটায় কোনো নেটিভ/ফাইল/নেটওয়ার্ক কল নেই — শুধু সিদ্ধান্তের যুক্তি, তাই jest-এ
 * সরাসরি পরীক্ষা করা যায়। আসল llama.rn বাইন্ডিং এখনো বসানো হয়নি (প্যাকেজ ইনস্টল নেই,
 * এই VM-এ নেটিভ বিল্ড যাচাই করা যায় না) — `llamaAvailable=false` হলে সব পথই
 * "এই ফোনে নেই" বলে, কখনো ভান করে না।
 */

// গবেষণায় লেখা "Qwen 3.5 0.8B" নামে কোনো প্রকাশিত GGUF পাওয়া যায়নি (2026-12-08 যাচাই) —
// সবচেয়ে কাছের বাস্তব ছোট মডেল Qwen3-0.6B। কোয়ান্ট: Q4_K_M, ~৪৮৪ MB।
export const ON_DEVICE_MODEL = {
  id: 'qwen3-0.6b-q4_k_m',
  labelBn: 'ফোনের ছোট মডেল (Qwen3 0.6B)',
  labelEn: 'On-phone small model (Qwen3 0.6B)',
  fileName: 'Qwen3-0.6B.Q4_K_M.gguf',
  bytes: 484 * 1024 * 1024,
  sizeBn: 'প্রায় ৪৮৪ MB',
  // Hugging Face — QuantFactory/Qwen3-0.6B-GGUF (যাচাই করা রিপো + ফাইল নাম)।
  url: 'https://huggingface.co/QuantFactory/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B.Q4_K_M.gguf',
} as const;

/** llama.rn নেটিভ মডিউল এই বিল্ডে আছে কি না — রানটাইমে ধরা হয়, এখানে শুধু টাইপ। */
export type OnDeviceRuntime = {
  /** মডেল ফাইল থেকে একটা সংকীর্ণ কাজ চালাও; চূড়ান্ত উত্তর চাওয়া যাবে না। */
  runNarrow: (task: NarrowTask, input: string) => Promise<{ ok: boolean; text?: string; error?: string }>;
} | null;

export type NarrowTask = 'classify' | 'extract' | 'summarize';
export const NARROW_TASKS: NarrowTask[] = ['classify', 'extract', 'summarize'];

export const NARROW_TASK_BN: Record<NarrowTask, string> = {
  classify: 'বিষয় বাছাই',
  extract: 'তারিখ/টাকার অঙ্ক বের করা',
  summarize: 'ছোট সারাংশ',
};

/** এই তিনটা কাজের বাইরে ফোনের মডেলকে কিছু করতে দেওয়া হয় না — বিশেষ করে উত্তর লেখা নয়। */
export function isNarrowTask(t: string): t is NarrowTask {
  return (NARROW_TASKS as string[]).includes(t);
}

export type OnDeviceState =
  | 'unavailable' // llama.rn নেটিভ মডিউল এই বিল্ডে নেই
  | 'off' // সুইচ বন্ধ
  | 'not-downloaded' // সুইচ চালু, মডেল ফাইল এখনো নামানো হয়নি
  | 'downloading' // মডেল নামছে
  | 'ready' // চালু, ব্যবহার করা যাবে
  | 'hot' // ফোন গরম — আপাতত থেমে আছে
  | 'error'; // ডাউনলোড/চালু করতে সমস্যা

export function describeOnDeviceState(state: OnDeviceState, bn: boolean): string {
  const map: Record<OnDeviceState, [string, string]> = {
    unavailable: ['এই ফোনের অ্যাপে ছোট মডেলের অংশ নেই', 'Small model is not in this build'],
    off: ['ফোনের ছোট মডেল বন্ধ আছে', 'On-phone model is off'],
    'not-downloaded': ['মডেল এখনো নামানো হয়নি (প্রায় ৪৮৪ MB)', 'Model not downloaded yet (~484 MB)'],
    downloading: ['মডেল নামছে…', 'Downloading model…'],
    ready: ['ফোনের ছোট মডেল তৈরি ✓', 'On-phone model ready ✓'],
    hot: ['ফোন গরম হয়ে গেছে — ঠান্ডা হলে আবার চলবে', 'Phone is hot — resumes when cool'],
    error: ['ছোট মডেল চালু হয়নি — আবার চেষ্টা করুন', 'Small model failed to start — try again'],
  };
  return bn ? map[state][0] : map[state][1];
}

/** সুইচ + ফাইল + তাপ — এই তিনটা থেকে বর্তমান অবস্থা। */
export function onDeviceState(args: {
  llamaAvailable: boolean;
  enabled: boolean;
  fileExists: boolean;
  downloading: boolean;
  hot: boolean;
  error: boolean;
}): OnDeviceState {
  if (!args.llamaAvailable) return 'unavailable';
  if (!args.enabled) return 'off';
  if (args.hot) return 'hot';
  if (args.error) return 'error';
  if (args.downloading) return 'downloading';
  if (!args.fileExists) return 'not-downloaded';
  return 'ready';
}

/**
 * Heat throttling — গরম হলে থামার ব্যবস্থা (দুটো স্তর):
 * ১) ডিউটি-সাইকেল: ১০ মিনিটে সর্বোচ্চ ১০ বার, তারপর ৫ মিনিট বিরতি।
 * ২) নেটিভ তাপমাত্রা (Android PowerManager thermal status): ৩ (severe) বা তার বেশি হলে এখনই থামো।
 * thermalLevel: 0=none, 1=light, 2=moderate, 3=severe, 4=critical, 5=emergency, 6=shutdown (API 29+)।
 */
export const HEAT_MAX_RUNS = 10;
export const HEAT_WINDOW_MS = 10 * 60 * 1000;
export const HEAT_COOLDOWN_MS = 5 * 60 * 1000;
export const HEAT_THERMAL_STOP = 3;

export function shouldThrottle(args: {
  runStartedAt: number[];
  thermalLevel: number;
  nowMs: number;
}): { throttled: boolean; reasonBn: string; reasonEn: string } {
  if (args.thermalLevel >= HEAT_THERMAL_STOP) {
    return { throttled: true, reasonBn: 'ফোন গরম হয়ে গেছে — ঠান্ডা হলে আবার চলবে', reasonEn: 'Phone is hot — resumes when cool' };
  }
  const recent = args.runStartedAt.filter((t) => args.nowMs - t < HEAT_WINDOW_MS);
  if (recent.length >= HEAT_MAX_RUNS) {
    return { throttled: true, reasonBn: 'একটানা বেশি চলেছে — ৫ মিনিট বিরতি নিচ্ছে', reasonEn: 'Ran too much in a row — resting 5 minutes' };
  }
  return { throttled: false, reasonBn: '', reasonEn: '' };
}

/** একটা সংকীর্ণ কাজ চালানোর আগে সব গেট — একটাও না মিললে কাজ হয় না, কারণসহ ফেরত যায়। */
export function narrowTaskGate(args: {
  task: string;
  state: OnDeviceState;
  runtime: OnDeviceRuntime;
  runStartedAt: number[];
  thermalLevel: number;
  nowMs: number;
}): { ok: true } | { ok: false; reasonBn: string; reasonEn: string } {
  if (!isNarrowTask(args.task)) {
    return { ok: false, reasonBn: 'এই কাজ ফোনের মডেলকে দেওয়া যায় না — শুধু বাছাই, তথ্য বের করা আর ছোট সারাংশ', reasonEn: 'Only classification, extraction and short summaries run on-device' };
  }
  if (!args.runtime) {
    return { ok: false, reasonBn: 'এই ফোনের অ্যাপে ছোট মডেলের অংশ নেই', reasonEn: 'Small model is not in this build' };
  }
  if (args.state !== 'ready') {
    return { ok: false, reasonBn: describeOnDeviceState(args.state, true), reasonEn: describeOnDeviceState(args.state, false) };
  }
  const heat = shouldThrottle({ runStartedAt: args.runStartedAt, thermalLevel: args.thermalLevel, nowMs: args.nowMs });
  if (heat.throttled) return { ok: false, reasonBn: heat.reasonBn, reasonEn: heat.reasonEn };
  return { ok: true };
}

/** ভয়েস/ছবি কোথায় যাচ্ছে — পাঠানোর আগেই মালিককে সাদা বাংলায় জানানো (Phase 0)। */
export type MediaRoute = 'on-phone' | 'cloud' | 'cloud-private-blocked';

export function mediaRoute(args: {
  kind: 'voice' | 'photo';
  onDeviceReady: boolean;
  isPrivate: boolean;
  familyAiOn: boolean;
}): MediaRoute {
  // ব্যক্তিগত/পরিবারের ভয়েস-ছবি family_ai ছাড়া কখনো ক্লাউডে যায় না।
  if (args.isPrivate && !args.familyAiOn) return 'cloud-private-blocked';
  if (args.onDeviceReady) return 'on-phone';
  return 'cloud';
}

export function mediaRouteBn(route: MediaRoute, kind: 'voice' | 'photo'): string {
  const what = kind === 'voice' ? 'ভয়েস' : 'ছবি';
  if (route === 'on-phone') return `${what} যাবে: শুধু এই ফোনেই বোঝা হবে, ইন্টারনেটে যাবে না ✓`;
  if (route === 'cloud-private-blocked') return `${what} যাবে: ব্যক্তিগত চ্যাট — ক্লাউডে পাঠানো হবে না, ফোনেই থাকবে`;
  return `${what} যাবে: ইন্টারনেটে (ক্লাউড AI-এর কাছে) — ফোনের ছোট মডেল এখনো তৈরি নয়`;
}

export function mediaRouteText(route: MediaRoute, kind: 'voice' | 'photo', bn: boolean): string {
  if (bn) return mediaRouteBn(route, kind);
  const what = kind === 'voice' ? 'Voice' : 'Photo';
  if (route === 'on-phone') return `${what}: understood on this phone only ✓`;
  if (route === 'cloud-private-blocked') return `${what}: private chat — stays on this phone`;
  return `${what}: sent to cloud AI (on-phone model not ready yet)`;
}

/** ডাউনলোডের অগ্রগতি — বাংলা MB হিসাব, কখনো ভুল সংখ্যা নয়। */
export function downloadProgressBn(written: number, total: number): string {
  const mb = (b: number) => `${(b / (1024 * 1024)).toFixed(0)} MB`;
  if (!total || total <= 0) return `${mb(written)} নামছে…`;
  const pct = Math.min(100, Math.round((written / total) * 100));
  return `${mb(written)} / ${mb(total)} · ${pct}%`;
}
