import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppButton } from '../ui/AppSurface';
import { Card, ChipGroup, ToggleRow, useKit } from '../ui/AppKit';
import { useAppFeedback } from '../ui/AppFeedback';
import { va, errTone } from './api';
import { useLoad } from './hooks';
import { InfoHint } from './InfoHint';
import { num } from './bd';

type Plat = { enabled: boolean; auto_for: 'all' | 'business' | 'known'; alerts: 'all' | 'urgent' | 'off'; hours_on: boolean; hours_from: string; hours_to: string; phone_auto: boolean };
const DEFAULT: Plat = { enabled: true, auto_for: 'all', alerts: 'all', hours_on: false, hours_from: '09:00', hours_to: '21:00', phone_auto: false };
const AUTO_FOR = ['all', 'business', 'known'] as const;
const ALERTS = ['all', 'urgent', 'off'] as const;
const FROM = ['07:00', '08:00', '09:00', '10:00'] as const;
const TO = ['18:00', '20:00', '21:00', '23:00'] as const;

/** Only these channels have a real self-send path (WhatsApp Business Coexistence, the Telegram bot, SMS).
 *  Every app read from phone notifications — Messenger, Instagram, IMO, Facebook, LinkedIn, TikTok, Viber,
 *  LINE, WeChat, Signal, personal Telegram/WhatsApp, Gmail and any app the owner added — is read-only here:
 *  no phone-auto toggle is shown for it, whatever the caller passes. The owner still gets drafts to review. */
const AUTO_CHANNELS = new Set(['whatsapp', 'telegram', 'sms']);

/**
 * This platform's own settings, the same card on every platform page: pause it, choose who may be answered by itself
 * (only where a real self-send path exists), set the hours, and choose which of its messages may alert you.
 * `readOnlyNotification` marks the phone-notification side of a channel: read and inform only, never self-send.
 */
export function PlatformSettings({ platform, canAuto, readOnlyNotification = false }: { platform: string; canAuto: boolean; readOnlyNotification?: boolean }) {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config');
  const all = (cfg.data?.config as unknown as { platforms?: Record<string, Partial<Plat>> } | undefined)?.platforms;
  const p: Plat = { ...DEFAULT, ...(all?.[platform] ?? {}) };
  const save = async (patch: Partial<Plat>) => {
    try { await va.saveAssistantConfig({ platforms: { [platform]: patch } }); await cfg.reload(); showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };
  // Defence in depth: even if a caller asks for auto settings on a read-only app, they are not shown.
  const showAuto = canAuto && AUTO_CHANNELS.has(platform);
  const readOnlyNote = !readOnlyNotification ? null
    : platform === 'whatsapp'
      ? (bn ? 'ফোনের WhatsApp নোটিফিকেশন শুধু পড়া হবে—সেখান থেকে নিজে উত্তর যাবে না, দ্বিতীয় উত্তরও নয়। WhatsApp Business-এর উত্তর Coexistence পথে যাবে; বাকি ক্ষেত্রে খসড়া দেখে আপনি পাঠাবেন।'
        : 'Phone WhatsApp notifications are read only — no self-reply and no second reply from there. WhatsApp Business replies go through Coexistence; otherwise you review a draft and send it.')
      : platform === 'telegram'
        ? (bn ? 'ব্যক্তিগত Telegram নোটিফিকেশন শুধু পড়া হবে—সেখান থেকে নিজে উত্তর যাবে না। নিজে উত্তর শুধু নিচের বট পথে; বাকি ক্ষেত্রে খসড়া দেখে আপনি পাঠাবেন।'
          : 'Personal Telegram notifications are read only. Self-replies go only through the bot below; otherwise you review a draft and send it.')
        : (bn ? 'এই অ্যাপের বার্তা শুধু পড়ে জানানো হবে—সহকারী নিজে উত্তর পাঠাবে না। দরকার হলে খসড়া তৈরি থাকবে, আপনি দেখে নিজে পাঠাবেন।'
          : 'Messages from this app are read and reported only — the assistant does not send replies itself. A draft is kept for you to review and send.');
  const autoHint = platform === 'whatsapp'
    ? (bn ? 'এটি WhatsApp Business (Coexistence) উত্তরের নিয়ম। ফোনের নোটিফিকেশন থেকে উত্তর যাবে না।' : 'This rule is for WhatsApp Business (Coexistence) replies, not phone notifications.')
    : platform === 'telegram'
      ? (bn ? 'এটি বটের উত্তরের নিয়ম। ব্যক্তিগত Telegram শুধু পড়া হবে।' : 'This rule is for bot replies. Personal Telegram is read only.')
      : platform === 'sms'
        ? (bn ? 'SMS নিজে-উত্তর আলাদা সুইচে থাকে, শুরুতে বন্ধ। অনুমতি ঠিক না হলে চালু করা যাবে না।' : 'SMS self-reply has its own switch and starts off. It cannot be turned on until permissions are in place.')
        : undefined;
  return (
    <Card icon="tune-variant" title={bn ? 'এই মাধ্যমের সেটিংস' : 'Settings for this channel'}>
      <ToggleRow icon="power" label={bn ? 'এই মাধ্যম চালু' : 'Channel on'} value={p.enabled} onChange={(v) => void save({ enabled: v })} />
      {readOnlyNote ? <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textSecondary }}>{readOnlyNote}</Text> : null}
      {readOnlyNotification && p.phone_auto ? (
        <>
          <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textSecondary }}>{bn ? 'আগের সেটিংয়ে ফোনের অ্যাপ দিয়ে নিজে উত্তর চালু করা ছিল। এখন এই পথ বন্ধ রাখা হচ্ছে—নিচের বোতামে সেই পুরোনো সেটিং বন্ধ করুন। খসড়া পথ আগের মতোই থাকবে।' : 'An older setting had self-reply through the phone app turned on. That path is now closed — use the button below to clear the old setting. Drafts stay available.'}</Text>
          <AppButton variant="secondary" icon="power" label={bn ? 'পুরোনো নিজে-উত্তর সেটিং বন্ধ করুন' : 'Turn off the old self-reply setting'} onPress={() => void save({ phone_auto: false })} />
        </>
      ) : null}
      <InfoHint text={bn ? 'বন্ধ করলে এখানকার বার্তা জমা থাকবে, কিন্তু খসড়া বা জরুরি সতর্কবার্তা আসবে না।' : 'Off: messages are kept, but no drafts and no urgent alerts.'} />
      {showAuto ? (
        <>
          <ChipGroup label={bn ? 'কাকে নিজে উত্তর দেবে' : 'Who is answered by itself'} options={AUTO_FOR} value={p.auto_for} onChange={(v) => v && void save({ auto_for: v })} hint={autoHint}
            labelOf={(k) => (k === 'all' ? (bn ? 'সবাই' : 'Everyone') : k === 'business' ? (bn ? 'শুধু ব্যবসা' : 'Business') : (bn ? 'চেনা মানুষ' : 'Known people'))} />
          <ToggleRow icon="clock-outline" label={bn ? 'শুধু নির্দিষ্ট সময়ে' : 'Only during set hours'} value={p.hours_on} onChange={(v) => void save({ hours_on: v })} />
          {p.hours_on ? (
            <View style={{ gap: 8 }}>
              <ChipGroup label={bn ? 'শুরু' : 'From'} options={FROM} value={FROM.includes(p.hours_from as never) ? (p.hours_from as (typeof FROM)[number]) : null} onChange={(v) => v && void save({ hours_from: v })} labelOf={(k) => num(k, bn)} />
              <ChipGroup label={bn ? 'শেষ' : 'Until'} options={TO} value={TO.includes(p.hours_to as never) ? (p.hours_to as (typeof TO)[number]) : null} onChange={(v) => v && void save({ hours_to: v })} labelOf={(k) => num(k, bn)} />
            </View>
          ) : null}
          <InfoHint text={bn ? 'নিজে উত্তর দেওয়া মানে সহকারী নিজেই পাঠিয়ে দেবে। ঠিক করা সময়ের বাইরে শুধু খসড়া তৈরি হবে, আপনি দেখে পাঠাবেন।' : 'Self-answering means the assistant sends it itself. Outside the set hours you only get drafts to review.'} />
        </>
      ) : null}
      <ChipGroup label={bn ? 'কোন বার্তায় সতর্কবার্তা আসবে' : 'Which messages alert you'} options={ALERTS} value={p.alerts} onChange={(v) => v && void save({ alerts: v })}
        labelOf={(k) => (k === 'all' ? (bn ? 'সব' : 'All') : k === 'urgent' ? (bn ? 'শুধু জরুরি' : 'Urgent only') : (bn ? 'কোনোটাই না' : 'None'))} hint={bn ? 'পরিবারের বার্তার সতর্কবার্তা সবসময় আসবে।' : 'Family alerts always come through.'} />
    </Card>
  );
}
