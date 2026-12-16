import type { BridgeStatus } from '../../modules/va-bridge';
import type { ChannelsInfo, HubSummary, Overview } from './api';
import { PERMISSIONS } from './permissions';

/** Bangla digits for the Bangla texts below. */
const bd = (n: number | string) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]!);

/**
 * Everything that can go wrong, worked out from what the app already knows. Each problem says WHAT happened, WHY, and WHAT TO DO,
 * and carries a fix target. The banner, the Health screen and the problem notification all read this one function.
 */
export type Severity = 'critical' | 'warn' | 'info';
export type Fix = { route?: string; action?: 'restart-sync' | 'retry'; bn: string; en: string };
export type Issue = { key: string; severity: Severity; bn: string; en: string; whyBn: string; whyEn: string; fix?: Fix };

export type HealthInputs = {
  bridge: BridgeStatus;
  overview: Overview | null;
  overviewError: string | null;
  channels: ChannelsInfo | null;
  hub: HubSummary | null;
  now: number;
  /** ms since the app came to the screen. Right after opening, the phone needs a few seconds to reconnect —
   *  "no connection" then is old news, not a problem (owner 2026-12-16: "বেশিরভাগ সময় দেখায় সংযোগ নেই"). */
  sinceOpenMs?: number;
};

/** The phone's own sync note sometimes carries a Java error name ("সিঙ্ক ব্যর্থ: SocketTimeoutException"): never shown. */
export function plainSyncError(raw: string): string {
  if (!raw) return '';
  if (/[A-Za-z]{6,}(Exception|Error)|[A-Z][a-z]+[A-Z]\w+/.test(raw)) return 'ইন্টারনেট বা সহকারীর কাছে পৌঁছাতে সমস্যা হচ্ছে — নিজে থেকে আবার চেষ্টা হচ্ছে।';
  return raw;
}

const OPEN_GRACE_MS = 45_000;

const RANK: Record<Severity, number> = { critical: 0, warn: 1, info: 2 };

export function computeIssues({ bridge, overview, overviewError, channels, hub, now, sinceOpenMs }: HealthInputs): Issue[] {
  const out: Issue[] = [];
  const justOpened = sinceOpenMs !== undefined && sinceOpenMs < OPEN_GRACE_MS;
  const revoked = !!bridge.lastError && bridge.lastError.includes('বাতিল');

  if (revoked || (overviewError && overviewError.includes('বাতিল'))) {
    out.push({ key: 'revoked', severity: 'critical', bn: 'এই ফোনে ঢোকার মেয়াদ শেষ হয়ে গেছে', en: 'This phone is signed out', whyBn: 'এই ফোনের অনুমতি বাতিল হয়েছে বা মেয়াদ শেষ। তাই নতুন বার্তা আসছে না। “আবার ঢুকুন” চাপুন।', whyEn: 'The phone’s access was revoked or expired. Messages are not arriving.', fix: { route: '/login', bn: 'আবার ঢুকুন', en: 'Sign in again' } });
  } else if (overviewError && overviewError.includes('সময় লাগছে')) {
    // Only slow, not down: a calm note, never a red alarm.
    out.push({ key: 'slow', severity: 'info', bn: 'সহকারী একটু ধীরে সাড়া দিচ্ছে', en: 'The assistant system is answering slowly', whyBn: 'বিনা খরচের সহকারী মাঝে মাঝে ঘুম থেকে উঠতে সময় নেয়। অপেক্ষা করলেই ঠিক হয়ে যায়।', whyEn: 'The free assistant system sometimes needs a moment to wake. It sorts itself out.', fix: { action: 'retry', bn: 'আবার দেখুন', en: 'Check again' } });
  } else if (overviewError && justOpened) {
    out.push({ key: 'connecting', severity: 'info', bn: 'সহকারীর সাথে যোগ হচ্ছে…', en: 'Connecting…', whyBn: 'অ্যাপ খোলার পর কয়েক সেকেন্ড লাগে। নিজে থেকেই ঠিক হয়ে যাবে।', whyEn: 'It takes a few seconds after opening.', fix: { action: 'retry', bn: 'আবার দেখুন', en: 'Check again' } });
  } else if (overviewError) {
    out.push({ key: 'offline', severity: 'critical', bn: 'সহকারীর সাথে যোগাযোগ হচ্ছে না', en: 'Cannot reach the assistant system', whyBn: `${bd(overviewError)}। হয় ইন্টারনেট বন্ধ, নয়তো সহকারী ঘুমিয়ে আছে (বিনা খরচের সহকারী মাঝে মাঝে ঘুমায়, আধ মিনিটের মধ্যে জেগে ওঠে)। ইন্টারনেট দেখে নিন, তারপর “আবার চেষ্টা” চাপুন।`, whyEn: `${overviewError} — the internet is off, or the (free) assistant system is waking up; it takes about half a minute.`, fix: { action: 'retry', bn: 'আবার চেষ্টা', en: 'Try again' } });
  }

  if (!bridge.serviceAlive) {
    out.push({ key: 'sync-stopped', severity: 'critical', bn: 'পেছনে মিলিয়ে নেওয়া বন্ধ আছে', en: 'Updating in the background is stopped', whyBn: 'ফোন অ্যাপটাকে বন্ধ করে দিয়েছে। তাই নতুন বার্তা আসছে না, জরুরি অ্যালার্মও বাজবে না। “মিলিয়ে নেওয়া চালু করুন” চাপুন।', whyEn: 'The phone stopped the app. New messages and urgent alarms will not arrive.', fix: { action: 'restart-sync', bn: 'মিলিয়ে নেওয়া চালু করুন', en: 'Start updating again' } });
  } else if (justOpened) {
    // just opened: the background link is reconnecting — judge it after the grace period
  } else if (bridge.lastError && !revoked && (!bridge.lastOk || now - bridge.lastOk > 3 * 60_000)) {  // short failures heal themselves
    out.push({ key: 'sync-error', severity: 'warn', bn: 'মিলিয়ে নেওয়ায় সমস্যা', en: 'Updating problem', whyBn: plainSyncError(bridge.lastError), whyEn: bridge.lastError, fix: { action: 'restart-sync', bn: 'মিলিয়ে নেওয়া আবার চালু', en: 'Start updating again' } });
  } else if (bridge.lastOk && now - bridge.lastOk > 5 * 60_000) {
    const mins = Math.round((now - bridge.lastOk) / 60_000);
    out.push({ key: 'sync-stale', severity: 'warn', bn: 'অনেকক্ষণ ধরে সংযোগ নেই', en: 'No connection for a while', whyBn: `${bd(mins)} মিনিট আগে শেষবার সংযোগ হয়েছিল। ইন্টারনেট বন্ধ থাকতে পারে, নয়তো ব্যাটারির সীমার কারণে ফোন অ্যাপ থামিয়ে দিয়েছে। অনুমতির পাতায় ব্যাটারি “সীমাহীন” করুন।`, whyEn: `Last updated ${mins} min ago. Battery limits or no internet may be the reason.`, fix: { route: '/setup', bn: 'অনুমতি দেখুন', en: 'Check permissions' } });
  }

  if (bridge.queued > 0) {
    out.push({ key: 'queued', severity: 'warn', bn: `${bd(bridge.queued)}টি বার্তা পাঠানো বাকি`, en: `${bridge.queued} messages waiting to upload`, whyBn: 'ইন্টারনেট ছিল না। ইন্টারনেট এলে বার্তাগুলো নিজে থেকেই চলে যাবে, কিছু হারাবে না।', whyEn: 'There was no internet. They go up by themselves when it returns; nothing is lost.', fix: { action: 'retry', bn: 'এখনই চেষ্টা করুন', en: 'Try now' } });
  }

  // লিসেনারের অনুমতি চালু থাকলেও সে আসলে যুক্ত না থাকলে কোনো বার্তাই আসে না —
  // অনুমতির টিক একা সত্য বলে না। listenerConnected পুরোনো বিল্ডে undefined হতে পারে,
  // তখন (অজানা) কোনো সমস্যা ধরা হয় না।
  if (bridge.notificationAccess && bridge.listenerConnected === false) {
    out.push({ key: 'listener-unbound', severity: 'warn', bn: 'ফোন বার্তা পড়া থামিয়ে দিয়েছে', en: 'Message listener is not connected', whyBn: 'বার্তা পড়ার অনুমতি চালু আছে, কিন্তু ফোন এখন বার্তা পড়ার কাজটা থামিয়ে রেখেছে। তাই নতুন বার্তা আসছে না। অনুমতির পাতায় গিয়ে বার্তা পড়া একবার বন্ধ করে আবার চালু করুন।', whyEn: 'Notification access is on, but the listener is not connected right now, so no new messages arrive. Switch message reading off and on again on the Permissions page.', fix: { route: '/setup', bn: 'অনুমতি দেখুন', en: 'Check permissions' } });
  }

  const missing = PERMISSIONS.filter((p) => p.grade === 'must' && !p.ok(bridge));
  if (missing.length) {
    out.push({ key: 'permissions', severity: 'critical', bn: `${bd(missing.length)}টি জরুরি অনুমতি বাকি`, en: `${missing.length} essential permissions missing`, whyBn: 'এগুলো দিন: ' + missing.map((m) => m.bn).join(', '), whyEn: missing.map((m) => m.en).join(', '), fix: { route: '/setup', bn: 'অনুমতি দিন', en: 'Grant permissions' } });
  }

  // When the phone cannot reach the server at all, the AI list is old news; blaming the AI would send the owner to the wrong place.
  if (hub && !overviewError) {
    if (hub.connections.length === 0 || hub.working === 0) {
      out.push({ key: 'ai-down', severity: 'critical', bn: 'সহকারীর বুদ্ধি চলছে না', en: 'No AI is working', whyBn: `সহকারী বার্তা ভালো করে বুঝতে পারছে না, শুধু সাধারণ নিয়মে চলছে। তাই উত্তরের মান কমে যাবে। “বুদ্ধি ঠিক করুন” চেপে চাবি বা সংযোগ দেখুন।${hub.last_error?.text && /[\u0980-\u09FF]/.test(hub.last_error.text) ? bd(' শেষ সমস্যা: ' + hub.last_error.text) : ''}`, whyEn: `The assistant cannot understand messages and falls back to plain rules.${hub.last_error?.text ? ' Last problem: ' + hub.last_error.text : ''}`, fix: { route: '/ai', bn: 'বুদ্ধি ঠিক করুন', en: 'Fix AI' } });
    } else if (hub.connections.some((c) => c.enabled && (c.status === 'limit' || c.status === 'bad' || c.status === 'error'))) {
      const troubled = hub.connections.filter((c) => c.enabled && (c.status === 'limit' || c.status === 'bad' || c.status === 'error'));
      // A "limit" (credits/quota spent) is not a bad key: say which is which, so the owner is not sent to replace a good key.
      const parts = troubled.map((c) => `${c.label || c.provider}: ${c.status === 'limit' ? 'আজকের সীমা শেষ' : 'চাবি কাজ করছে না'}`);
      const partsEn = troubled.map((c) => `${c.label || c.provider}: ${c.status === 'limit' ? 'limit reached' : 'key not working'}`);
      out.push({ key: 'ai-partial', severity: 'warn', bn: 'বুদ্ধির কিছু চাবিতে সমস্যা আছে', en: 'Some AI connections have problems', whyBn: `${bd(parts.join(' · '))}। বাকিগুলো চলছে।`, whyEn: `${partsEn.join(' · ')}. Others still run.`, fix: { route: '/ai', bn: 'দেখুন', en: 'Review' } });
    }
  }

  if (channels && !overviewError) {
    const tg = channels.telegram;
    if (channels.settings.telegram.enabled && !tg.configured) {
      out.push({ key: 'tg-missing', severity: 'warn', bn: 'Telegram চালু আছে, কিন্তু বট নেই', en: 'Telegram is on but no bot', whyBn: 'বটের গোপন চাবি এখনো সহকারীর কাছে বসানো হয়নি। “দেখুন” চেপে ধাপগুলো অনুসরণ করুন।', whyEn: 'TELEGRAM_BOT_TOKEN is not set.', fix: { route: '/m/telegram', bn: 'দেখুন', en: 'Review' } });
    } else if (tg.configured && (tg.error || tg.last_error)) {
      out.push({ key: 'tg-error', severity: 'warn', bn: 'Telegram সংযোগে সমস্যা আছে', en: 'Telegram problem', whyBn: /[\u0980-\u09FF]/.test(tg.error || tg.last_error || '') ? (tg.error || tg.last_error || '') : 'টেলিগ্রাম থেকে বার্তা আসার পথে সমস্যা হয়েছে। সহকারী নিজে ঠিক করার চেষ্টা করছে; না হলে “দেখুন” চেপে “সংযোগ করুন” দিন।', whyEn: tg.error || tg.last_error || '', fix: { route: '/m/telegram', bn: 'দেখুন', en: 'Review' } });
    }
  }

  if (overview) {
    if (overview.failed_24h > 0) out.push({ key: 'send-failed', severity: 'warn', bn: `${bd(overview.failed_24h)}টি উত্তর পাঠানো যায়নি`, en: `${overview.failed_24h} replies failed to send`, whyBn: 'গত ২৪ ঘণ্টায় এমন হয়েছে। কোন কোন চ্যাটে হয়েছে, নিচের বোতামে দেখুন। কারণ প্রতিটি বার্তার নিচে লেখা আছে, আর সেখান থেকে আবার পাঠানো যায়।', whyEn: 'In the last 24 hours. The button shows which chats; the reason is under each message.', fix: { route: '/inbox?view=failed', bn: 'কোথায় হয়েছে দেখুন', en: 'Show where' } });
    // Emergency stop is separate from the main switch: it must be named here too (seen on the emulator 2026-12-16).
    if (overview.emergency_stop) out.push({ key: 'assistant-stopped', severity: 'warn', bn: 'সহকারী থামানো আছে', en: 'The assistant is stopped', whyBn: 'জরুরি থামানোর সুইচ চালু, তাই কাউকে কোনো উত্তর যাচ্ছে না — বার্তা শুধু জমা হচ্ছে। আবার চালাতে সুইচটা বন্ধ করুন।', whyEn: 'The emergency stop is on: no replies go out, messages are only collected.', fix: { route: '/master-plan', bn: 'আবার চালান', en: 'Resume' } });
    else if (!overview.enabled) out.push({ key: 'assistant-off', severity: 'info', bn: 'সহকারী বন্ধ আছে', en: 'The assistant is switched off', whyBn: 'এখন কোনো বার্তার খসড়া বা উত্তর তৈরি হচ্ছে না। আবার চালাতে “চালু করুন” চাপুন।', whyEn: 'No drafts or replies are being made.', fix: { route: '/rules', bn: 'চালু করুন', en: 'Switch on' } });
    if (overview.tasks_late > 0) out.push({ key: 'tasks-late', severity: 'info', bn: `${bd(overview.tasks_late)}টি কাজের সময় পেরিয়ে গেছে`, en: `${overview.tasks_late} tasks overdue`, whyBn: 'কাউকে কথা দিয়েছিলেন, কিন্তু সময় পেরিয়ে গেছে।', whyEn: 'You promised someone and the time has passed.', fix: { route: '/tasks', bn: 'কাজ দেখুন', en: 'Open tasks' } });
  }

  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}
