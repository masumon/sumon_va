/**
 * Phase 10 (app part) — Vivo সেটআপ চেকলিস্ট + FCM জাগানো সুইচ।
 *
 * Vivo (আর Xiaomi/Oppo/Samsung) ব্যাটারি-সেভার ফোরগ্রাউন্ড সার্ভিসও মেরে ফেলে —
 * কোড দিয়ে হারানো যায় না, মালিকের হাতের কাজ। তাই চেকলিস্ট: ধাপে ধাপে সহজ বাংলা,
 * যেখানে সিস্টেম সেটিংস খোলা যায় সেখানে "খুলুন" বোতাম, যেখানে যায় না সেখানে হাতে করার নির্দেশ।
 * ব্যাটারি-ছাড় (whitelist) ইতিমধ্যে আছে: bridge.getStatus().batteryExempt +
 * bridge.openBatterySettings() — জোর করে চাওয়া হয় না, একবার দেখিয়ে দেওয়া হয়।
 *
 * FCM: Firebase কনফিগ (google-services.json + firebase-messaging) ছাড়া FCM চলে না —
 * সেটা এই বিল্ডে নেই। FcmWakeReceiver তাই ডিফল্টে বন্ধ (manifest enabled=false) আর
 * সুইচও ডিফল্টে বন্ধ; Firebase না থাকলে সুইচ কিছু করে না, স্ক্রিন সেটা সৎভাবে বলে।
 */

export type VivoStepKey = 'high-bg-power' | 'battery-unrestricted' | 'autostart' | 'pause-if-unused' | 'recents-lock';

export type VivoStep = {
  key: VivoStepKey;
  titleBn: string;
  howBn: string[];
  /** 'battery' = ব্যাটারি-ছাড়ের অনুরোধ খুলুন · 'batteryUsage' = ব্যাটারি ব্যবহারের পাতা খুলুন · 'vivoPower' = Vivo-র High background power পাতা · 'autostart' = Vivo অটোস্টার্ট পাতা · 'app' = অ্যাপের তথ্য খুলুন · 'manual' = হাতে করতে হবে */
  open: 'battery' | 'batteryUsage' | 'vivoPower' | 'autostart' | 'app' | 'manual';
  doneLabelBn: string;
};

/**
 * ধাপের ক্রম: প্রথমে ব্যাটারির দুটি — তবে দুটি আলাদা পাতা (ব্যাটারি ব্যবহারের পাতা আর
 * ব্যাটারি-ছাড়ের অনুরোধ), তারপর অ্যাপ-তথ্যের দুটি (একই পেজে),
 * শেষে হাতে করা Recents তালা। প্রতিটি ধাপে সর্বোচ্চ দুই লাইন: কোথায় যাবেন, কী চালু/বন্ধ করবেন।
 */
export const VIVO_STEPS: VivoStep[] = [
  {
    key: 'high-bg-power',
    titleBn: 'পেছনে বেশি বিদ্যুৎ খরচ চালু (ফোনে যে নামে আছে: High background power)',
    // বোতামটি Vivo-র নিজের "Background power consumption management" পাতা খোঁজে —
    // না মিললে ব্যাটারি ব্যবহারের পাতায় পড়ে, তখন সেখান থেকে ফিরে সেটিংস → ব্যাটারি থেকে
    // নিজে খুঁজতে হয়। ব্যাটারি-ছাড়ের অনুরোধের পাতা এখানে ভুল পাতা, তাই আলাদা।
    howBn: ['নিচের বোতামে Vivo-র “পেছনে বেশি বিদ্যুৎ খরচ” পাতা খুলবে', 'সেখানে এই অ্যাপটি খুঁজে চালু করুন — না খুললে সেটিংস → ব্যাটারি → Background power consumption management খুঁজুন'],
    open: 'vivoPower',
    doneLabelBn: 'চালু আছে ✓',
  },
  {
    key: 'battery-unrestricted',
    titleBn: 'ব্যাটারি: কোনো বাধা নয় (ফোনে: Unrestricted)',
    howBn: ['নিচের বোতামে ব্যাটারি-ছাড়ের অনুরোধ খুলবে', '“অনুমতি দিন” চাপুন — এই অ্যাপ ব্যাটারি অপ্টিমাইজেশনের বাইরে থাকবে'],
    open: 'battery',
    doneLabelBn: 'ছাড় পাওয়া আছে ✓',
  },
  {
    key: 'autostart',
    titleBn: 'অটোস্টার্ট চালু',
    // App info-তে অটোস্টার্ট সুইচ নেই — বোতামটি Vivo-র অটোস্টার্ট পাতা খোঁজে।
    // না খুললে সেটিংসের খোঁজে "Autostart" লিখে খুঁজতে হয়।
    howBn: ['নিচের বোতামে Vivo-র অটোস্টার্ট পাতা খুলবে', 'সেখানে এই অ্যাপ চালু করুন — না খুললে সেটিংসে “Autostart” খুঁজুন'],
    open: 'autostart',
    doneLabelBn: 'চালু আছে ✓',
  },
  {
    key: 'pause-if-unused',
    titleBn: '“ব্যবহার না হলে থামিয়ে দিন” বন্ধ (ফোনে: Pause if unused)',
    howBn: ['একই অ্যাপ-তথ্য পেজে “Pause app activity if unused” খুঁজুন', 'বন্ধ করুন — নইলে কয়েকদিন অ্যাপ না খুললে ফোন অনুমতি কেড়ে নিয়ে সহকারী থামিয়ে দেবে'],
    open: 'app',
    doneLabelBn: 'বন্ধ করা আছে ✓',
  },
  {
    key: 'recents-lock',
    titleBn: 'সাম্প্রতিক অ্যাপে তালা (ফোনে: Recents lock)',
    howBn: ['নিচের ▢ বোতাম চেপে সাম্প্রতিক অ্যাপ খুলুন', 'এই অ্যাপের কার্ডে তালা চিহ্ন চাপুন — সোয়াইপে মুছবে না'],
    open: 'manual',
    doneLabelBn: 'তালা দেওয়া আছে ✓',
  },
];

/** ব্রিজের অবস্থা থেকে কোন ধাপগুলো নিশ্চিতভাবে হয়েছে — বাকিগুলো "জানা যায়নি", ভান করা হয় না। */
export function vivoStepDone(key: VivoStepKey, status: { batteryExempt: boolean; serviceAlive: boolean }): boolean | null {
  if (key === 'battery-unrestricted') return status.batteryExempt;
  // অটোস্টার্ট / Pause-if-unused / Recents লক / High background power — Android API দিয়ে পড়া যায় না; মালিক নিজে টিক দেবেন, ভান করা হয় না।
  return null;
}

export function vivoDoneCount(steps: { key: VivoStepKey; done: boolean | null }[]): number {
  return steps.filter((s) => s.done === true).length;
}

/** FCM জাগানো সুইচ — Firebase না থাকলে সুইচ যতই চালু থাকুক, কিছুই হবে না (inert)। */
export function fcmEffective(args: { switchOn: boolean; firebaseConfigured: boolean }): boolean {
  return args.switchOn && args.firebaseConfigured;
}

export function fcmNoteBn(args: { switchOn: boolean; firebaseConfigured: boolean }): string {
  if (!args.firebaseConfigured) return 'জাগানোর ব্যবস্থা এখনো বসানো হয়নি — এই সুইচ এখন কিছু করবে না। সহকারীর সিস্টেম থেকে জাগানোর ব্যবস্থা বসলে তখন চালু করবেন।';
  if (!args.switchOn) return 'বন্ধ আছে — ফোনকে সহকারীর সিস্টেম জাগাবে না, ফোন নিজে সহকারীর সিস্টেমের সাথে যোগাযোগ রাখবে।';
  return 'চালু আছে — সহকারীর সিস্টেম জরুরি বার্তায় ফোনকে জাগাতে পারবে।';
}
