import type { Channel, Contact, Message } from './api';

/** Plain names and icons for every code the server sends, in one place — so no screen ever shows "notif" or "proposal_sent". */
export const CHANNEL: Record<Channel, { bn: string; en: string; icon: 'whatsapp' | 'send' | 'message-text-outline' | 'cellphone-message' | 'email-outline' | 'webhook' }> = {
  whatsapp: { bn: 'WhatsApp Business', en: 'WhatsApp Business', icon: 'whatsapp' },
  telegram: { bn: 'Telegram', en: 'Telegram', icon: 'send' },
  sms: { bn: 'SMS ও কল', en: 'SMS & calls', icon: 'message-text-outline' },
  notif: { bn: 'ফোনের অ্যাপ', en: 'Phone apps', icon: 'cellphone-message' },
  email: { bn: 'ইমেইল', en: 'Email', icon: 'email-outline' },
  webhook: { bn: 'অন্য সংযোগ', en: 'Other connection', icon: 'webhook' },
};

/** জরুরির মাত্রা ১–৫: ছোট ব্যাজের লেবেল (bn/en) + সহজ বাংলা ব্যাখ্যা — এই মাত্রার
 *  বার্তা এলে কী হবে (এখনই জানাবে, নাকি সকালে একসঙ্গে)। শুধু লেবেল/ব্যাখ্যা;
 *  কোন মাত্রায় কী হয়, সেই logic এখানে নয়, সার্ভারের নিয়মে। */
export type PriorityMeta = { bn: string; en: string; tone: 'danger' | 'warning' | 'primary' | 'neutral'; explainBn: string; explainEn: string };
export const PRIORITY: Record<number, PriorityMeta> = {
  1: { bn: 'জরুরি', en: 'Urgent', tone: 'danger', explainBn: 'সবচেয়ে জরুরি, এখনই জানাবে', explainEn: 'Most urgent — you will be told right away' },
  2: { bn: 'গুরুত্বপূর্ণ', en: 'Important', tone: 'warning', explainBn: 'জরুরি, এখনই জানাবে', explainEn: 'Urgent — you will be told right away' },
  3: { bn: 'নতুন কাজ', en: 'New work', tone: 'primary', explainBn: 'সাধারণ জরুরি', explainEn: 'Ordinary urgency' },
  4: { bn: 'বারবার আসা', en: 'Repeated', tone: 'warning', explainBn: 'কম জরুরি — এখন অ্যালার্ম নয়, সকালে একসঙ্গে জানাবে', explainEn: 'Less urgent — no alarm now, told together in the morning' },
  5: { bn: 'সাধারণ', en: 'Normal', tone: 'neutral', explainBn: 'সবচেয়ে কম জরুরি — এখন অ্যালার্ম নয়, সকালে একসঙ্গে জানাবে', explainEn: 'Least urgent — no alarm now, told together in the morning' },
};

/** মাত্রা ১–৫-এর সহজ ব্যাখ্যা — ব্যাজের পাশে/নিচে দেখানোর জন্য। */
export function priorityExplain(priority: number, bn: boolean): string {
  const p = PRIORITY[priority] ?? PRIORITY[5]!;
  return bn ? p.explainBn : p.explainEn;
}

/** Why some alerts wait instead of ringing now — in plain Bangla, for a non-technical owner. */
export const HELD_P45_BN = 'এগুলো এখনই জরুরি নয়, তাই এখন অ্যালার্ম দেবে না; সকালের সারাংশে একসঙ্গে জানিয়ে দেবে। হারায়নি, তালিকায় আছে।';
export const HELD_P45_EN = 'These are not urgent right now, so no alarm now; they will be told together in the morning summary. Not lost — they are in the list.';

export const MODE: Record<Contact['mode'], { bn: string; en: string }> = {
  inherit: { bn: 'সবার মতো (সহকারী উত্তর দেবে)', en: 'Like everyone (assistant replies)' },
  auto: { bn: 'নিজে উত্তর দেবে', en: 'Replies itself' },
  draft: { bn: 'আমি দেখে পাঠাব', en: 'I check first' },
  notify: { bn: 'শুধু জানাবে', en: 'Only tell me' },
  telegram: { bn: 'Telegram-এ জিজ্ঞেস করবে', en: 'Ask on Telegram' },
};

export const MESSAGE_STATUS: Record<Message['status'], { bn: string; en: string }> = {
  received: { bn: 'এসেছে', en: 'Received' },
  draft: { bn: 'খসড়া, আপনার অনুমোদনের অপেক্ষায়', en: 'Draft — waiting for your approval' },
  queued: { bn: 'পাঠানোর অপেক্ষায়', en: 'Queued' },
  sending: { bn: 'ফোন থেকে যাচ্ছে', en: 'Sending from the phone' },
  sent: { bn: 'পাঠানো হয়েছে', en: 'Sent' },
  failed: { bn: 'পাঠানো যায়নি', en: 'Failed' },
  skipped: { bn: 'বাদ দেওয়া হয়েছে', en: 'Skipped' },
  discarded: { bn: 'বাতিল করা হয়েছে', en: 'Discarded' },
};

/** A stored name that is only dots/dashes is no name at all (some apps hand the
 *  assistant "..." as the sender) — show the real number instead of "...". */
const PLACEHOLDER_NAME = /^[.\u2026\u00b7\-\u2013\u2014_\s]+$/u;
export const realName = (name?: string | null): string => {
  const n = (name ?? '').trim();
  return n && !PLACEHOLDER_NAME.test(n) ? n : '';
};
export const displayName = (c: Pick<Contact, 'name' | 'phone'>): string => {
  const tail = (c.phone.split(':').slice(-1)[0] ?? '').trim();
  return realName(c.name) || (PLACEHOLDER_NAME.test(tail) ? '' : tail) || '—';
};

/** The number/address under a name — empty when it is only the name again (Gmail, Messenger). */
export const identLine = (c: Pick<Contact, 'name' | 'phone'>): string => {
  const tail = (c.phone.split(':').slice(-1)[0] ?? '').trim();
  if (!tail || PLACEHOLDER_NAME.test(tail)) return '';
  if (tail.toLowerCase() === (realName(c.name) || '').toLowerCase()) return '';
  return /\d{5,}|@/.test(tail) ? tail : '';
};

/** The four looks of the app. Settings and the side menu both read this one list. */
export const THEME_OPTIONS = [
  { value: 'system', bn: 'ফোনের মতো', en: 'Auto' },
  { value: 'light', bn: 'দিন', en: 'Day' },
  { value: 'dark', bn: 'রাত', en: 'Night' },
  { value: 'dim', bn: 'কম আলো', en: 'Low light' },
] as const;
export type ThemeChoice = (typeof THEME_OPTIONS)[number]['value'];
export const LANGUAGE_OPTIONS = [{ value: 'bn', label: 'বাংলা' }, { value: 'en', label: 'English' }] as const;

/** All 15 unified categories: plain Bangla name, icon, tone, and one-line explanation for a non-technical owner. */
export const CATEGORY = {
  business: { bn: 'ব্যবসায়িক', en: 'Business', icon: 'briefcase-outline', tone: 'primary', hintBn: 'কাজ, দাম, অর্ডার, বুকিং। সহকারী উত্তর দিতে পারে', hintEn: 'Work, prices, orders — the assistant may reply' },
  partner: { bn: 'পার্টনার ও সাপ্লায়ার', en: 'Partner', icon: 'handshake-outline', tone: 'primary', hintBn: 'পাইকারি, ডিলার, কুরিয়ার বা ব্যবসায়িক সহযোগী', hintEn: 'Suppliers, dealers and business partners' },
  office: { bn: 'অফিস', en: 'Office', icon: 'office-building-outline', tone: 'primary', hintBn: 'অফিস, সহকর্মী, মিটিং ও কাজের খবর', hintEn: 'Office, colleagues and work updates' },
  service: { bn: 'সার্ভিস ও মিস্ত্রি', en: 'Service', icon: 'wrench-outline', tone: 'neutral', hintBn: 'ড্রাইভার, ইন্টারনেট, ইলেকট্রিশিয়ান, বাড়িওয়ালা', hintEn: 'Utility, repair and service contacts' },
  family: { bn: 'পরিবার', en: 'Family', icon: 'home-heart', tone: 'success', hintBn: 'পরিবারের মানুষ। পরিবারের জন্যও নিজে উত্তর চালু থাকলে সহকারী উত্তর দিতে পারে', hintEn: 'Family — answered by itself only when “AI in family chats too” is on' },
  relative: { bn: 'আত্মীয়', en: 'Relative', icon: 'account-group-outline', tone: 'success', hintBn: 'মামা, চাচা, খালা ও আত্মীয়স্বজন', hintEn: 'Extended family and relatives' },
  friend: { bn: 'বন্ধু', en: 'Friend', icon: 'account-heart-outline', tone: 'success', hintBn: 'বন্ধু ও পরিচিতজন', hintEn: 'Friends and close acquaintances' },
  personal: { bn: 'ব্যক্তিগত', en: 'Personal', icon: 'account-outline', tone: 'success', hintBn: 'ব্যক্তিগত পরিচিতজন। আপনি নিজে উত্তর দেন', hintEn: 'Personal contacts — you answer yourself' },
  social: { bn: 'সামাজিক', en: 'Social', icon: 'party-popper', tone: 'warning', hintBn: 'দাওয়াত, শুভেচ্ছা, দোয়া ও সামাজিক অনুষ্ঠান', hintEn: 'Invitations and greetings' },
  finance: { bn: 'ব্যাংক ও টাকা-পয়সা', en: 'Finance', icon: 'bank-outline', tone: 'warning', hintBn: 'ব্যাংক, কিস্তি, পাওনা ও আর্থিক বিষয়', hintEn: 'Banking, installments and payments' },
  medical: { bn: 'ডাক্তার ও চিকিৎসা', en: 'Medical', icon: 'hospital-box-outline', tone: 'danger', hintBn: 'ডাক্তার, ফার্মেসি, ল্যাব রিপোর্ট ও চিকিৎসা', hintEn: 'Doctors, pharmacies and medical updates' },
  religious: { bn: 'ধর্মীয়', en: 'Religious', icon: 'mosque', tone: 'success', hintBn: 'মসজিদ, মাদ্রাসা, ওয়াজ ও ধর্মীয় বিষয়', hintEn: 'Religious community and events' },
  official: { bn: 'সরকারি ও আইনি', en: 'Official', icon: 'shield-account-outline', tone: 'danger', hintBn: 'সরকারি নোটিশ, পাসপোর্ট, আইনি বিষয় — শুধু জানাবে', hintEn: 'Official and legal matters — notify only' },
  expat: { bn: 'প্রবাসী', en: 'Expat', icon: 'airplane', tone: 'primary', hintBn: 'বিদেশে থাকা পরিচিত বা প্রবাসী গ্রাহক', hintEn: 'Contacts living abroad' },
  spam: { bn: 'বিজ্ঞাপন', en: 'Spam', icon: 'delete-empty-outline', tone: 'neutral', hintBn: 'বিজ্ঞাপন ও অফার। চুপচাপ সরিয়ে রাখা হয়', hintEn: 'Ads — quietly set aside' },
} as const;
export const CATEGORY_KEYS = [
  'business', 'partner', 'office', 'service',
  'family', 'relative', 'friend', 'personal',
  'social', 'finance', 'medical', 'religious',
  'official', 'expat', 'spam',
] as const;

export function categoryMeta(cat: string | null | undefined) {
  if (!cat) return null;
  return (CATEGORY as Record<string, (typeof CATEGORY)[keyof typeof CATEGORY]>)[cat] ?? null;
}

/** What the phone's screen, touch and motion say about you right now (used for the automatic status). */
export const PRESENCE = {
  active: { bn: 'আপনি এখন ফোন ব্যবহার করছেন', en: 'You are using the phone' },
  idle: { bn: 'ফোন কিছুক্ষণ ধরা হয়নি', en: 'The phone has not been touched for a while' },
  still: { bn: 'ফোন অনেকক্ষণ ধরা হয়নি, মনে হচ্ছে আপনি বিশ্রামে আছেন', en: 'The phone has been still for long, so we assume you are resting' },
  moving: { bn: 'আপনি পথে আছেন', en: 'You are on the move (location is changing)' },
  unknown: { bn: '', en: '' },
} as const;

/** The first real letter of a name — never half of an emoji ("🌸Rina" → "R", "+880…" → "?"). */
export function initialOf(name: string): string {
  const ch = Array.from(name.trim()).find((c) => /\p{L}/u.test(c));
  return ch ? ch.toUpperCase() : '?';
}

/**
 * ONE answer to "is the assistant working?" for every screen (header, Home, side menu).
 * The server's master switch (`enabled`) and the emergency stop are separate: with the
 * stop on, `enabled` can still be true — showing "সচল" in one place and "বন্ধ" in another
 * was the contradiction found on the emulator (2026-12-16).
 */
export type AssistantPower = 'loading' | 'stopped' | 'off' | 'auto' | 'drafts';
export function assistantPower(o: { enabled: boolean; emergency_stop?: boolean; mode: string } | null | undefined): AssistantPower {
  if (!o) return 'loading';
  if (o.emergency_stop) return 'stopped';
  if (!o.enabled) return 'off';
  return o.mode === 'auto' ? 'auto' : 'drafts';
}
