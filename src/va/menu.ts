import type { IconName } from '../ui/AppKit';
import { MODULES } from './modules';

/**
 * The ONE list of everything in the app. The bottom bar, the side drawer and the "More" page all read it,
 * so a feature added here appears everywhere and can never exist in one place and be missing in another.
 */
export type MenuItem = { href: string; icon: IconName; bn: string; en: string; hintBn: string; hintEn: string };
export type MenuSection = { key: string; bn: string; en: string; items: MenuItem[] };

export const MENU: MenuSection[] = [
  {
    key: 'assistant', bn: 'প্রতিদিনের', en: 'Every day',
    items: [
      { href: '/', icon: 'view-dashboard-outline', bn: 'হোম', en: 'Home', hintBn: 'আজকের অবস্থা এক নজরে', hintEn: 'Today at a glance' },
      { href: '/inbox', icon: 'inbox-outline', bn: 'ইনবক্স', en: 'Inbox', hintBn: 'সব মাধ্যমের সব বার্তা', hintEn: 'Every message, every channel' },
      { href: '/communication', icon: 'forum-outline', bn: 'যোগাযোগ কেন্দ্র', en: 'Communication Hub', hintBn: 'WhatsApp, ইমেইল, Facebook, Messenger, কল ও SMS আলাদাভাবে', hintEn: 'WhatsApp, Email, Facebook, Messenger, Calls & SMS' },
      { href: '/f0', icon: 'microphone-message', bn: 'সহকারীকে বলুন', en: 'Tell the assistant', hintBn: 'যা জানতে চান বা যাকে যা বলতে চান', hintEn: 'Ask, or have it tell someone' },
      { href: '/tasks', icon: 'checkbox-marked-circle-outline', bn: 'কাজের তালিকা', en: 'Tasks', hintBn: 'কার কাছে কী করতে হবে', hintEn: 'Who needs what from you' },
      { href: '/digest', icon: 'newspaper-variant-outline', bn: 'সকালের সারাংশ', en: 'Morning digest', hintBn: 'সকালে কী অপেক্ষা করছে, এক নজরে', hintEn: 'What is waiting this morning, at a glance' },
      { href: '/coex', icon: 'storefront-outline', bn: 'দোকান ও পেমেন্ট', en: 'Shop & Payments', hintBn: 'দোকানের তালিকা, দ্রুত দাম ও পেমেন্ট যাচাই', hintEn: 'Shop catalog, quick prices & payment checks' },
      { href: '/rules', icon: 'robot-outline', bn: 'আমার অবস্থা ও নিয়ম', en: 'My status and rules', hintBn: 'ঘুমে বা মিটিংয়ে আছি, কখন নিজে উত্তর দেবে', hintEn: 'Away status, when it may answer' },
      { href: '/settings', icon: 'cog-outline', bn: 'সেটিংস', en: 'Settings', hintBn: 'ভাষা, রং, লক, সীমা', hintEn: 'Language, theme, lock, limits' },
    ],
  },
  {
    key: 'modules', bn: 'আমার অ্যাপগুলো', en: 'My apps',
    items: [
      { href: '/channels', icon: 'apps', bn: 'মাধ্যম ও ফোন সংযোগ', en: 'Apps & phone link', hintBn: 'WhatsApp, SMS, কল ও ফোন অনুমতির অবস্থা', hintEn: 'Which apps & phone permissions are connected' },
      ...MODULES.map((m) => ({ href: `/m/${m.key}`, icon: m.icon, bn: m.bn, en: m.en, hintBn: m.hintBn, hintEn: m.hintEn })),
    ],
  },
  {
    key: 'connect', bn: 'আরও সেটিং', en: 'More settings',
    items: [
      { href: '/ai', icon: 'brain', bn: 'AI চাবি', en: 'AI keys', hintBn: 'ফ্রি AI যোগ করুন, কোনটা চলছে দেখুন', hintEn: 'Add free AI, see which work' },
      { href: '/ai-audit', icon: 'shield-lock-outline', bn: 'AI কী দেখেছে', en: 'What AI saw', hintBn: 'AI-এর কাছে কী গেছে, শুধু হিসাব — লেখা নয়', hintEn: 'What reached the AI — counts only, never content' },
      { href: '/master-plan', icon: 'clipboard-check-outline', bn: 'মাস্টার প্ল্যান', en: 'Master Plan', hintBn: 'কোন অংশ চালু, কোনটা তৈরি কিন্তু বন্ধ', hintEn: 'What is on, what is ready but off' },
      { href: '/health', icon: 'heart-pulse', bn: 'কিছু ঠিক নেই?', en: 'Something wrong?', hintBn: 'কী ঠিক নেই, কেন, কীভাবে ঠিক করবেন', hintEn: 'What is wrong, why, how to fix' },
      { href: '/setup', icon: 'shield-check-outline', bn: 'অনুমতি', en: 'Permissions', hintBn: 'ফোনের অনুমতিগুলো ঠিক আছে কি না', hintEn: 'Are the phone permissions fine' },
      { href: '/vivo-setup', icon: 'cellphone-cog', bn: 'Vivo ফোন সেটআপ', en: 'Vivo phone setup', hintBn: 'অটো-স্টার্ট ও ব্যাটারি সেটিং যাতে অ্যাপ বন্ধ না হয়', hintEn: 'Auto-start & battery settings so the app keeps running' },
      { href: '/routine', icon: 'calendar-clock', bn: 'সময়সূচি ও জায়গা', en: 'Routine and places', hintBn: 'সহকারী আপনার সম্পর্কে কী বলবে', hintEn: 'What it may say about you' },
      { href: '/report', icon: 'chart-box-outline', bn: 'হিসাব ও রিপোর্ট', en: 'Report', hintBn: 'সহকারী কতটা কাজ করল', hintEn: 'How much it did' },
      { href: '/sent-audit', icon: 'send-check', bn: 'কী পাঠিয়েছে (৳০)', en: 'What was sent (৳0)', hintBn: 'কাকে কী পাঠানো হয়েছে, পৌঁছেছে কি না', hintEn: 'Who got what, and whether it arrived' },
      { href: '/call-log', icon: 'phone-missed', bn: 'কল ও মিসড কল', en: 'Calls & missed calls', hintBn: 'কে কল করেছে, কতক্ষণ কথা হয়েছে', hintEn: 'Who called, and how long you talked' },
      { href: '/about', icon: 'information-outline', bn: 'অ্যাপ সম্পর্কে', en: 'About', hintBn: 'ক্রেডিট ও সংস্করণ', hintEn: 'Credits and version' },
    ],
  },
];

export const ALL_ITEMS: MenuItem[] = MENU.flatMap((s) => s.items);

/** Title for the header bar from the current path. */
export function titleFor(pathname: string, bn: boolean): string {
  const mod = pathname.startsWith('/m/') ? MODULES.find((m) => pathname === `/m/${m.key}`) : undefined;
  if (mod) return bn ? mod.bn : mod.en;
  const hit = ALL_ITEMS.find((i) => (i.href === '/' ? pathname === '/' : pathname === i.href || pathname.startsWith(`${i.href}/`)));
  if (hit) return bn ? hit.bn : hit.en;
  if (pathname.startsWith('/contact')) return bn ? 'ব্যক্তি' : 'Contact';
  if (pathname.startsWith('/more')) return bn ? 'আরও' : 'More';
  return bn ? 'সুমনের ভার্চুয়াল সহকারী' : "Sumon's Virtual Assistant";
}
