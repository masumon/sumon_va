/**
 * Phase 5 — ফোনের ছোট মডেল (on-device small model), সংকীর্ণ কাজে শুধু।
 *
 * নীতিগুলো (গবেষণা প্রতিবেদন §3.6, ফেজ ৫):
 * - মডেল কখনো APK-তে বান্ডল হয় না — pinned manifest যাচাই হলে তবেই ডাউনলোড, সুইচের পেছনে, ডিফল্টে বন্ধ।
 * - শুধু সংকীর্ণ কাজ: বিষয় বাছাই, তারিখ/টাকার অঙ্ক বের করা, ছোট সারাংশ। চূড়ান্ত উত্তর কখনো লেখে না।
 * - ফোন গরম হলে থামে (heat throttling): ডিউটি-সাইকেল + নেটিভ thermal status।
 * - বাংলা/সিলেটি মান যাচাই হয়নি — UI-তে সবসময় "পরীক্ষামূলক" লেখা থাকে।
 *
 * এই ফাইলটায় কোনো নেটিভ/ফাইল/নেটওয়ার্ক কল নেই — শুধু সিদ্ধান্তের যুক্তি, তাই jest-এ
 * সরাসরি পরীক্ষা করা যায়। আসল llama.rn বাইন্ডিং এখনো বসানো হয়নি (প্যাকেজ ইনস্টল নেই,
 * এই VM-এ নেটিভ বিল্ড যাচাই করা যায় না) — `llamaAvailable=false` হলে সব পথই
 * "এই ফোনে নেই" বলে, কখনো ভান করে না।
 *
 * Slice 6A: ফাইল থাকলেই আর "ready" নয়। Ready মানে pinned manifest-এর
 * exact size + GGUF + SHA-256 যাচাই পাস (localLlm/modelStore) এবং shadow
 * scoring পাস। যাচাইহীন ফাইল = `verifying`, মিল না খেলে `corrupt`,
 * যাচাই পাস কিন্তু shadow চলছে = `shadow`, pin বসানো না থাকলে `blocked`।
 */

import { ON_DEVICE_MODEL_MANIFEST, type PinnedModelManifest } from './localLlm/manifest';

export type { PinnedModelManifest };

// আগের এন্ট্রিতে আনুমানিক আকারকে exact bytes বলে চালানো হয়েছিল আর unpinned
// `/main/` URL ছিল, hash ছিলই না — ওটা দিয়ে কিছুই যাচাই হয় না। এখন manifest
// pinned-type-এর, official মানগুলো unset (null) বলে status `blocked`:
// revision/exact bytes/SHA-256 অফিসিয়াল সূত্র থেকে যাচাই করে না বসানো পর্যন্ত
// ডাউনলোড/ইনস্টল/ready — কোনোটাই হবে না। মান অনুমান করে বসানো নিষেধ।
export const ON_DEVICE_MODEL: PinnedModelManifest = ON_DEVICE_MODEL_MANIFEST;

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
  | 'blocked' // pinned manifest-এর official মান বসানো হয়নি — ডাউনলোডই হবে না
  | 'not-downloaded' // সুইচ চালু, মডেল ফাইল এখনো নামানো হয়নি
  | 'downloading' // মডেল নামছে
  | 'verifying' // ফাইল আছে কিন্তু exact size/GGUF/SHA-256 যাচাই শেষ হয়নি
  | 'corrupt' // যাচাই মেলেনি — এই ফাইল ব্যবহার করা যাবে না
  | 'shadow' // যাচাই পাস, কিন্তু শুধু shadow মূল্যায়ন — পাঠানো যাবে না
  | 'ready' // যাচাই + shadow scoring দুটোই পাস
  | 'hot' // ফোন গরম — আপাতত থেমে আছে
  | 'error'; // ডাউনলোড/চালু করতে সমস্যা

/** শুধু এই অবস্থাতেই মডেলের কাজ মানুষের কাছে পৌঁছাতে পারে। */
export function isVerifiedReady(state: OnDeviceState): boolean {
  return state === 'ready';
}

export function describeOnDeviceState(state: OnDeviceState, bn: boolean): string {
  const map: Record<OnDeviceState, [string, string]> = {
    unavailable: ['এই ফোনের অ্যাপে ছোট বুদ্ধির অংশ নেই', 'Small brain is not in this version'],
    off: ['ফোনের ছোট বুদ্ধি বন্ধ আছে', 'On-phone small brain is off'],
    blocked: ['ছোট বুদ্ধি এখনো চালু করা যায়নি — যাচাই করা তথ্য বসানো বাকি', 'Small brain is blocked until its checked details are set'],
    'not-downloaded': ['ছোট বুদ্ধি এখনো নামানো হয়নি', 'Small brain not downloaded yet'],
    downloading: ['ছোট বুদ্ধি নামছে…', 'Downloading small brain…'],
    verifying: ['ছোট বুদ্ধি যাচাই হচ্ছে…', 'Checking small brain…'],
    corrupt: ['ছোট বুদ্ধির ফাইল ঠিক নেই — আবার নামাতে হবে', 'Small brain file is damaged — download it again'],
    shadow: ['ছোট বুদ্ধি পরীক্ষামূলকভাবে চলছে — এখনো উত্তর পাঠায় না', 'Small brain is in quiet testing — it does not send replies yet'],
    ready: ['ফোনের ছোট বুদ্ধি তৈরি ✓', 'On-phone small brain ready ✓'],
    hot: ['ফোন গরম হয়ে গেছে — ঠান্ডা হলে আবার চলবে', 'Phone is hot — resumes when cool'],
    error: ['ছোট বুদ্ধি চালু হয়নি — আবার চেষ্টা করুন', 'Small brain failed to start — try again'],
  };
  return bn ? map[state][0] : map[state][1];
}

/** সুইচ + ফাইল + যাচাই + তাপ — এইসব থেকে বর্তমান অবস্থা।
 * `fileExists` একা কখনো ready দেয় না: `verified` (exact size+GGUF+SHA-256
 * পাস) ছাড়া ফাইল থাকলে `verifying`, আর shadow scoring পাসের প্রমাণ
 * (`shadowPassed`) ছাড়া সর্বোচ্চ `shadow`। পুরনো caller-রা নতুন field না
 * দিলে নিরাপদ দিকেই পড়ে (verifying/shadow), ready-তে নয়। */
export function onDeviceState(args: {
  llamaAvailable: boolean;
  enabled: boolean;
  fileExists: boolean;
  downloading: boolean;
  hot: boolean;
  error: boolean;
  /** Pinned manifest সম্পূর্ণ বসানো আছে কি না। না দিলে shipped manifest ধরা হয়। */
  manifestPinned?: boolean;
  /** exact size + GGUF + SHA-256 যাচাই চলছে। */
  verifying?: boolean;
  /** যাচাই পাস করেছে (modelStore-এর record মিলসহ)। */
  verified?: boolean;
  /** যাচাই মেলেনি / ফাইল নষ্ট। */
  corrupt?: boolean;
  /** Shadow মূল্যায়ন পাসের প্রমাণ (fixture counts + thresholds)। */
  shadowPassed?: boolean;
}): OnDeviceState {
  if (!args.llamaAvailable) return 'unavailable';
  if (!args.enabled) return 'off';
  const pinned = args.manifestPinned ?? (ON_DEVICE_MODEL.status === 'pinned');
  if (!pinned) return 'blocked';
  if (args.corrupt) return 'corrupt';
  if (args.hot) return 'hot';
  if (args.error) return 'error';
  if (args.downloading) return 'downloading';
  if (args.verifying) return 'verifying';
  if (!args.fileExists) return 'not-downloaded';
  if (!args.verified) return 'verifying';
  if (!args.shadowPassed) return 'shadow';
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
    return { ok: false, reasonBn: 'এই কাজ ফোনের ছোট বুদ্ধিকে দেওয়া যায় না — শুধু বাছাই, তথ্য বের করা আর ছোট সারাংশ', reasonEn: 'Only classification, extraction and short summaries run on-device' };
  }
  if (!args.runtime) {
    return { ok: false, reasonBn: 'এই ফোনের অ্যাপে ছোট বুদ্ধির অংশ নেই', reasonEn: 'Small brain is not in this version' };
  }
  // shadow/verifying/corrupt/blocked — কোনোটাই production কাজের জন্য নয়।
  if (args.state !== 'ready') {
    return { ok: false, reasonBn: describeOnDeviceState(args.state, true), reasonEn: describeOnDeviceState(args.state, false) };
  }
  const heat = shouldThrottle({ runStartedAt: args.runStartedAt, thermalLevel: args.thermalLevel, nowMs: args.nowMs });
  if (heat.throttled) return { ok: false, reasonBn: heat.reasonBn, reasonEn: heat.reasonEn };
  return { ok: true };
}

/** ভয়েস/ছবি কোথায় যাচ্ছে — পাঠানোর আগেই মালিককে সাদা বাংলায় জানানো (Phase 0 + N9)। */
export type MediaRoute = 'on-phone' | 'cloud' | 'cloud-private-masked' | 'cloud-private-blocked';

export function mediaRoute(args: {
  kind: 'voice' | 'photo';
  /** শুধু `isVerifiedReady(state)` — ফাইল থাকা বা shadow অবস্থা নয়। */
  onDeviceReady: boolean;
  isPrivate: boolean;
  familyAiOn: boolean;
  /** পরিবার ও ব্যক্তিগত ভয়েস-ছবি বুঝে লিখে রাখার আলাদা সুইচ (`ai.private_voice`)। */
  privateVoiceOn?: boolean;
}): MediaRoute {
  if (args.isPrivate && !args.familyAiOn) {
    if (args.privateVoiceOn) {
      return args.onDeviceReady ? 'on-phone' : 'cloud-private-masked';
    }
    return 'cloud-private-blocked';
  }
  if (args.onDeviceReady) return 'on-phone';
  return 'cloud';
}

export function mediaRouteBn(route: MediaRoute, kind: 'voice' | 'photo'): string {
  const what = kind === 'voice' ? 'ভয়েস' : 'ছবি';
  if (route === 'on-phone') return `${what} যাবে: শুধু এই ফোনেই বোঝা হবে, ইন্টারনেটে যাবে না ✓`;
  if (route === 'cloud-private-masked') return `${what}: কোড ও গোপন নম্বর ঢেকে শুধু অর্থটুকু বুঝে লক করে রাখা হবে (নিজে উত্তর যাবে না)`;
  if (route === 'cloud-private-blocked') return `${what} যাবে: ব্যক্তিগত চ্যাট — ইন্টারনেটে পাঠানো হবে না, ফোনেই থাকবে`;
  return `${what} বোঝার জন্য অনলাইনে সহকারীর কাছে পাঠানো হবে`;
}

export function mediaRouteText(route: MediaRoute, kind: 'voice' | 'photo', bn: boolean): string {
  if (bn) return mediaRouteBn(route, kind);
  const what = kind === 'voice' ? 'Voice' : 'Photo';
  if (route === 'on-phone') return `${what}: understood on this phone only ✓`;
  if (route === 'cloud-private-masked') return `${what}: secrets masked & sealed after understanding (no auto-reply)`;
  if (route === 'cloud-private-blocked') return `${what}: private chat — stays on this phone`;
  return `${what}: sent to internet AI (on-phone small brain not ready yet)`;
}

/** ডাউনলোডের অগ্রগতি — বাংলা MB হিসাব, কখনো ভুল সংখ্যা নয়। */
export function downloadProgressBn(written: number, total: number): string {
  const mb = (b: number) => `${(b / (1024 * 1024)).toFixed(0)} MB`;
  if (!total || total <= 0) return `${mb(written)} নামছে…`;
  const pct = Math.min(100, Math.round((written / total) * 100));
  return `${mb(written)} / ${mb(total)} · ${pct}%`;
}
