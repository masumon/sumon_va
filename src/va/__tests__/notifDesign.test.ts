import { describe, expect, test } from '@jest/globals';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * Notification design round 3 — কেন আগের নতুন design ফোনে দেখা যায়নি, তার
 * প্রতিটি কারণের পাহারা। এগুলো native (Kotlin/XML) চুক্তি, তাই source পড়ে
 * যাচাই করা হয়: কেউ ভুল করে পুরনো অবস্থায় ফিরিয়ে নিলে test ভাঙবে।
 */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const poll = read('modules/va-bridge/android/src/main/java/expo/modules/vabridge/PollService.kt');
const notifUi = read('modules/va-bridge/android/src/main/java/expo/modules/vabridge/NotifUi.kt');

describe('notification design সত্যিই ফোনে দেখা যাবে', () => {
  test('release shrinker নতুন লোগোর small icon মুছতে পারবে না (keep.xml)', () => {
    // icon-টা শুধু নাম দিয়ে খোঁজা হয় (getIdentifier), তাই keep না থাকলে
    // shrinkResources=true release build থেকে সেটা বাদ পড়ে যায়।
    const keep = read('android/app/src/main/res/raw/keep.xml');
    expect(keep).toContain('tools:keep');
    expect(keep).toContain('@drawable/notification_icon');
    expect(existsSync(join(root, 'android/app/src/main/res/drawable-xxxhdpi/notification_icon.png'))).toBe(true);
    expect(poll).toContain('getIdentifier("notification_icon"');
    // ছেঁটে ফেলা 1x1 placeholder এলে খালি icon-এর বদলে দেখা-যায় এমন icon
    expect(poll).toContain('intrinsicWidth > 2');
  });

  test('app.json-এ notification icon/color ঘোষণা আছে (prebuild-এ হারাবে না)', () => {
    const app = JSON.parse(read('app.json'));
    expect(app.expo.notification.icon).toBe('./assets/notification-icon.png');
    expect(app.expo.notification.color).toBe('#0E7C5B');
    expect(existsSync(join(root, 'assets/notification-icon.png'))).toBe(true);
  });

  test('নতুন channel ID (v3) আর পুরনো channel মুছে ফেলা হয়', () => {
    // একবার তৈরি channel-এর importance/সেটিংস ফোনে আটকে থাকে; পুরনো ID
    // আবার ব্যবহার করলে নতুন design দেখা যায় না।
    expect(poll).toContain('CH_SERVICE = "va_service_v3"');
    expect(poll).toContain('CH_NORMAL = "va_normal_v3"');
    expect(poll).toContain('CH_URGENT = "va_urgent_v3"');
    expect(poll).toContain('CH_PROBLEM = "va_problem_v2"');
    expect(poll).toContain('deleteNotificationChannel');
    for (const old of ['"va_service"', '"va_normal_v2"', '"va_urgent_v2"', '"va_problem_v1"']) {
      expect(poll).toContain(old); // OLD_CHANNELS তালিকায় আছে বলেই মুছবে
    }
  });

  test('“সহকারী চলছে” note MIN নয় — নীরব স্তূপে লুকিয়ে থাকবে না', () => {
    expect(poll).toContain('CH_SERVICE, "সহকারী চলছে", NotificationManager.IMPORTANCE_LOW');
    expect(poll).not.toContain('IMPORTANCE_MIN');
    // শুরুতেই designed note-টাই foreground note (আলাদা plain boot note নয়)
    expect(poll).toContain('val bootNote = serviceNote(this)');
  });

  test('group summary আসল design ঢেকে রাখে না', () => {
    // summary থাকলে shade-এ শুধু plain summary দেখায়, MessagingStyle/
    // রং/reply-box ভেতরে লুকিয়ে থাকে।
    expect(poll).not.toContain('setGroupSummary');
    expect(poll).not.toContain('postSummary');
  });

  test('WhatsApp-ধাঁচ: MessagingStyle, প্রতি-app রং, বড় ছবি, সরাসরি reply', () => {
    expect(notifUi).toContain('Notification.MessagingStyle');
    expect(notifUi).toContain('RemoteInput.Builder(KEY_REPLY)');
    expect(poll).toContain('NotifUi.messagingStyle(');
    expect(poll).toContain('NotifUi.accent(');
    expect(poll).toContain('setLargeIcon');
    expect(poll).toContain('setSmallIcon(smallIcon(ctx))');
  });

  test('reply-এর নিরাপত্তা নিয়ম অপরিবর্তিত', () => {
    // reply-box সত্যিই ফোনে থাকলেই box; সব বন্ধ থাকলে পাঠানো আটকায়।
    expect(notifUi).toContain('replyKeyFor');
    expect(notifUi).toContain('everythingOff(ctx)');
    expect(poll).toContain('if (replyKey != null || smsNumber != null)');
  });
});
