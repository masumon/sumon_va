import type { IconName } from '../ui/AppKit';
import { MODULES, allModules } from './modules';

/**
 * The ONE list of everything in the app. The bottom bar, the side drawer and the "More" page all read it,
 * so a feature added here appears everywhere and can never exist in one place and be missing in another.
 *
 * Three groups, exactly as the approved demo: প্রতিদিনের · মাধ্যম ও অ্যাপ · সেটিং ও হিসাব.
 * Every route and every module (including apps the owner added himself) is listed here, so nothing
 * is hidden: the drawer may skip a disconnected module, but "More" and Channels still show it.
 */
export type MenuItem = { href: string; icon: IconName; bn: string; en: string; hintBn: string; hintEn: string };
/** folded: shown closed on the "More" page (one tap opens it) — fewer buttons for a busy day, nothing removed. */
export type MenuSection = { key: string; bn: string; en: string; items: MenuItem[]; folded?: boolean };

const moduleItems = (): MenuItem[] =>
  allModules().map((m) => ({ href: `/m/${m.key}`, icon: m.icon, bn: m.bn, en: m.en, hintBn: m.hintBn, hintEn: m.hintEn }));

const hubItem: MenuItem = {
  href: '/communication', icon: 'forum-outline', bn: 'যোগাযোগ কেন্দ্র', en: 'Communication Hub',
  hintBn: 'সব মাধ্যম এক জায়গায়', hintEn: 'Every way in one place',
};
const channelsItem: MenuItem = {
  href: '/channels', icon: 'apps', bn: 'মাধ্যম ও অ্যাপ', en: 'Ways & apps',
  hintBn: 'সংযোগ চালু বা বন্ধ করুন', hintEn: 'Turn connections on or off',
};

/** The মাধ্যম ও অ্যাপ group: its items are read live, so an app the owner adds himself appears here too. */
const modulesSection: MenuSection = {
  key: 'modules', bn: 'বার্তা আসার মাধ্যম', en: 'Ways messages arrive',
  get items() {
    return [hubItem, channelsItem, ...moduleItems()];
  },
};

export const MENU: MenuSection[] = [
  {
    key: 'assistant', bn: 'প্রতিদিনের', en: 'Every day',
    items: [
      { href: '/', icon: 'view-dashboard-outline', bn: 'হোম', en: 'Home', hintBn: 'আজকের অবস্থা', hintEn: 'Today at a glance' },
      { href: '/inbox', icon: 'inbox-outline', bn: 'বার্তা', en: 'Messages', hintBn: 'সব অ্যাপের বার্তা এক জায়গায়', hintEn: 'Every message' },
      { href: '/f0', icon: 'microphone-message', bn: 'কথা বলুন', en: 'Talk', hintBn: 'মুখে বলুন বা লিখুন', hintEn: 'Speak or type' },
      { href: '/alerts', icon: 'bell-outline', bn: 'বিজ্ঞপ্তি', en: 'Alerts', hintBn: 'জরুরি খবর সবার আগে', hintEn: 'Urgent news first' },
      { href: '/tasks', icon: 'checkbox-marked-circle-outline', bn: 'কাজ', en: 'Tasks', hintBn: 'কাকে কী কথা দিয়েছেন, কী বাকি', hintEn: 'What you promised and what is left' },
      { href: '/pending', icon: 'clipboard-list-outline', bn: 'বাকি কাজ', en: 'Pending', hintBn: 'যা যা বাকি, এক জায়গায়', hintEn: 'Everything still waiting, in one place' },
      { href: '/shop', icon: 'bell-ring-outline', bn: 'দোকানের খবর', en: 'Shop news', hintBn: 'অর্ডার, বুকিং, টাকা মেলানো', hintEn: 'Orders, bookings, payments' },
      { href: '/coex', icon: 'storefront-outline', bn: 'দোকান ও পেমেন্ট', en: 'Shop & payments', hintBn: 'হিসাব ও পণ্য', hintEn: 'Accounts and products' },
      { href: '/rules', icon: 'robot-outline', bn: 'নিয়ম ও অবস্থা', en: 'Rules & status', hintBn: 'সব চালু/বন্ধ সুইচ ও ধরন', hintEn: 'All on/off switch and modes' },
    ],
  },
  modulesSection,
  {
    key: 'settings', bn: 'সেটিং ও হিসাব', en: 'Settings & records',
    items: [
      { href: '/settings', icon: 'cog-outline', bn: 'সেটিংস', en: 'Settings', hintBn: 'পছন্দ ও সুরক্ষা', hintEn: 'Preferences and safety' },
      { href: '/ai', icon: 'brain', bn: 'সহকারীর বুদ্ধি (চাবি)', en: 'AI connection (keys)', hintBn: 'বুদ্ধির সংযোগ', hintEn: 'The assistant’s brain' },
      { href: '/health', icon: 'heart-pulse', bn: 'সব ঠিক আছে কি না', en: 'Is everything OK?', hintBn: 'সমস্যা থাকলে এক চাপে ঠিক করুন', hintEn: 'Find and fix problems' },
      { href: '/setup', icon: 'shield-check-outline', bn: 'অনুমতি', en: 'Permissions', hintBn: 'ফোনের অনুমতি', hintEn: 'Phone permissions' },
      { href: '/vivo-setup', icon: 'cellphone-cog', bn: 'ফোনের সাজানো (Vivo)', en: 'Phone setup (Vivo)', hintBn: 'অ্যাপ যাতে বন্ধ না হয়', hintEn: 'So the app keeps running' },
      { href: '/report', icon: 'chart-box-outline', bn: 'রিপোর্ট', en: 'Report', hintBn: 'সপ্তাহের হিসাব', hintEn: 'The week in numbers' },
      { href: '/scripts', icon: 'text-box-edit-outline', bn: 'তৈরি উত্তর', en: 'Ready answers', hintBn: 'বারবার লাগে এমন উত্তর', hintEn: 'Answers used again and again' },
    ],
  },
  {
    key: 'records', bn: 'হিসাব ও স্মৃতি', en: 'Records & memory', folded: true,
    items: [
      { href: '/tracking', icon: 'clipboard-check-outline', bn: 'কাজের হিসাব', en: 'Work tracking', hintBn: 'শেষ, বাকি, দেরি, আটকে', hintEn: 'Done, pending, late, stuck' },
      { href: '/followup', icon: 'brain', bn: 'মনে রাখা ও বাকি কাজ', en: 'Memory & follow-up', hintBn: 'কী শেষ, কী বাকি', hintEn: 'Done and pending' },
      { href: '/memory', icon: 'brain', bn: 'স্মৃতি', en: 'Memory', hintBn: 'প্রতি মানুষের কথা মনে রাখা', hintEn: 'What to remember per person' },
      { href: '/digest', icon: 'newspaper-variant-outline', bn: 'সকালের সারাংশ', en: 'Morning summary', hintBn: 'আজকের দিন এক নজরে', hintEn: 'Today at a glance' },
      { href: '/sent-audit', icon: 'send-check', bn: 'যা পাঠানো হয়েছে', en: 'What was sent', hintBn: 'সহকারীর পাঠানো বার্তা', hintEn: 'Messages the assistant sent' },
      { href: '/call-log', icon: 'phone-missed', bn: 'কলের হিসাব', en: 'Call records', hintBn: 'আসা, যাওয়া ও মিসড কল', hintEn: 'Incoming, outgoing and missed calls' },
      { href: '/ai-audit', icon: 'shield-lock-outline', bn: 'সহকারী কী করেছে', en: 'What the assistant did', hintBn: 'সিদ্ধান্ত ও গোপনীয়তার হিসাব', hintEn: 'Decisions and privacy counts' },
      { href: '/master-plan', icon: 'clipboard-check-outline', bn: 'সব ব্যবস্থা এক নজরে', en: 'Everything at a glance', hintBn: 'বার্তা, কল, কাজ — সব এক জায়গায়', hintEn: 'Messages, calls and work in one place' },
    ],
  },
  {
    key: 'advanced', bn: 'আরও সেটিং ও পরিচিতি', en: 'More settings & intro', folded: true,
    items: [
      { href: '/routine', icon: 'calendar-clock', bn: 'সময়সূচি ও জায়গা', en: 'Routine & places', hintBn: 'কখন কোন অবস্থা চলবে', hintEn: 'Which mode runs when' },
      { href: '/simulate', icon: 'flask-outline', bn: 'উত্তর পরীক্ষা', en: 'Test a reply', hintBn: 'পাঠানোর আগে দেখে নিন', hintEn: 'See it before anything is sent' },
      { href: '/lock-setup', icon: 'cellphone-lock', bn: 'অ্যাপের তালা', en: 'App lock', hintBn: 'PIN দিয়ে সুরক্ষা', hintEn: 'Protected with a PIN' },
      { href: '/login', icon: 'login', bn: 'ঢোকা', en: 'Sign in', hintBn: 'অ্যাকাউন্টে ঢুকুন', hintEn: 'Sign in to your account' },
      { href: '/pair', icon: 'link-variant', bn: 'কোড দিয়ে যুক্ত করুন', en: 'Pair with a code', hintBn: 'নতুন ফোন যুক্ত করুন', hintEn: 'Connect a new phone' },
      { href: '/tour', icon: 'school-outline', bn: 'এক নজরে দেখুন', en: 'Quick tour', hintBn: 'ছোট্ট পরিচিতি', hintEn: 'A short introduction' },
      { href: '/about', icon: 'information-outline', bn: 'অ্যাপ সম্পর্কে', en: 'About', hintBn: 'তথ্য ও সংস্করণ', hintEn: 'Information and version' },
    ],
  },
];

/** Every menu entry right now, custom apps included. Read it fresh — it is not a snapshot. */
export const allMenuItems = (): MenuItem[] => MENU.flatMap((s) => s.items);

/** Built-in entries only (kept for callers that need a stable list); use allMenuItems() for the live list. */
export const ALL_ITEMS: MenuItem[] = [
  ...MENU[0]!.items,
  hubItem,
  channelsItem,
  ...MODULES.map((m) => ({ href: `/m/${m.key}`, icon: m.icon, bn: m.bn, en: m.en, hintBn: m.hintBn, hintEn: m.hintEn })),
  ...MENU[2]!.items,
  ...MENU[3]!.items,
  ...MENU[4]!.items,
];

/** Title for the header bar from the current path. */
export function titleFor(pathname: string, bn: boolean): string {
  const modPath = pathname === '/m/whatsapp' ? '/m/whatsapp-business' : pathname;
  const mod = modPath.startsWith('/m/') ? allModules().find((m) => modPath === `/m/${m.key}`) : undefined;
  if (mod) return bn ? mod.bn : mod.en;
  const hit = allMenuItems().find((i) => (i.href === '/' ? pathname === '/' : pathname === i.href || pathname.startsWith(`${i.href}/`)));
  if (hit) return bn ? hit.bn : hit.en;
  if (pathname.startsWith('/contact')) return bn ? 'ব্যক্তি' : 'Contact';
  if (pathname.startsWith('/profile')) return bn ? 'ব্যক্তির তথ্য' : 'Person details';
  if (pathname.startsWith('/more')) return bn ? 'আরও' : 'More';
  return bn ? 'সুমনের ভার্চুয়াল সহকারী' : "Sumon's Virtual Assistant";
}
