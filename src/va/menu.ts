import type { IconName } from '../ui/AppKit';
import { MODULES, allModules } from './modules';

/**
 * The ONE list of everything in the app. The bottom bar, the side drawer and the "More" page all read it,
 * so a feature added here appears everywhere and can never exist in one place and be missing in another.
 *
 * Owner 2026-12-17: eight groups, one per main page; each page's helpers sit under it, nothing twice.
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
    key: 'home', bn: 'হোম', en: 'Home',
    items: [
      { href: '/', icon: 'view-dashboard-outline', bn: 'হোম', en: 'Home', hintBn: 'আজকের অবস্থা', hintEn: 'Today at a glance' },
      { href: '/digest', icon: 'newspaper-variant-outline', bn: 'সকালের সারাংশ', en: 'Morning summary', hintBn: 'আজকের দিন এক নজরে', hintEn: 'Today at a glance' },
      { href: '/master-plan', icon: 'clipboard-check-outline', bn: 'সব ব্যবস্থা এক নজরে', en: 'Everything at a glance', hintBn: 'বার্তা, কল, কাজ — সব এক জায়গায়', hintEn: 'Messages, calls and work in one place' },
    ],
  },
  {
    key: 'inbox', bn: 'ইনবক্স', en: 'Inbox',
    items: [
      { href: '/inbox', icon: 'inbox-outline', bn: 'বার্তা', en: 'Messages', hintBn: 'WhatsApp Business-এর বার্তা', hintEn: 'Every message' },
      { href: '/communication', icon: 'forum-outline', bn: 'সব কথোপকথন', en: 'All chats', hintBn: 'নাম লিখে খুঁজুন', hintEn: 'Search by name' },
    ],
  },
  {
    key: 'talk', bn: 'সহকারী', en: 'Assistant',
    items: [
      { href: '/f0', icon: 'microphone-message', bn: 'কথা বলুন', en: 'Talk', hintBn: 'মুখে বলুন বা লিখুন', hintEn: 'Speak or type' },
      { href: '/scripts', icon: 'text-box-edit-outline', bn: 'তৈরি উত্তর', en: 'Ready answers', hintBn: 'বারবার লাগে এমন উত্তর', hintEn: 'Answers used again and again' },
    ],
  },
  {
    key: 'people', bn: 'মানুষ', en: 'People', folded: true,
    items: [
      { href: '/profile', icon: 'account-group-outline', bn: 'মানুষ ও সম্পর্ক', en: 'People', hintBn: 'কে কে, কীভাবে কথা বলবে', hintEn: 'Who is who' },
      { href: '/memory', icon: 'brain', bn: 'স্মৃতি', en: 'Memory', hintBn: 'প্রতি মানুষের কথা মনে রাখা', hintEn: 'What to remember per person' },
      { href: '/call-log', icon: 'phone-missed', bn: 'কলের হিসাব', en: 'Call records', hintBn: 'আসা, যাওয়া ও মিসড কল', hintEn: 'Incoming, outgoing and missed calls' },
    ],
  },
  {
    key: 'tasks', bn: 'কাজ', en: 'Tasks', folded: true,
    items: [
      { href: '/tasks', icon: 'checkbox-marked-circle-outline', bn: 'কাজ', en: 'Tasks', hintBn: 'কাকে কী কথা দিয়েছেন, কী বাকি', hintEn: 'What you promised and what is left' },
      { href: '/pending', icon: 'clipboard-list-outline', bn: 'বাকি কাজ', en: 'Pending', hintBn: 'যা যা বাকি, এক জায়গায়', hintEn: 'Everything still waiting, in one place' },
      { href: '/followup', icon: 'brain', bn: 'মনে রাখা ও বাকি কাজ', en: 'Memory & follow-up', hintBn: 'কী শেষ, কী বাকি', hintEn: 'Done and pending' },
      { href: '/tracking', icon: 'clipboard-check-outline', bn: 'কাজের হিসাব', en: 'Work tracking', hintBn: 'শেষ, বাকি, দেরি, আটকে', hintEn: 'Done, pending, late, stuck' },
      { href: '/routine', icon: 'calendar-clock', bn: 'সময়সূচি ও জায়গা', en: 'Routine & places', hintBn: 'কখন কোন অবস্থা চলবে', hintEn: 'Which mode runs when' },
    ],
  },
  {
    key: 'shop', bn: 'দোকান (ABO)', en: 'Shop (ABO)', folded: true,
    items: [
      { href: '/shop', icon: 'bell-ring-outline', bn: 'দোকানের খবর', en: 'Shop news', hintBn: 'অর্ডার, বুকিং, টাকা মেলানো', hintEn: 'Orders, bookings, payments' },
      { href: '/coex', icon: 'storefront-outline', bn: 'দোকান ও পেমেন্ট', en: 'Shop & payments', hintBn: 'হিসাব ও পণ্য', hintEn: 'Accounts and products' },
      { href: '/report', icon: 'chart-box-outline', bn: 'রিপোর্ট', en: 'Report', hintBn: 'সপ্তাহের হিসাব', hintEn: 'The week in numbers' },
    ],
  },
  {
    key: 'alerts', bn: 'জরুরি খবর ও হিসাব', en: 'Alerts & history', folded: true,
    items: [
      { href: '/alerts', icon: 'bell-outline', bn: 'জরুরি খবর', en: 'Alerts', hintBn: 'জরুরি খবর সবার আগে', hintEn: 'Urgent news first' },
      { href: '/sent-audit', icon: 'send-check', bn: 'যা পাঠানো হয়েছে', en: 'What was sent', hintBn: 'সহকারীর পাঠানো বার্তা', hintEn: 'Messages the assistant sent' },
      { href: '/ai-audit', icon: 'shield-lock-outline', bn: 'সহকারী কী করেছে', en: 'What the assistant did', hintBn: 'সিদ্ধান্ত ও গোপনীয়তার হিসাব', hintEn: 'Decisions and privacy counts' },
      { href: '/trust', icon: 'shield-check-outline', bn: 'সহকারী কতটা ঠিক', en: 'How right it is', hintBn: 'কত উত্তর না বদলে গেছে, কী শিখেছে', hintEn: 'Accuracy and what it learned' },
    ],
  },
  {
    key: 'settings', bn: 'সেটিংস', en: 'Settings',
    items: [
      { href: '/settings', icon: 'cog-outline', bn: 'সেটিংস', en: 'Settings', hintBn: 'পছন্দ ও সুরক্ষা', hintEn: 'Preferences and safety' },
      { href: '/rules', icon: 'robot-outline', bn: 'নিয়ম ও অবস্থা', en: 'Rules & status', hintBn: 'সব চালু/বন্ধ সুইচ ও ধরন', hintEn: 'All on/off switch and modes' },
      { href: '/ai', icon: 'brain', bn: 'সহকারীর বুদ্ধি (চাবি)', en: 'AI connection (keys)', hintBn: 'বুদ্ধির সংযোগ', hintEn: 'The assistant’s brain' },
      { href: '/ondevice', icon: 'cellphone-cog', bn: 'ফোনের নিজের বুদ্ধি', en: 'Phone brain', hintBn: 'ইন্টারনেট ছাড়াও উত্তর', hintEn: 'Answers without internet' },
      { href: '/channels', icon: 'apps', bn: 'WhatsApp Business ও Telegram বট', en: 'WhatsApp Business & Telegram bot', hintBn: 'সংযোগ চালু বা বন্ধ', hintEn: 'Turn the connection on or off' },
      { href: '/setup', icon: 'shield-check-outline', bn: 'অনুমতি', en: 'Permissions', hintBn: 'ফোনের অনুমতি', hintEn: 'Phone permissions' },
      { href: '/vivo-setup', icon: 'cellphone-cog', bn: 'ফোনের সাজানো (Vivo)', en: 'Phone setup (Vivo)', hintBn: 'অ্যাপ যাতে বন্ধ না হয়', hintEn: 'So the app keeps running' },
      { href: '/lock-setup', icon: 'cellphone-lock', bn: 'অ্যাপের তালা', en: 'App lock', hintBn: 'PIN দিয়ে সুরক্ষা', hintEn: 'Protected with a PIN' },
      { href: '/health', icon: 'heart-pulse', bn: 'সব ঠিক আছে কি না', en: 'Is everything OK?', hintBn: 'সমস্যা থাকলে এক চাপে ঠিক করুন', hintEn: 'Find and fix problems' },
      { href: '/simulate', icon: 'flask-outline', bn: 'উত্তর পরীক্ষা', en: 'Test a reply', hintBn: 'পাঠানোর আগে দেখে নিন', hintEn: 'See it before anything is sent' },
      { href: '/tour', icon: 'school-outline', bn: 'এক নজরে দেখুন', en: 'Quick tour', hintBn: 'ছোট্ট পরিচিতি', hintEn: 'A short introduction' },
      { href: '/about', icon: 'information-outline', bn: 'অ্যাপ সম্পর্কে', en: 'About', hintBn: 'তথ্য ও সংস্করণ', hintEn: 'Information and version' },
    ],
  },
];

/** Every menu entry right now, custom apps included. Read it fresh — it is not a snapshot. */
export const allMenuItems = (): MenuItem[] => MENU.flatMap((s) => s.items);

/** Built-in entries only (kept for callers that need a stable list); use allMenuItems() for the live list. */
export const ALL_ITEMS: MenuItem[] = MENU.flatMap((x) => x.items);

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
  return 'SUMONIX AI';
}
