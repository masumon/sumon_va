/**
 * Phase 1/3 — প্রতি-মানুষের প্রোফাইল কার্ড ("এই মানুষটি")।
 *
 * পড়া: GET /admin/wa/contacts/{id} — contact.profile (JSON) + contact.lang + contact.calls_him
 * লেখা (সার্ভার এজেন্ট বানাচ্ছে): PATCH /admin/wa/contacts/{id}/profile
 *   body: { lang?, tone?, reply_length?, address?, sensitive_topics?, reply_timing? }
 *   — engine-এর মতো profile JSON-এ মেশানো হবে, স্কিমা বদল লাগবে না।
 * address (সম্বোধন) আলাদা: calls_him — আগের PATCH-এই আছে, সেটাই ব্যবহার করা হয়।
 *
 * কঠিন নিয়ম: রাজনীতি কোথাও নয় — sensitive_topics-এ রাজনৈতিক বিষয় ঢুকলে বাতিল হয়।
 */

/** 'auto' = the assistant reads this person's own chats and picks Sylheti / Bangla / English (owner 2026-12-16). */
export type ProfileLang = 'auto' | 'bn' | 'sylheti' | 'en';
export type ProfileTone = 'auto' | 'short' | 'warm' | 'formal';
export type ReplyLength = 'short' | 'medium' | 'detailed';
export type ReplyTiming = 'now' | 'normal' | 'later';

export type PersonProfile = {
  lang: ProfileLang;
  tone: ProfileTone;
  replyLength: ReplyLength;
  address: string;
  sensitiveTopics: string[];
  replyTiming: ReplyTiming;
};

export const PROFILE_DEFAULTS: PersonProfile = {
  lang: 'auto',
  tone: 'auto',
  replyLength: 'medium',
  address: '',
  sensitiveTopics: [],
  replyTiming: 'normal',
};

/** সংবেদনশীল বিষয় — এই তালিকার বাইরে কিছু যোগ করা যায় না; রাজনীতি তালিকায় নেই, কখনো থাকবে না। */
export const SENSITIVE_TOPIC_OPTIONS: { key: string; bn: string }[] = [
  { key: 'money', bn: 'টাকার কথা' },
  { key: 'religion', bn: 'ধর্মের কথা' },
  { key: 'family', bn: 'পরিবারের কথা' },
  { key: 'health', bn: 'অসুস্থতার কথা' },
  { key: 'personal', bn: 'ব্যক্তিগত কথা' },
];

const POLITICS_SIMPLE = ['রাজনীতি', 'politics', 'political', 'ভোট', 'নির্বাচন'];
const DAL_STANDALONE = /(?:^|[^\p{L}\p{M}])দল(?:$|[^\p{L}\p{M}])/iu;

export function containsPolitics(text: string): boolean {
  const t = text.toLowerCase();
  return POLITICS_SIMPLE.some((w) => t.includes(w.toLowerCase())) || DAL_STANDALONE.test(t);
}

export const PROFILE_LABELS: Record<keyof PersonProfile, string> = {
  lang: 'পছন্দের ভাষা',
  tone: 'সুর',
  replyLength: 'উত্তরের দৈর্ঘ্য',
  address: 'সম্বোধন',
  sensitiveTopics: 'সংবেদনশীল বিষয়',
  replyTiming: 'উত্তরের সময়',
};

export const LANG_BN: Record<ProfileLang, string> = { auto: 'নিজে বুঝে নেবে', bn: 'বাংলা', sylheti: 'সিলেটি', en: 'ইংরেজি' };

/** The language the server learned from this person's chats → the same words as the chips. */
export const LEARNED_BN: Record<string, string> = { sylheti: 'সিলেটি', bangla: 'বাংলা', english: 'ইংরেজি' };
export const TONE_BN: Record<ProfileTone, string> = { auto: 'স্বাভাবিক', short: 'ছোট', warm: 'আন্তরিক', formal: 'ভদ্র' };
export const LENGTH_BN: Record<ReplyLength, string> = { short: 'ছোট', medium: 'মাঝারি', detailed: 'বিস্তারিত' };
export const TIMING_BN: Record<ReplyTiming, string> = { now: 'সাথে সাথে', normal: 'সাধারণ গতিতে', later: 'একটু দেরি করে' };

/** সার্ভারের contact.profile থেকে কার্ডের মান — চেনা মানই নেওয়া হয়, অচেনা মান ডিফল্টে ফেরে। */
export function profileFromContact(contact: {
  profile?: Record<string, unknown> | null;
  lang?: string | null;
  calls_him?: string | null;
}): PersonProfile {
  const p = (contact.profile ?? {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v : fallback) as T;
  const topics = Array.isArray(p.sensitive_topics)
    ? (p.sensitive_topics as unknown[]).filter((t): t is string => typeof t === 'string').filter((t) => !containsPolitics(t))
    : [];
  return {
    // Only the owner's own choice — contact.lang is just the last message's guess, never a choice.
    lang: pick(p.lang, ['bn', 'sylheti', 'en'] as const, 'auto'),
    tone: pick(p.tone, ['auto', 'short', 'warm', 'formal'] as const, 'auto'),
    replyLength: pick(p.reply_length, ['short', 'medium', 'detailed'] as const, 'medium'),
    address: typeof p.address === 'string' ? p.address : (contact.calls_him ?? ''),
    sensitiveTopics: topics,
    replyTiming: pick(p.reply_timing, ['now', 'normal', 'later'] as const, 'normal'),
  };
}

/** সার্ভারে পাঠানোর body — রাজনীতি ঢুকলে পুরো সংরক্ষণ বাতিল, ভুল করে যাবে না। */
export function profilePatchBody(p: PersonProfile): { ok: true; body: Record<string, unknown> } | { ok: false; reasonBn: string } {
  if (containsPolitics(p.address) || p.sensitiveTopics.some((t) => containsPolitics(t))) {
    return { ok: false, reasonBn: 'রাজনৈতিক বিষয় সহকারী কখনো মনে রাখে না' };
  }
  return {
    ok: true,
    body: {
      lang: p.lang === 'auto' ? null : p.lang,  // null clears an earlier choice → learned from chats again
      tone: p.tone,
      reply_length: p.replyLength,
      address: p.address.trim(),
      sensitive_topics: p.sensitiveTopics,
      reply_timing: p.replyTiming,
    },
  };
}

/** "শেখাও" বোতামের payload — আগের POST /admin/wa/coex/teach-এই যায় (নতুন এন্ডপয়েন্ট নয়)। */
export function teachPayload(args: {
  personName: string;
  text: string;
  category: string;
  scope: 'PERSONAL' | 'BUSINESS' | 'BOTH';
}): { ok: true; body: { category: string; title: string; rule_text: string; context_scope: 'PERSONAL' | 'BUSINESS' | 'BOTH' } } | { ok: false; reasonBn: string } {
  const text = args.text.trim();
  if (text.length < 3) return { ok: false, reasonBn: 'কী শেখাবেন, এক লাইনে লিখুন' };
  if (containsPolitics(text)) return { ok: false, reasonBn: 'রাজনৈতিক বিষয় সহকারী কখনো শেখে না' };
  const title = `${args.personName}: ${text.slice(0, 60)}`;
  return {
    ok: true,
    body: {
      category: 'person_note',
      title: title.slice(0, 120),
      // TeachIn-এ contact_id নেই — তাই নিয়মের লেখাতেই মানুষটির নাম থাকে, যাতে নিয়ম কার জন্য বোঝা যায়।
      rule_text: `${args.personName} সম্পর্কে মনে রাখবে: ${text}`.slice(0, 800),
      context_scope: args.scope,
    },
  };
}

/** ড্রাফট বদলে পাঠানো = শেখার সংকেত — চ্যাটে সেটা সাদা বাংলায় দেখানো হয়। */
export function editedDraftTeachingNote(bn: boolean): string {
  return bn ? '✏️ আপনার বদলানো উত্তর থেকে সহকারী শিখছে — পরেরবার এভাবেই লিখবে' : '✏️ Learning from your edit — it will write like this next time';
}
