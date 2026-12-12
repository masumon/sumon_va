import type { BridgeStatus } from '../../modules/va-bridge';
import type { ChannelsInfo } from './api';
import type { ModuleDef } from './modules';
import { num } from './bd';

/**
 * What it takes to connect each platform, and whether each step is done — worked out from what the phone and the server report.
 * The guide on a module screen, the status badges on the module list and the connect test all read this one place.
 */
export type Check = { key: string; ok: boolean; bn: string; en: string; hintBn: string; hintEn: string; fix?: { route?: string; bn: string; en: string } };

export type ConnectInput = { bridge: BridgeStatus; channels: ChannelsInfo | null; received: number; installed: (pkg: string) => boolean };

export type Guide = { stepsBn: string[]; stepsEn: string[] };

const NOTIF_STEPS_BN = [
  'আগে অ্যাপটি এই ফোনে বসিয়ে লগইন করে নিন।',
  'নিচের “অনুমতি” অংশে গিয়ে “চ্যাট অ্যাপের বার্তা পড়া” চালু করুন। এটা শুধু একবারই করতে হয়।',
  'নিচের তালিকায় এই অ্যাপের পাশের সুইচটা চালু করুন।',
  'ওই অ্যাপের নিজের সেটিংসে গিয়ে বার্তার জানানোর বার্তা চালু রাখুন। জানানোর বার্তায় বার্তার লেখা দেখানোর সেটিংটা বন্ধ করবেন না।',
  '“সংযোগ পরীক্ষা করুন” চাপুন। তারপর অন্য কোনো ফোন থেকে ওই অ্যাপে আপনাকে একটা বার্তা পাঠাতে বলুন। বার্তা এসে গেলে বুঝবেন সংযোগ ঠিক আছে।',
];
const NOTIF_STEPS_EN = [
  'The app must be installed and signed in on this phone.',
  'In “Permissions” below, switch on “Read chat-app messages” (only once).',
  'Switch this app on in the list below.',
  'In that app’s own settings keep message notifications on, and do not hide the message text in notifications.',
  'Press “Test connection”, then ask someone to send you a message in that app from another phone. When it arrives, the connection works.',
];

export function guideFor(m: ModuleDef): Guide {
  if (m.whatsapp === 'business') {
    return {
      stepsBn: ['নিচের “WhatsApp Business — সারাদিন সচল” কার্ডে QR দিয়ে ব্যবসার নম্বরটি যুক্ত করুন।', '“সংযোগ পরীক্ষা করুন” চাপুন।', 'অন্য কোনো ফোন থেকে ব্যবসার নম্বরে একটা বার্তা পাঠান। বার্তা এখানে এলেই বুঝবেন সব ঠিক আছে — ফোন বন্ধ থাকলেও বার্তা আসবে।'],
      stepsEn: ['In the “WhatsApp Business — always on” card below, link the business number with the QR code.', 'Press “Test connection”.', 'Send a message to the business number from another phone. When it arrives here, all is well — messages arrive even while this phone is off.'],
    };
  }
  if (m.whatsapp === 'personal') {
    return {
      stepsBn: ['ব্যক্তিগত WhatsApp এই ফোনে খোলা ও লগইন করা থাকতে হবে।', 'নিচের “অনুমতি” অংশে গিয়ে “চ্যাট অ্যাপের বার্তা পড়া” চালু করুন। এটা শুধু একবারই করতে হয়।', 'নিচের তালিকায় WhatsApp Personal-এর পাশের সুইচটা চালু করুন।', 'ব্যক্তিগত WhatsApp-এর নিজের সেটিংসে বার্তার খবর (নোটিফিকেশন) চালু রাখুন, আর খবরে বার্তার লেখা দেখানো বন্ধ করবেন না।', '“সংযোগ পরীক্ষা করুন” চাপুন। তারপর অন্য কোনো ফোন থেকে আপনার ব্যক্তিগত নম্বরে একটা বার্তা পাঠাতে বলুন।'],
      stepsEn: ['WhatsApp Personal must be installed and signed in on this phone.', 'In “Permissions” below, switch on “Read chat-app messages” (only once).', 'Switch WhatsApp Personal on in the list below.', 'In WhatsApp Personal’s own settings keep message notifications on, and do not hide the message text in them.', 'Press “Test connection”, then ask someone to send a message to your personal number from another phone.'],
    };
  }
  if (m.auto === 'telegram') {
    return {
      stepsBn: ['Telegram-এ @BotFather খুলুন। বট না থাকলে /newbot লিখে বটের নাম ও ব্যবহারকারীর নাম দিন (শেষে bot থাকতে হবে)। বট থাকলে /mybots → আপনার বট → API Token।', 'সেখান থেকে বটের গোপন চাবিটা কপি করে নিচের “বটের গোপন চাবি” ঘরে বসান। চাবিটা কাউকে দেখাবেন না — বসানোর পর অ্যাপে আর দেখা যাবে না।', '“সংযোগ করুন” চাপুন। বটের নাম (@…) দেখালে বুঝবেন চাবি ঠিক আছে আর বার্তা আসার পথ চালু হয়েছে।', 'এবার Telegram-এ আপনার বটকে প্রথমে /start, তারপর /id লিখুন। যে সংখ্যাটা আসবে সেটা “আপনার Telegram আইডি” ঘরে বসিয়ে আবার “সংযোগ করুন” চাপুন।', 'নিচে “টেলিগ্রাম চালু” সুইচটা চালু করুন। তারপর “সংযোগ পরীক্ষা করুন” চেপে অন্য অ্যাকাউন্ট থেকে বটকে একটা বার্তা লিখুন।', 'ব্যক্তিগত Telegram-এর চ্যাট বটে আনতে চাইলে BotFather-এ /mybots → আপনার বট → Bot Settings → Business Mode চালু করুন, তারপর Telegram-এর সেটিংস থেকে বটটাকে ব্যবসায়িক সহকারী হিসেবে যোগ করুন।'],
      stepsEn: ['Open @BotFather in Telegram. No bot yet: /newbot → name and username (ending in bot). Already have one: /mybots → your bot → API Token.', 'Copy the bot’s secret key into the “Bot secret key” box below. Never show it to anyone — after saving, the app never shows it again.', 'Press “Connect”. Seeing the bot name (@…) means the key is right and messages can arrive.', 'In Telegram write /start then /id to your bot. Put the number that comes back into “Your Telegram id” and press “Connect” again.', 'Switch “Telegram on” below, then press “Test connection” and write to the bot from another account.', 'For your personal Telegram chats: BotFather → /mybots → your bot → Bot Settings → Business Mode on, then add the bot as a business assistant in Telegram settings.'],
    };
  }
  if (m.auto === 'sms') {
    return {
      stepsBn: ['নিচের “অনুমতি” অংশ থেকে SMS পাওয়া, SMS পাঠানো আর মিসড কলের অনুমতি দিন।', 'ফোনে সিম বসানো আছে কিনা আর নেটওয়ার্ক পাচ্ছে কিনা দেখে নিন।', '“সংযোগ পরীক্ষা করুন” চাপুন। তারপর অন্য ফোন থেকে এই নম্বরে একটা SMS পাঠান, অথবা একটা মিসড কল দিন।'],
      stepsEn: ['Allow SMS receive/send and missed-call permissions in “Permissions”.', 'Make sure the SIM and signal are fine.', 'Press “Test connection”, then send an SMS (or give a missed call) to this number from another phone.'],
    };
  }
  return { stepsBn: NOTIF_STEPS_BN, stepsEn: NOTIF_STEPS_EN };
}

export function computeChecks(m: ModuleDef, { bridge, channels, received, installed }: ConnectInput): Check[] {
  const out: Check[] = [];
  const got: Check = { key: 'received', ok: received > 0, bn: 'বার্তা এসেছে', en: 'A message has arrived', hintBn: received > 0 ? `${num(received, true)} জন এখানে লিখেছেন` : 'এখনও কেউ লেখেননি, সংযোগ পরীক্ষা করুন', hintEn: received > 0 ? `${received} people wrote here` : 'Nobody has written yet — run the test' };

  if (m.auto === 'telegram') {
    const tg = channels?.telegram;
    out.push({ key: 'token', ok: !!tg?.configured, bn: 'বটের গোপন চাবি বসানো', en: 'Bot secret key set', hintBn: tg?.configured ? `@${tg.bot ?? ''}` : 'নিচের ঘরে @BotFather থেকে পাওয়া গোপন চাবিটা বসিয়ে “সংযোগ করুন” চাপুন', hintEn: tg?.configured ? `@${tg.bot ?? ''}` : 'Paste the secret key from @BotFather below and press “Connect”' });
    out.push({ key: 'webhook', ok: !!tg?.url, bn: 'Telegram থেকে বার্তা আসার পথ চালু', en: 'Messages are arriving', hintBn: tg?.url ? 'Telegram থেকে বার্তা আসছে' : 'নিচের “সংযোগ করুন” বোতামে চাপুন', hintEn: tg?.url ? 'Messages from Telegram are arriving' : 'Tap “Connect” below' });
    out.push({ key: 'owner', ok: !!tg?.owner_set, bn: 'আপনার Telegram আইডি বসানো', en: 'Your Telegram id set', hintBn: tg?.owner_set ? 'নির্দেশ শুধু আপনার আইডি থেকে মানা হবে' : 'বটকে /id লিখুন; যে সংখ্যাটা আসবে সেটা নিচের ঘরে বসিয়ে “সংযোগ করুন” চাপুন', hintEn: tg?.owner_set ? 'Commands work only from your id' : 'Write /id to the bot, put the number below and press “Connect”' });
    out.push({ key: 'on', ok: !!channels?.settings.telegram.enabled, bn: 'Telegram চালু (সুইচ)', en: 'Telegram switched on', hintBn: channels?.settings.telegram.enabled ? 'চালু আছে' : 'নিচের সুইচটা চালু করুন', hintEn: channels?.settings.telegram.enabled ? 'On' : 'Turn the switch below on' });
    out.push(got);
    return out;
  }
  if (m.auto === 'sms') {
    out.push({ key: 'sms', ok: bridge.smsReceive && bridge.smsSend, bn: 'SMS পাওয়া ও পাঠানোর অনুমতি', en: 'SMS receive/send permission', hintBn: 'অনুমতির পাতা থেকে দিন', hintEn: 'Grant it in Permissions', fix: { route: '/setup', bn: 'অনুমতি দিন', en: 'Grant' } });
    out.push({ key: 'calls', ok: bridge.phoneState && bridge.callLog, bn: 'মিসড কল ধরার অনুমতি', en: 'Missed-call permission', hintBn: 'অনুমতির পাতা থেকে দিন', hintEn: 'Grant it in Permissions', fix: { route: '/setup', bn: 'অনুমতি দিন', en: 'Grant' } });
    out.push({ key: 'service', ok: bridge.serviceAlive, bn: 'পেছনে মিলিয়ে নেওয়া চালু', en: 'Updating in the background', hintBn: bridge.serviceAlive ? 'চলছে' : 'বন্ধ আছে, অনুমতির পাতায় দেখুন', hintEn: bridge.serviceAlive ? 'Running' : 'Stopped — see Permissions', fix: { route: '/setup', bn: 'ঠিক করুন', en: 'Fix' } });
    out.push(got);
    return out;
  }
  if (m.whatsapp === 'business') {
    // The business number reaches the assistant over the internet, phone on or off. It counts as joined
    // once business messages have arrived, or while we cannot tell yet (never hide it on a guess), or
    // when the phone's business app is being read. The phone steps are a bonus, not a requirement.
    const waMessages = channels?.channels.find((c) => c.key === 'whatsapp')?.messages ?? 0;
    const phoneRead = bridge.notificationAccess && bridge.packages.includes('com.whatsapp.w4b');
    const joined = channels === null || waMessages > 0 || received > 0 || phoneRead;
    out.push({ key: 'joined', ok: joined, bn: 'ব্যবসার নম্বর যুক্ত আছে', en: 'The business number is joined', hintBn: joined ? 'ব্যবসার নম্বরের বার্তা সহকারীর কাছে আসছে' : 'নিচের কার্ডে QR দিয়ে ব্যবসার নম্বরটি যুক্ত করুন', hintEn: joined ? 'Business-number messages reach the assistant' : 'Link the business number with the QR code in the card below' });
    out.push(got);
    return out;
  }
  // chat apps read from the phone's notifications
  const apps = m.apps ?? [];
  const here = apps.some((a) => installed(a.pkg));
  const watched = apps.some((a) => bridge.packages.includes(a.pkg));
  out.push({ key: 'installed', ok: here, bn: 'অ্যাপ এই ফোনে আছে', en: 'App is on this phone', hintBn: here ? 'পাওয়া গেছে' : 'ফোনে বসিয়ে লগইন করুন', hintEn: here ? 'Found' : 'Install it and sign in' });
  out.push({ key: 'access', ok: bridge.notificationAccess, bn: 'চ্যাট অ্যাপের বার্তা পড়ার অনুমতি', en: 'Permission to read chat-app messages', hintBn: bridge.notificationAccess ? 'দেওয়া আছে' : 'অনুমতির পাতা থেকে চালু করুন', hintEn: bridge.notificationAccess ? 'Granted' : 'Switch it on in Permissions', fix: { route: '/setup', bn: 'চালু করুন', en: 'Switch on' } });
  out.push({ key: 'watched', ok: watched, bn: 'এই অ্যাপের সুইচ চালু', en: 'This app’s switch is on', hintBn: watched ? 'চালু আছে' : 'নিচের তালিকায় অ্যাপের সুইচটা চালু করুন', hintEn: watched ? 'On' : 'Turn the app’s switch on below' });
  out.push({ key: 'battery', ok: bridge.batteryExempt && bridge.serviceAlive, bn: 'পেছনে চলতে পারছে', en: 'Can run in the background', hintBn: bridge.batteryExempt && bridge.serviceAlive ? 'চলছে, ব্যাটারি সীমাহীন' : 'ব্যাটারি “সীমাহীন” না করলে ফোন অ্যাপটাকে বন্ধ করে দেয়', hintEn: bridge.batteryExempt && bridge.serviceAlive ? 'Running, battery unrestricted' : 'If battery is not “unrestricted” the phone puts it to sleep', fix: { route: '/setup', bn: 'ঠিক করুন', en: 'Fix' } });
  out.push(got);
  return out;
}

export type Verdict = 'ok' | 'partial' | 'off';

/** Green when messages really arrive and the phone can keep the background alive, amber when set up but nothing seen yet or the battery exemption is missing (it works now, but the phone may kill it), red when a required step is missing. */
export function verdict(checks: Check[]): Verdict {
  const must = checks.filter((c) => c.key !== 'received' && c.key !== 'battery');
  if (must.some((c) => !c.ok)) return 'off';
  // The battery check used to be ignored here, so a channel showed green while its own
  // battery row was red — "can run in the background" failing means it will stop.
  if (checks.find((c) => c.key === 'battery')?.ok === false) return 'partial';
  return checks.find((c) => c.key === 'received')?.ok ? 'ok' : 'partial';
}
