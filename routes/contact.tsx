import { useEffect, useMemo, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, Field, ToggleRow, useKit } from '../src/ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { va, type Contact, type Engine, type Message, type QuickCatalogItem, errTone } from '../src/va/api';
import { useAppActive, useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { BrandLogo, brandFor, brandName } from '../src/va/BrandLogo';
import { TagEditor } from '../src/va/TagEditor';
import { ChatTransfer } from '../src/va/ChatTransfer';
import { HistoryImport } from '../src/va/HistoryImport';
import { ContactMemory } from '../src/va/ContactMemory';
import { ChatMenuButton } from '../src/va/ChatMenu';
import { AppIcon } from '../src/ui/AppIcon';
import { CATEGORY, CATEGORY_KEYS, categoryMeta, CHANNEL, MESSAGE_STATUS, MODE, PRIORITY, displayName } from '../src/va/labels';
import {
  autoSendInApp,
  callDirect,
  hasReplyBox,
  isAccessibilityEnabled,
  onAudioState,
  openAccessibilitySettings,
  openChat,
  phoneNumberFor,
  playAudioBase64,
  sendDirectSms,
  startVoiceInput,
  stopAudio,
} from '../modules/va-bridge';

const MODES: Contact['mode'][] = ['inherit', 'auto', 'telegram', 'draft', 'notify'];
// Phase 5 (2026-12-08): per-contact engine — who answers this person.
const ENGINES: Engine[] = ['combined', 'ai', 'rules', 'brain', 'telegram'];
const ENGINE_LABEL: Record<Engine, { bn: string; en: string }> = {
  combined: { bn: '🔀 মিলিয়ে', en: '🔀 Combined' },
  ai: { bn: '🤖 শুধু AI', en: '🤖 AI only' },
  rules: { bn: '📏 শুধু নিয়ম', en: '📏 Rules only' },
  brain: { bn: '🧠 শুধু ব্রেন', en: '🧠 Brain only' },
  telegram: { bn: '✈️ টেলিগ্রাম বট', en: '✈️ Telegram bot' },
};
type DraftTone = 'auto' | 'short' | 'warm' | 'formal';
type FallbackMethod = 'app' | 'sms' | 'auto';
type ToolTab = 'tpl' | 'ai' | 'pro';

const FALLBACK_OPTIONS: { key: FallbackMethod; bn: string; en: string }[] = [
  { key: 'app', bn: 'অ্যাপে খুলে পাঠান', en: 'Open in app' },
  { key: 'sms', bn: 'SMS বিকল্প', en: 'SMS fallback' },
  { key: 'auto', bn: 'অটো-Send (অ্যাক্সেসিবিলিটি)', en: 'Auto-Send (Accessibility)' },
];

const DRAFT_TONES: { key: DraftTone; bn: string; en: string }[] = [
  { key: 'auto', bn: 'স্বাভাবিক', en: 'Natural' },
  { key: 'short', bn: 'ছোট', en: 'Short' },
  { key: 'warm', bn: 'আন্তরিক', en: 'Warm' },
  { key: 'formal', bn: 'ভদ্র', en: 'Formal' },
];

const QUICK_AI_PROMPTS: { label: string; hint: string }[] = [
  { label: 'দাম ও বিস্তারিত', hint: 'ভদ্রভাবে পণ্যের/সেবার দাম ও বিস্তারিত জানিয়ে উত্তর দিন' },
  { label: 'সময় চেয়ে নিন', hint: 'এখন ব্যস্ত আছি, একটু পরে দেখে জানাবো বলে ভদ্রভাবে সময় চেয়ে নিন' },
  { label: 'কাজের আপডেট', hint: 'কাজের বর্তমান অবস্থা জানিয়ে আশ্বস্ত করুন' },
  { label: 'ভদ্রভাবে না বলুন', hint: 'এটি সম্ভব নয় তা অত্যন্ত ভদ্রভাবে বুঝিয়ে বলুন' },
];

const BUSINESS_TEMPLATES: { label: string; text: string }[] = [
  { label: '📍 ঠিকানা ও সময়', text: 'আমাদের ঠিকানা: ABO Enterprise, বিয়ানীবাজার, সিলেট। প্রতিদিন সকাল ৯টা থেকে রাত ৯টা পর্যন্ত খোলা থাকে। আসার আগে মেসেজ বা কল করে নিলে ভালো হয়।' },
  { label: '💳 পেমেন্ট নিয়ম', text: 'আপনি ক্যাশ অন ডেলিভারি, বিকাশ, রকেট অথবা ব্যাংক কার্ডে পেমেন্ট করতে পারবেন। পেমেন্টের পর অনুগ্রহ করে স্ক্রিনশট বা ট্রানজেকশন নম্বরটি এখানে পাঠিয়ে দিন।' },
  { label: '✅ কাজ রেডি', text: 'আসসালামু আলাইকুম, আপনার কাজটি সম্পন্ন হয়েছে। আপনি সুবিধামতো সময়ে সংগ্রহ করতে পারেন অথবা ডেলিভারির ঠিকানা জানালে পাঠিয়ে দেব, ইনশাআল্লাহ।' },
  { label: '📞 একটু পর কল', text: 'আসসালামু আলাইকুম, বিষয়টি নোট করে রেখেছি। একটু ফ্রি হয়েই আপনাকে ফিরতি কল বা মেসেজ দিচ্ছি, ইনশাআল্লাহ।' },
];

const PERSONAL_TEMPLATES: { label: string; text: string }[] = [
  { label: '📞 একটু পর কল দিচ্ছি', text: 'আসসালামু আলাইকুম, এখন একটু ব্যস্ত আছি। ফ্রি হয়েই একটু পর কল দিচ্ছি, ইনশাআল্লাহ।' },
  { label: '🏠 বাসায় এসে কথা বলব', text: 'ঠিক আছে, বাসায় এসে সরাসরি কথা বলব ইনশাআল্লাহ।' },
  { label: '💰 টাকার বিষয়টা দেখছি', text: 'টাকার বিষয়টা মনে আছে, একটু সময় দাও — দেখছি এবং দ্রুত জানাচ্ছি।' },
  { label: '🤲 দোয়া করবেন', text: 'আলহামদুলিল্লাহ ভালো আছি, দোয়া করবেন। ফ্রি হয়েই কথা বলব।' },
];

const REACTION_EMOJIS = ['👍', '❤️', '✅', '🤲'] as const;
const URL_REGEX = /((?:https?:\/\/|www\.)[^\s<>"{}|\\^`[\]]+)/gi;

function extractUrls(text: string): string[] {
  if (!text) return [];
  const matches = text.match(URL_REGEX) ?? [];
  const unique: string[] = [];
  for (const raw of matches) {
    const clean = raw.replace(/[),.!?;:]+$/, '');
    const normalized = clean.startsWith('http') ? clean : `https://${clean}`;
    if (!unique.includes(normalized)) unique.push(normalized);
  }
  return unique.slice(0, 3);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.slice(0, 32);
  }
}

function bnDateBadge(iso: string | null, bn: boolean): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return bn ? 'আজ' : 'Today';
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (sameDay(d, yest)) return bn ? 'গতকাল' : 'Yesterday';
  try {
    return d.toLocaleDateString(bn ? 'bn-BD' : 'en-GB', {
      day: 'numeric',
      month: 'long',
      year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    });
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function pkgForContact(c: Contact): string {
  if (c.phone.startsWith('notif:')) return c.phone.split(':')[1] ?? '';
  if (c.channel === 'whatsapp') return 'com.whatsapp';
  if (c.channel === 'telegram') return 'org.telegram.messenger';
  return '';
}

function targetNameFor(c: Contact): string {
  if (c.name?.trim()) return c.name.trim();
  const tail = c.phone.split(':').slice(-1)[0] ?? '';
  return tail.trim();
}

/** WhatsApp-style ticks: clock = queued, ✓ = sent, ✓✓ = delivered, blue ✓✓ = read, ! = failed. */
function Ticks({ m }: { m: Message }) {
  const { colors } = useKit();
  if (m.status === 'failed') return <AppIcon name="alert-circle-outline" size={15} color={colors.danger} />;
  if (m.status === 'queued' || m.status === 'sending') return <AppIcon name="clock-outline" size={14} color={colors.textMuted} />;
  if (m.delivery === 'read') return <AppIcon name="check-all" size={16} color="#34B7F1" />;
  if (m.delivery === 'delivered') return <AppIcon name="check-all" size={16} color={colors.textMuted} />;
  if (m.status === 'sent') return <AppIcon name="check" size={16} color={colors.textMuted} />;
  return null;
}

type LoadedMedia = { mime: string; data_b64: string; size: number };

function Bubble({
  m,
  isWhatsApp,
  media,
  loadingMedia,
  playingAudio,
  onLoadMedia,
  onToggleAudio,
  onReact,
  onTeachSylheti,
  onRetryApp,
  onRetrySms,
  onRetryAuto,
}: {
  m: Message;
  isWhatsApp: boolean;
  media?: LoadedMedia;
  loadingMedia?: boolean;
  playingAudio?: boolean;
  onLoadMedia?: (mediaId: string) => void;
  onToggleAudio?: (msgId: string, mediaId: string) => void;
  onReact?: (waId: string, emoji: string) => void;
  onTeachSylheti?: (term: string, meaning: string) => Promise<void>;
  onRetryApp?: (msgText: string) => void;
  onRetrySms?: (msgText: string) => void;
  onRetryAuto?: (msgText: string) => void;
}) {
  const { colors, bn, language } = useKit();
  const dark = colors.background.toLowerCase().startsWith('#0') || colors.background.toLowerCase().startsWith('#1');
  const [showReact, setShowReact] = useState(false);
  const [teachOpen, setTeachOpen] = useState(false);
  const [teachTerm, setTeachTerm] = useState('');
  const [teachMeaning, setTeachMeaning] = useState('');
  const [savingTeach, setSavingTeach] = useState(false);

  const mine = m.direction === 'out';
  const isDraft = mine && m.status === 'draft';
  const st = MESSAGE_STATUS[m.status] ?? { bn: String(m.status ?? ''), en: String(m.status ?? '') };
  const mainBody = m.kind === 'audio'
    ? (m.transcript || m.body || (m.media_id ? (bn ? 'ভয়েস মেসেজ — নিচে শুনুন' : 'Voice note — tap to play') : (bn ? 'ভয়েস মেসেজ (মূল অডিও ফোনের WhatsApp-এ)' : 'Voice note')))
    : (m.body || m.transcript || (bn ? '(লেখা নেই)' : '(no text)'));
  const urls = useMemo(() => extractUrls(`${m.body ?? ''} ${m.transcript ?? ''}`), [m.body, m.transcript]);
  const showRetry = mine && m.status === 'failed' && Boolean(m.body?.trim()) && (onRetryApp || onRetrySms || onRetryAuto);

  const isCallOutOrTalked = m.kind === 'call' && (mine || (m.body ?? '').includes('কথা হয়েছে') || (m.body ?? '').includes('কল'));
  const inTag = m.body === '[মিসড কল]' || (m.kind === 'call' && !isCallOutOrTalked)
    ? (bn ? '📞 মিসড কল' : '📞 Missed call')
    : m.kind === 'call'
      ? (bn ? '📞 WhatsApp কল' : '📞 WhatsApp call')
      : m.kind === 'audio'
        ? (bn ? '🎤 ভয়েস নোট' : '🎤 Voice note')
        : m.kind === 'image'
          ? (bn ? '📷 ছবি' : '📷 Photo')
          : m.kind === 'video'
            ? (bn ? '🎥 ভিডিও' : '🎥 Video')
            : m.kind === 'doc'
              ? (bn ? '📄 ডকুমেন্ট' : '📄 Document')
              : (bn ? '💬 বার্তা' : '💬 Message');

  const bubbleBg = isDraft
    ? (dark ? '#3B2F12' : '#FFFBEB')
    : mine
      ? (dark ? '#144D37' : '#D9FDD3')
      : colors.surface;
  const bubbleBorder = isDraft
    ? '#B7821D'
    : mine
      ? (dark ? '#1E6F4F' : '#B7E8B0')
      : colors.border;

  const openUrl = (u: string) => {
    void Linking.openURL(u).catch(() => {});
  };

  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '88%', gap: 4 }}>
      <View
        style={{
          paddingHorizontal: 13,
          paddingVertical: 10,
          borderRadius: 18,
          borderBottomRightRadius: mine ? 4 : 18,
          borderBottomLeftRadius: mine ? 18 : 4,
          borderWidth: isDraft ? 1.5 : 1,
          borderStyle: isDraft ? 'dashed' : 'solid',
          borderColor: bubbleBorder,
          backgroundColor: bubbleBg,
          gap: 6,
        }}
      >
        {!mine ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ fontSize: 10.5, fontWeight: '800', color: m.kind === 'call' && !isCallOutOrTalked ? colors.danger : colors.primary }}>{inTag}</Text>
            <Text style={{ fontSize: 10.5, color: colors.textMuted }}>
              {m.created_at ? formatBangladeshDateTime(m.created_at, language) : ''}
            </Text>
          </View>
        ) : null}

        {/* Inline WhatsApp Image Preview */}
        {m.kind === 'image' && m.media_id ? (
          media && media.mime.startsWith('image/') ? (
            <Image
              source={{ uri: `data:${media.mime};base64,${media.data_b64}` }}
              style={{ width: 220, height: 180, borderRadius: 12, backgroundColor: colors.surfaceMuted }}
              resizeMode="cover"
            />
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={loadingMedia}
              onPress={() => onLoadMedia?.(m.media_id!)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.primary + '55',
                backgroundColor: colors.primaryTint,
              }}
            >
              <AppIcon name="image-outline" size={18} color={colors.primary} />
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.primary }}>
                {loadingMedia ? (bn ? 'ছবি লোড হচ্ছে…' : 'Loading photo…') : (bn ? '📷 আসল ছবি দেখুন' : '📷 View photo')}
              </Text>
            </Pressable>
          )
        ) : null}

        {/* Inline WhatsApp Voice Note Player */}
        {m.kind === 'audio' && m.media_id ? (
          <Pressable
            accessibilityRole="button"
            disabled={loadingMedia}
            onPress={() => onToggleAudio?.(m.id, m.media_id!)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingHorizontal: 12,
              paddingVertical: 9,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: playingAudio ? colors.primary : colors.border,
              backgroundColor: playingAudio ? colors.primaryTint : colors.surfaceMuted,
            }}
          >
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: colors.primary,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AppIcon name={playingAudio ? 'stop' : 'play'} size={18} color={colors.onPrimary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textPrimary }}>
                {loadingMedia
                  ? (bn ? 'ভয়েস আনা হচ্ছে…' : 'Loading voice…')
                  : playingAudio
                    ? (bn ? 'ভয়েস চলছে — থামাতে চাপুন' : 'Playing — tap to stop')
                    : (bn ? '▶ ভয়েস নোট শুনুন' : '▶ Play voice note')}
              </Text>
              <Text style={{ fontSize: 10.5, color: colors.textMuted }}>
                {bn ? 'WhatsApp Coexistence অডিও' : 'WhatsApp Coexistence audio'}
              </Text>
            </View>
          </Pressable>
        ) : null}

        <Text style={{ color: colors.textPrimary, fontSize: 14, lineHeight: 22 }}>{mainBody}</Text>

        {/* AI Analysis Box for Image / Video / Doc */}
        {(m.kind === 'image' || m.kind === 'video' || m.kind === 'doc') && m.transcript ? (
          <View style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: colors.primaryTint, borderWidth: 1, borderColor: colors.primary + '33' }}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.textPrimary }}>
              ✨ {bn ? `সহকারী ${m.kind === 'video' ? 'ভিডিও' : m.kind === 'doc' ? 'ডকুমেন্ট' : 'ছবি'} বিশ্লেষণ করেছে: ` : 'AI analysis: '}{m.transcript}
            </Text>
          </View>
        ) : null}

        {/* Clickable Link Preview Chips */}
        {urls.length > 0 ? (
          <View style={{ gap: 5 }}>
            {urls.map((u) => (
              <Pressable
                key={u}
                accessibilityRole="link"
                onPress={() => openUrl(u)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.primary + '55',
                  backgroundColor: colors.surface,
                }}
              >
                <AppIcon name="link-variant" size={16} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }} numberOfLines={1}>{hostOf(u)}</Text>
                  <Text style={{ fontSize: 10.5, color: colors.textMuted }} numberOfLines={1}>{u}</Text>
                </View>
                <AppIcon name="open-in-new" size={14} color={colors.primary} />
              </Pressable>
            ))}
          </View>
        ) : null}

        {/* Reaction badge + 1-tap actions for inbound messages */}
        {!mine && (isWhatsApp || onTeachSylheti) ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            {m.reaction ? (
              <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, backgroundColor: colors.surfaceMuted, borderWidth: 1, borderColor: colors.border }}>
                <Text style={{ fontSize: 13 }}>{m.reaction}</Text>
              </View>
            ) : null}
            {isWhatsApp && m.wa_id && onReact ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowReact((v) => !v)}
                style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surfaceMuted }}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }}>
                  {showReact ? '✕' : (bn ? '😊 রিঅ্যাকশন' : '😊 React')}
                </Text>
              </Pressable>
            ) : null}
            {onTeachSylheti && (mainBody.trim().length > 1) ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setTeachOpen((v) => {
                    const next = !v;
                    if (next && !teachTerm) setTeachTerm((m.transcript || m.body || '').slice(0, 40));
                    return next;
                  });
                }}
                style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surfaceMuted }}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                  🎓 {teachOpen ? (bn ? 'বন্ধ' : 'Close') : (bn ? 'ভুল অর্থ শেখান' : 'Teach meaning')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {showReact && isWhatsApp && m.wa_id && onReact ? (
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 2 }}>
            {REACTION_EMOJIS.map((em) => (
              <Pressable
                key={em}
                accessibilityRole="button"
                onPress={() => {
                  setShowReact(false);
                  onReact(m.wa_id!, em);
                }}
                style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14, backgroundColor: colors.surfaceMuted, borderWidth: 1, borderColor: colors.border }}
              >
                <Text style={{ fontSize: 16 }}>{em}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {teachOpen && onTeachSylheti ? (
          <View style={{ marginTop: 4, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.primary + '44', backgroundColor: colors.surfaceMuted, gap: 6 }}>
            <Field label="" value={teachTerm} onChangeText={setTeachTerm} placeholder={bn ? 'সিলেটি বা ভুল শব্দ (যেমন: ইগুণ)…' : 'Term…'} />
            <Field label="" value={teachMeaning} onChangeText={setTeachMeaning} placeholder={bn ? 'আসল বাংলা অর্থ (যেমন: এগুলো)…' : 'Meaning…'} />
            <AppButton
              label={bn ? 'শেখান' : 'Save'}
              loading={savingTeach}
              disabled={!teachTerm.trim() || !teachMeaning.trim()}
              onPress={() => {
                setSavingTeach(true);
                void onTeachSylheti(teachTerm.trim(), teachMeaning.trim())
                  .then(() => { setTeachOpen(false); setTeachTerm(''); setTeachMeaning(''); })
                  .finally(() => setSavingTeach(false));
              }}
            />
          </View>
        ) : null}

        {mine ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 }}>
            <Text style={{ color: m.status === 'failed' ? colors.danger : colors.textMuted, fontSize: 10.5 }}>
              {m.created_at ? formatBangladeshDateTime(m.created_at, language) : ''}
              {` · ${bn ? (m.delivery === 'read' ? 'সিন' : m.delivery === 'delivered' ? 'আনসিন' : st.bn) : (m.delivery === 'read' ? 'Read' : m.delivery === 'delivered' ? 'Delivered' : st.en)}`}
              {m.tag ? ` · ${m.tag}` : ''}
            </Text>
            <Ticks m={m} />
          </View>
        ) : null}

        {mine && m.status === 'failed' ? (
          <View style={{ marginTop: 4, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, backgroundColor: colors.danger + '18', borderWidth: 1, borderColor: colors.danger + '55' }}>
            <Text style={{ color: colors.danger, fontSize: 11.5, fontWeight: '600', lineHeight: 17 }}>
              {bn
                ? `⚠ কারণ: ${m.error?.trim() || 'নোটিফিকেশন উত্তর-বক্স পাওয়া যায়নি বা নেটওয়ার্ক বিচ্ছিন্ন ছিল'}`
                : `⚠ Reason: ${m.error?.trim() || 'Reply box unavailable or network error'}`}
            </Text>
          </View>
        ) : null}
      </View>

      {showRetry ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end', marginTop: 2 }}>
          {onRetryApp ? (
            <Pressable accessibilityRole="button" onPress={() => onRetryApp(m.body!)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface }}>
              <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '700' }}>{bn ? 'অ্যাপে খুলে পাঠান' : 'Open in app'}</Text>
            </Pressable>
          ) : null}
          {onRetrySms ? (
            <Pressable accessibilityRole="button" onPress={() => onRetrySms(m.body!)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
              <Text style={{ fontSize: 12, color: colors.textPrimary, fontWeight: '700' }}>{bn ? 'SMS পাঠান' : 'Send SMS'}</Text>
            </Pressable>
          ) : null}
          {onRetryAuto ? (
            <Pressable accessibilityRole="button" onPress={() => onRetryAuto(m.body!)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
              <Text style={{ fontSize: 12, color: colors.textPrimary, fontWeight: '700' }}>{bn ? 'অটো-Send' : 'Auto-Send'}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export default function ContactScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { bn, colors } = useKit();
  const dark = colors.background.toLowerCase().startsWith('#0') || colors.background.toLowerCase().startsWith('#1');
  const { showSnackbar } = useAppFeedback();
  const appActive = useAppActive();
  const cid = typeof id === 'string' && id.trim() ? id.trim() : '';
  const detail = useLoad(() => (cid ? va.contact(cid) : Promise.reject(new Error(bn ? 'সঠিক কন্ট্যাক্ট পাওয়া যায়নি' : 'Missing contact id'))), `contact:${cid}`, 10000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);

  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [aliasText, setAliasText] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [more, setMore] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolTab, setToolTab] = useState<ToolTab>('tpl');
  const [editingDraft, setEditingDraft] = useState<{ id: string; text: string } | null>(null);
  const [draftMeta, setDraftMeta] = useState<{ pattern: string; source: 'ai' | 'rules'; tone: DraftTone; note?: string; warning?: string } | null>(null);
  const [draftAvoid, setDraftAvoid] = useState<string[]>([]);
  const [draftVariant, setDraftVariant] = useState(0);
  const [draftHint, setDraftHint] = useState('');
  const [discardId, setDiscardId] = useState<string | null>(null);
  const [catalogQ, setCatalogQ] = useState('');
  const [catalogItems, setCatalogItems] = useState<QuickCatalogItem[]>([]);
  const [fallbacks, setFallbacks] = useState<FallbackMethod[]>(['app']);
  const [mediaMap, setMediaMap] = useState<Record<string, LoadedMedia>>({});
  const [loadingMediaId, setLoadingMediaId] = useState<string | null>(null);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const a11yOn = useMemo(() => (appActive ? isAccessibilityEnabled() : isAccessibilityEnabled()), [appActive]);
  const aliases = useLoad(() => (cid ? va.aliases(cid) : Promise.resolve({ contact_id: '', aliases: [] })), `aliases:${cid}`, 60000);

  useEffect(() => {
    const off = onAudioState((playing) => {
      if (!playing) setPlayingMsgId(null);
    });
    return () => {
      off();
      stopAudio();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void db.getFirstAsync<{ value: string }>('SELECT value FROM app_preferences WHERE key = ?', [`reply_via:${String(id)}`]).then((row) => {
      if (!alive || !row?.value) return;
      try {
        const arr = JSON.parse(row.value) as unknown;
        if (Array.isArray(arr)) {
          const clean = arr.filter((x): x is FallbackMethod => x === 'app' || x === 'sms' || x === 'auto');
          setFallbacks(clean);
        }
      } catch { /* ignore */ }
    }).catch(() => { });
    return () => { alive = false; };
  }, [db, id]);

  const toggleFallback = (m: FallbackMethod) => {
    setFallbacks((prev) => {
      const next = prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m];
      void db.runAsync('INSERT OR REPLACE INTO app_preferences (key, value) VALUES (?, ?)', [`reply_via:${String(id)}`, JSON.stringify(next)]).catch(() => { });
      return next;
    });
  };

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); await detail.reload(); if (ok) showSnackbar(ok, 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  const c = detail.data?.contact;
  const ac = cfg.data?.config;
  // The family_ai switch (Rules screen) is the root switch for family: when it
  // is on, family chats follow the same auto/draft rules as everyone else.
  // The master switch (ac.enabled) still stops everything.
  const familyAi = !!ac?.ai?.family_ai;
  const isWhatsApp = c?.channel === 'whatsapp';
  const isPrivateChat = Boolean(c?.is_family || c?.category === 'personal');
  const drafts = (detail.data?.messages ?? []).filter((m) => m.status === 'draft');
  const pr = c ? (PRIORITY[c.priority] ?? PRIORITY[5]!) : null;
  const chatPkg = c ? pkgForContact(c) : '';
  const chatName = c ? targetNameFor(c) : '';
  const cPhone = c?.phone ?? '';
  const smsNumber = useMemo(
    () => (cPhone ? (phoneNumberFor(chatName) || phoneNumberFor(cPhone.split(':').slice(-1)[0] ?? '')) : ''),
    [cPhone, chatName],
  );

  const filteredMessages = useMemo(() => {
    const list = detail.data?.messages ?? [];
    const q = chatSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.toLowerCase().includes(q));
  }, [detail.data?.messages, chatSearch]);

  const clearComposer = () => { setText(''); setDraftMeta(null); setDraftAvoid([]); setDraftVariant(0); setDraftHint(''); };

  const writeDraft = (opts?: { tone?: DraftTone; another?: boolean; customHint?: string }) => {
    if (!c || busy) return;
    const isRetry = Boolean(opts?.another || opts?.tone);
    const tone: DraftTone = opts?.tone ?? draftMeta?.tone ?? 'auto';
    const nextAvoid = isRetry ? [...draftAvoid, text.trim()].filter(Boolean).slice(-3) : [];
    const nextVariant = opts?.another ? draftVariant + 1 : opts?.tone ? draftVariant : 0;
    const instruction = opts?.customHint ?? (isRetry ? draftHint : text.trim());
    if (!isRetry) setDraftHint(instruction);
    void act(async () => {
      const r = await va.suggest(c.id, { instruction, tone, avoid: nextAvoid, variant: nextVariant });
      const draft = (r.text ?? r.reply ?? '').trim();
      if (draft) {
        setText(draft);
        setDraftAvoid(nextAvoid);
        setDraftVariant(nextVariant);
        setDraftMeta({ pattern: r.pattern ?? '', source: r.source ?? 'ai', tone: r.tone ?? tone, note: r.note, warning: r.warning });
        setToolsOpen(false);
      }
      if (r.warning) showSnackbar(r.warning, 'info');
      else if (draft) showSnackbar(bn ? '✓ খসড়া লেখা হয়েছে — পছন্দ না হলে “আরেকটি লিখুন” চাপুন' : '✓ Draft ready', 'success');
    });
  };

  const loadCatalog = async (q: string) => {
    setCatalogQ(q);
    try { setCatalogItems(await va.catalogQuick(q.trim(), 10)); }
    catch { /* ignore */ }
  };

  const loadMedia = async (mediaId: string): Promise<LoadedMedia | null> => {
    if (mediaMap[mediaId]) return mediaMap[mediaId];
    setLoadingMediaId(mediaId);
    try {
      const r = await va.coexMedia(mediaId);
      const entry: LoadedMedia = { mime: r.mime, data_b64: r.data_b64, size: r.size };
      setMediaMap((prev) => ({ ...prev, [mediaId]: entry }));
      return entry;
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'মিডিয়া আনা যায়নি' : 'Failed to load media'), errTone(e));
      return null;
    } finally {
      setLoadingMediaId(null);
    }
  };

  const toggleAudio = async (msgId: string, mediaId: string) => {
    if (playingMsgId === msgId) {
      stopAudio();
      setPlayingMsgId(null);
      return;
    }
    const entry = await loadMedia(mediaId);
    if (!entry) return;
    const res = await playAudioBase64(entry.data_b64, entry.mime);
    if (!res.ok) {
      showSnackbar(res.error || (bn ? 'ভয়েস চালানো যায়নি' : 'Could not play voice'), 'danger');
      return;
    }
    setPlayingMsgId(msgId);
  };

  const handleVoiceDictate = async () => {
    if (listening) return;
    setListening(true);
    try {
      const r = await startVoiceInput('bn-BD');
      if (r.ok && r.text) {
        setText((prev) => (prev.trim() ? `${prev.trim()} ${r.text}` : r.text!));
      } else if (r.error) {
        showSnackbar(r.error, 'info');
      }
    } finally {
      setListening(false);
    }
  };

  const sendVoiceNote = () => {
    if (!c || !isWhatsApp || !text.trim() || busy) return;
    const spoken = text.trim();
    const gender = ac?.voice?.gender === 'female' ? 'female' : 'male';
    void act(async () => {
      await va.coexSendVoice(c.id, spoken, gender);
      clearComposer();
    }, bn ? '✓ বাংলা ভয়েস নোট WhatsApp-এ পাঠানো হয়েছে' : '✓ Bangla voice note sent');
  };

  const sendReaction = (waId: string, emoji: string) => {
    if (!c || !isWhatsApp || busy) return;
    void act(() => va.coexReact(c.id, waId, emoji), bn ? `রিঅ্যাকশন পাঠানো হয়েছে ${emoji}` : `Reacted ${emoji}`);
  };

  const sendViaOpenApp = (msgText: string, clearAfter = false) => {
    if (!c || !chatPkg || !msgText.trim() || busy) return;
    const res = openChat(chatPkg, chatName, msgText.trim());
    if (res.how === 'none') {
      showSnackbar(bn ? 'এই চ্যাট-অ্যাপটি খোলা যায়নি' : 'Could not open this chat app', 'danger');
      return;
    }
    if (clearAfter) clearComposer();
    void va.sentByHand(c.id, msgText.trim()).then(() => detail.reload()).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'চ্যাটে লেখা সেভ হয়নি' : 'Failed to record reply'), errTone(e)));
    showSnackbar(
      res.how === 'chat'
        ? (bn ? 'সরাসরি চ্যাট খুলে উত্তর বসানো হয়েছে — শুধু Send চাপুন' : 'Chat opened with your reply — tap Send')
        : (bn ? 'উত্তর কপি করে অ্যাপ খোলা হয়েছে — মানুষটি বেছে Paste/Send করুন' : 'Reply copied & app opened'),
      'info'
    );
  };

  const sendViaSms = (msgText: string, clearAfter = false) => {
    if (!c || !msgText.trim() || busy) return;
    const target = smsNumber || chatName;
    const res = sendDirectSms(target, msgText.trim());
    if (!res.ok) {
      showSnackbar(res.error || (bn ? 'SMS পাঠানো যায়নি' : 'Could not send SMS'), 'danger');
      return;
    }
    if (clearAfter) clearComposer();
    void act(() => va.sentByHand(c.id, `[SMS] ${msgText.trim()}`), bn ? `✓ SMS পাঠানো হয়েছে (${res.number ?? target})` : `✓ SMS sent`);
  };

  const sendViaAutoClick = (msgText: string, clearAfter = false) => {
    if (!c || !chatPkg || !msgText.trim() || busy) return;
    if (!isAccessibilityEnabled()) {
      showSnackbar(bn ? 'অটো-Send চালাতে আগে Android Accessibility চালু করুন' : 'Enable Android Accessibility first', 'info');
      openAccessibilitySettings();
      return;
    }
    const res = autoSendInApp(chatPkg, chatName, msgText.trim());
    if (res.armed) {
      if (clearAfter) clearComposer();
      void va.sentByHand(c.id, msgText.trim()).then(() => detail.reload()).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'চ্যাটে লেখা সেভ হয়নি' : 'Failed to record reply'), errTone(e)));
      showSnackbar(bn ? '✓ চ্যাট খুলে অটো-Send চালু করা হয়েছে' : '✓ Chat opened with Auto-Send armed', 'success');
    } else if (res.how !== 'none') {
      if (clearAfter) clearComposer();
      showSnackbar(bn ? 'নম্বর না থাকায় সরাসরি চ্যাট মেলেনি — নিরাপত্তার জন্য নিজে মানুষটি বেছে Send চাপুন' : 'Number not found — pick contact and send', 'info');
    } else {
      showSnackbar(bn ? 'অটো-Send চালু করা যায়নি' : 'Could not start Auto-Send', 'danger');
    }
  };

  const sendSmart = () => {
    if (!c || !text.trim() || busy) return;
    const msg = text.trim();
    if (c.channel === 'notif' && !hasReplyBox(c.phone)) {
      if (fallbacks.includes('auto') && chatPkg && isAccessibilityEnabled()) { sendViaAutoClick(msg, true); return; }
      if (fallbacks.includes('app') && chatPkg) { sendViaOpenApp(msg, true); return; }
      if (fallbacks.includes('sms') && smsNumber) { sendViaSms(msg, true); return; }
    }
    void act(async () => { await va.reply(c.id, msg); clearComposer(); }, bn ? 'পাঠানোর জন্য দেওয়া হয়েছে' : 'Handed over for sending');
  };

  const replyExplain = !c ? '' : !ac ? ''
    : !ac.enabled ? (bn ? 'মূল সহকারী বন্ধ থাকায় এখন অটো উত্তর বা খসড়া কিছুই তৈরি হবে না।' : 'Main assistant is off — no auto-replies or drafts will be made.')
      : c.is_blocked ? (bn ? 'ব্লক করা: এই মানুষের কোনো উত্তর বা খসড়া তৈরি হবে না।' : 'Blocked: no replies or drafts will be made.')
        : (c.is_family || c.category === 'personal') && !familyAi ? (bn ? 'পরিবার ও ব্যক্তিগত চ্যাটে নিরাপত্তার কারণে অটো উত্তর বন্ধ থাকে; শুধু আপনাকে জানাবে। (নিয়ম পাতায় “পরিবারের চ্যাটেও AI” চালু করলে এখানেও অটো উত্তর যাবে।)' : 'Auto-reply stays off for family and personal chats; you are notified only. (Switch on “AI in family chats too” in Rules to allow auto-reply here.)')
          : c.category === 'spam' ? (bn ? 'স্প্যাম: এখানে কোনো অটো উত্তর বা অ্যালার্ট যাবে না।' : 'Spam: no auto-replies or alerts.')
            : c.mode === 'auto' ? (bn ? `✓ অটো উত্তর চালু${ac.ai.enabled ? ' (AI বুঝে উত্তর দেবে)' : ' (শুধু আপনার নিয়মে উত্তর দেবে)'}` : `✓ Auto-reply on${ac.ai.enabled ? ' (AI enabled)' : ' (rules only)'}`)
              : c.mode === 'telegram' ? (bn ? 'Telegram বট মোড: খসড়া আপনার বটে যাবে, আপনি “পাঠান” চাপলে তবেই যাবে।' : 'Telegram bot mode: drafts go to your bot for approval.')
                : c.mode === 'draft' ? (bn ? 'ম্যানুয়াল মোড: সহকারী খসড়া লিখে রাখবে, আপনি দেখে পাঠালে তবেই যাবে।' : 'Manual mode: assistant prepares drafts for you to send.')
                  : c.mode === 'notify' ? (bn ? 'শুধু জানাবে: কোনো অটো উত্তর বা খসড়া তৈরি হবে না।' : 'Notify only: no auto-replies or drafts.')
                    : (bn ? `অ্যাপের সাধারণ নিয়মে চলবে (${ac.mode === 'auto' ? 'অটো চালু' : 'শুধু খসড়া'}${ac.ai.enabled ? ' · AI চালু' : ' · AI বন্ধ'})।` : `Follows app default (${ac.mode === 'auto' ? 'auto' : 'drafts'}${ac.ai.enabled ? ' · AI on' : ' · AI off'}).`);

  return (
    <Page
      title={c ? displayName(c) : '…'}
      subtitle={c ? [c.source_label || (bn ? CHANNEL[c.channel]?.bn : CHANNEL[c.channel]?.en) || c.channel, c.ago].filter(Boolean).join(' · ') : undefined}
      hideHeader
      onRefresh={detail.reload}
      refreshing={detail.loading && !!detail.data}
      footer={c ? (
        <View style={{ gap: 8 }}>
          {/* Smart Tools Strip (PWA 3-Tab Templates / AI Writer / Shop Prices) */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const next = !toolsOpen;
                setToolsOpen(next);
                if (next && toolTab === 'pro' && catalogItems.length === 0) void loadCatalog('');
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 11,
                paddingVertical: 6,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: toolsOpen ? colors.primary : colors.border,
                backgroundColor: toolsOpen ? colors.primaryTint : colors.surface,
              }}
            >
              <AppIcon name="auto-fix" size={14} color={colors.primary} />
              <Text style={{ fontSize: 12, fontWeight: '700', color: toolsOpen ? colors.primary : colors.textPrimary }}>
                {bn ? (toolsOpen ? 'দ্রুত উত্তর ও সাহায্য ▴' : 'দ্রুত উত্তর ও সাহায্য ▾') : (toolsOpen ? 'Quick tools ▴' : 'Quick tools ▾')}
              </Text>
            </Pressable>
            {isWhatsApp && text.trim() ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={sendVoiceNote}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: colors.primary,
                  backgroundColor: colors.primaryTint,
                }}
              >
                <AppIcon name="volume-high" size={14} color={colors.primary} />
                <Text style={{ fontSize: 12, fontWeight: '800', color: colors.primary }}>
                  {bn ? '🔊 ভয়েস নোট পাঠান' : '🔊 Send voice'}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {toolsOpen ? (
            <View style={{ padding: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted, gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {([
                  ['tpl', bn ? '⚡ টেমপ্লেট' : '⚡ Templates'],
                  ['ai', bn ? '✨ AI লেখক' : '✨ AI Writer'],
                  ...(!c.is_family ? [['pro', bn ? '🛍️ পণ্য ও দাম' : '🛍️ Prices']] : []),
                ] as [ToolTab, string][]).map(([k, lbl]) => {
                  const active = toolTab === k;
                  return (
                    <Pressable
                      key={k}
                      accessibilityRole="button"
                      onPress={() => {
                        setToolTab(k);
                        if (k === 'pro' && catalogItems.length === 0) void loadCatalog('');
                      }}
                      style={{
                        flex: 1,
                        paddingVertical: 7,
                        paddingHorizontal: 8,
                        borderRadius: 10,
                        alignItems: 'center',
                        backgroundColor: active ? colors.primary : colors.surface,
                        borderWidth: 1,
                        borderColor: active ? colors.primary : colors.border,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? colors.onPrimary : colors.textPrimary }} numberOfLines={1}>{lbl}</Text>
                    </Pressable>
                  );
                })}
              </View>

              {toolTab === 'tpl' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {(isPrivateChat ? PERSONAL_TEMPLATES : BUSINESS_TEMPLATES).map((qt) => (
                    <Pressable
                      key={qt.label}
                      accessibilityRole="button"
                      onPress={() => { setText(qt.text); setToolsOpen(false); }}
                      style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '600', color: colors.textPrimary }}>{qt.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {toolTab === 'ai' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {QUICK_AI_PROMPTS.map((qp) => (
                    <Pressable
                      key={qp.label}
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => writeDraft({ customHint: qp.hint })}
                      style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.primary + '55', backgroundColor: colors.primaryTint }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.primary }}>✨ {qp.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {toolTab === 'pro' && !c.is_family ? (
                <View style={{ gap: 6 }}>
                  <Field label="" value={catalogQ} onChangeText={(v) => void loadCatalog(v)} placeholder={bn ? 'পণ্যের নাম খুঁজুন (যেমন: চার্জার, ব্যানার)…' : 'Search product…'} />
                  {catalogItems.length === 0 ? (
                    <Text style={{ fontSize: 11.5, color: colors.textMuted }}>{bn ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No items found.'}</Text>
                  ) : (
                    catalogItems.slice(0, 5).map((it, idx) => (
                      <Pressable
                        key={`${it.name}-${idx}`}
                        accessibilityRole="button"
                        onPress={() => {
                          setText((prev) => (prev.trim() ? `${prev.trim()}\n${it.snippet}` : it.snippet));
                          setToolsOpen(false);
                          showSnackbar(bn ? `✓ উত্তর বাক্সে বসানো হয়েছে: ${it.name}` : `✓ Inserted: ${it.name}`, 'success');
                        }}
                        style={{ padding: 9, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
                      >
                        <Text style={{ fontWeight: '700', fontSize: 12.5 }}>{it.snippet}</Text>
                      </Pressable>
                    ))
                  )}
                </View>
              ) : null}
            </View>
          ) : null}

          {draftMeta ? (
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                {draftMeta.pattern ? <AppBadge label={bn ? `ধরন: ${draftMeta.pattern}` : draftMeta.pattern} tone="primary" /> : null}
                <AppBadge label={draftMeta.source === 'ai' ? 'AI' : (bn ? 'নিয়ম' : 'Rules')} tone="neutral" />
              </View>
              <ChipGroup<DraftTone>
                options={DRAFT_TONES.map((t) => t.key)}
                value={draftMeta.tone}
                labelOf={(k) => { const t = DRAFT_TONES.find((x) => x.key === k); return t ? (bn ? t.bn : t.en) : k; }}
                onChange={(t) => { if (t) writeDraft({ tone: t }); }}
              />
              {draftMeta.note ? <Text style={{ fontSize: 11, opacity: 0.75 }}>{draftMeta.note}</Text> : null}
            </View>
          ) : null}

          {/* WhatsApp-style Composer Row with Voice Mic */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'মুখে বলে উত্তর লিখুন' : 'Voice typing'}
              onPress={() => void handleVoiceDictate()}
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: listening ? colors.danger : colors.border,
                backgroundColor: listening ? colors.danger + '22' : colors.surface,
              }}
            >
              <AppIcon name={listening ? 'microphone-off' : 'microphone-outline'} size={21} color={listening ? colors.danger : colors.primary} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Field
                label=""
                value={text}
                onChangeText={(v) => { setText(v); if (!v.trim()) { setDraftMeta(null); setDraftAvoid([]); setDraftVariant(0); } }}
                multiline
                placeholder={bn ? 'উত্তর লিখুন বা মুখে বলুন…' : 'Write or dictate your reply…'}
              />
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <AppButton label={bn ? 'পাঠান' : 'Send'} icon="send" loading={busy} disabled={!text.trim()} onPress={sendSmart} />
            </View>
            <View style={{ flex: 1 }}>
              <AppButton
                variant="secondary"
                icon={draftMeta ? 'refresh' : 'auto-fix'}
                label={draftMeta ? (bn ? 'আরেকটি লিখুন' : 'Write another') : (bn ? 'সহকারী লিখুক' : 'Let it write')}
                loading={busy}
                onPress={() => writeDraft(draftMeta ? { another: true } : undefined)}
              />
            </View>
          </View>

          {text.trim() && fallbacks.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {fallbacks.includes('app') && chatPkg ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => sendViaOpenApp(text, true)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface, opacity: busy ? 0.5 : 1 }}>
                  <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '600' }}>{bn ? 'অ্যাপে খুলে পাঠান' : 'Open in app'}</Text>
                </Pressable>
              ) : null}
              {fallbacks.includes('sms') && smsNumber ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => sendViaSms(text, true)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: busy ? 0.5 : 1 }}>
                  <Text style={{ fontSize: 12, color: colors.textPrimary, fontWeight: '600' }}>{bn ? 'SMS পাঠান' : 'Send SMS'}</Text>
                </Pressable>
              ) : null}
              {fallbacks.includes('auto') && chatPkg ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => sendViaAutoClick(text, true)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: busy ? 0.5 : 1 }}>
                  <Text style={{ fontSize: 12, color: colors.textPrimary, fontWeight: '600' }}>{bn ? 'অটো-Send' : 'Auto-Send'}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}>
      {/* Phase 6 (2026-12-08): one WhatsApp-style top bar — back + avatar + name/phone + call + ⋮ menu.
          The Page header is hidden for this screen (hideHeader above); this bar is the only header. */}
      {c ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 2 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'ইনবক্স' : 'Inbox'}
            onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/' as never); }}
            style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="arrow-left" size={24} color={colors.primary} />
          </Pressable>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.primary }}>
              {displayName(c).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'}
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, marginLeft: 6 }}>
            <Text numberOfLines={1} style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary }}>{displayName(c)}</Text>
            <Text numberOfLines={1} style={{ fontSize: 12.5, color: colors.textMuted }}>
              {c.phone.split(':').slice(-1)[0]}{c.ago ? ` · ${c.ago}` : ''}
            </Text>
          </View>
          {(c.channel === 'whatsapp' || c.channel === 'sms' || c.channel === 'notif') ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'কল করুন' : 'Call'}
              onPress={() => {
                const num = smsNumber || c.phone.split(':').slice(-1)[0] || c.phone;
                const r = callDirect(num);
                if (!r.ok) showSnackbar(r.error ?? (bn ? 'কল করা যায়নি' : 'Could not call'), 'danger');
                else showSnackbar(bn ? `${r.number ?? num} — কল হচ্ছে` : `Calling ${r.number ?? num}`, 'success');
              }}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <AppIcon name="phone" size={24} color={colors.primary} />
            </Pressable>
          ) : null}
          <ChatMenuButton contact={c} onChanged={() => void detail.reload()} size={26} />
        </View>
      ) : null}
      <Status loading={detail.loading && !detail.data} error={detail.data ? null : detail.error} onRetry={detail.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {c && pr ? (
        <>
          {/* Phase 6: the old action row is now one compact strip under the header. "কাজ শেষ" lives in the ⋮ menu
              (ChatMenuButton already has it), so only the actions with no menu equivalent stay here. */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => { setSearchOpen((v) => !v); if (searchOpen) setChatSearch(''); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: searchOpen ? colors.primaryTint : colors.surface, borderWidth: 1, borderColor: searchOpen ? colors.primary : colors.border }}
            >
              <AppIcon name="magnify" size={14} color={searchOpen ? colors.primary : colors.textPrimary} />
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: searchOpen ? colors.primary : colors.textPrimary }}>{bn ? 'খুঁজুন' : 'Search'}</Text>
            </Pressable>
            {chatPkg ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const res = openChat(chatPkg, chatName, '');
                  if (res.how === 'none') showSnackbar(bn ? 'এই অ্যাপটি ফোনে খোলা যায়নি' : 'Could not open this app', 'danger');
                }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}
              >
                <AppIcon name="open-in-new" size={14} color={colors.textPrimary} />
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'অ্যাপে খুলুন' : 'Open app'}</Text>
              </Pressable>
            ) : null}
          </ScrollView>

          {/* In-Chat Search Bar */}
          {searchOpen ? (
            <Field label="" value={chatSearch} onChangeText={setChatSearch} placeholder={bn ? 'এই চ্যাটের ভেতরের কথা খুঁজুন…' : 'Search inside this chat…'} />
          ) : null}

          {/* Private/Family Safety Guard */}
          {isPrivateChat ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.primary + '44', backgroundColor: colors.primaryTint }}>
              <AppIcon name="shield-lock-outline" size={16} color={colors.primary} />
              <Text style={{ flex: 1, fontSize: 12, fontWeight: '600', color: colors.textPrimary }}>
                {c?.is_family && familyAi ? (bn ? 'পরিবারের চ্যাটে AI পড়া ও অটো উত্তর চালু আছে (নিয়ম পাতায় “পরিবারের চ্যাটেও AI” চালু)। বন্ধ করতে নিয়ম পাতা থেকে বন্ধ করুন।' : 'AI reading & auto-reply are on for this family chat (“AI in family chats too” is on in Rules).') : (bn ? 'ব্যক্তিগত ও পরিবারের চ্যাট সুরক্ষিত — অটো-উত্তর বন্ধ থাকে, শুধু আপনি চাইলে খসড়া পাবেন।' : 'Private/family chat protected — auto-reply is always off.')}
              </Text>
            </View>
          ) : null}

          {/* Compact Collapsible Summary & Rules Card */}
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <BrandLogo brand={brandFor(c.channel, c.phone)} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', fontSize: 13 }} numberOfLines={1}>{brandName(brandFor(c.channel, c.phone))} · {c.phone.split(':').slice(-1)[0]}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  <AppBadge label={bn ? pr.bn : pr.en} tone={pr.tone} />
                  {categoryMeta(c.category) ? <AppBadge label={bn ? categoryMeta(c.category)!.bn : categoryMeta(c.category)!.en} tone={categoryMeta(c.category)!.tone} /> : null}
                  {c.is_vip ? <AppBadge label="VIP" tone="warning" /> : null}
                  {c.is_family ? <AppBadge label={bn ? 'পরিবার' : 'Family'} tone="success" /> : null}
                  {c.is_blocked ? <AppBadge label={bn ? 'ব্লক' : 'Blocked'} tone="danger" /> : null}
                  {c.category === 'spam' ? <AppBadge label={bn ? 'স্প্যাম' : 'Spam'} tone="warning" /> : null}
                  <AppBadge label={c.mode === 'auto' ? (bn ? 'অটো উত্তর' : 'Auto-reply') : c.mode === 'telegram' ? (bn ? 'বটে অনুমোদন' : 'Bot approval') : (bn ? 'ম্যানুয়াল উত্তর' : 'Manual reply')} tone={c.mode === 'auto' ? 'primary' : 'neutral'} />
                </View>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'এই চ্যাটের নিয়ম ও সেটিংস' : 'Chat rules and settings'}
                onPress={() => setShowRules((v) => !v)}
                style={{ minHeight: 38, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: showRules ? colors.primary : colors.border, backgroundColor: showRules ? colors.primaryTint : colors.surface, justifyContent: 'center' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: showRules ? colors.primary : colors.textPrimary }}>
                  {bn ? `⚙ নিয়ম ${showRules ? '▴' : '▾'}` : `⚙ Rules ${showRules ? '▴' : '▾'}`}
                </Text>
              </Pressable>
            </View>
            {c.need ? <Text style={{ marginTop: 6, fontSize: 13 }} numberOfLines={showRules ? undefined : 2}>{bn ? '✨ মূল কথা: ' : '✨ Needs: '}{c.need}</Text> : null}
            {showRules ? (
              <View style={{ marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
                {c.summary ? <Text style={{ marginBottom: 6, opacity: 0.8 }}>{c.summary}</Text> : null}
                {replyExplain ? <Text style={{ marginBottom: 8, fontSize: 12, lineHeight: 18, opacity: 0.85 }}>{replyExplain}</Text> : null}
                <ChipGroup<Contact['mode']>
                  label={bn ? 'এই চ্যাটে সহকারী কীভাবে কাজ করবে (১ ট্যাপে বেছে নিন)' : 'How the assistant handles this chat'}
                  options={['auto', 'draft', 'telegram', 'notify', 'inherit']}
                  value={c.mode}
                  labelOf={(m) => m === 'auto' ? (bn ? 'অটো উত্তর' : 'Auto-reply') : m === 'draft' ? (bn ? 'শুধু খসড়া' : 'Draft only') : m === 'telegram' ? (bn ? 'বটে অনুমোদন' : 'Bot approval') : m === 'notify' ? (bn ? 'শুধু জানাবে' : 'Notify only') : (bn ? 'সাধারণ নিয়ম' : 'App default')}
                  onChange={(m) => {
                    if (!m || busy) return;
                    if (m === 'auto' && c.is_family && !familyAi) {
                      showSnackbar(bn ? 'পরিবারের চ্যাটে নিরাপত্তার কারণে অটো উত্তর বন্ধ থাকে — নিয়ম পাতায় “পরিবারের চ্যাটেও AI” চালু করুন' : 'Family chats never auto-reply — switch on “AI in family chats too” in Rules', 'info');
                      return;
                    }
                    const promote = (m === 'auto' || m === 'draft' || m === 'telegram') && !c.is_family && (c.category === 'personal' || c.category === 'spam');
                    void act(
                      () => va.patchContact(c.id, { mode: m, ...(promote ? { category: 'business' } : {}) }),
                      m === 'auto' ? (bn ? '✓ এই চ্যাটে AI ও অটো উত্তর চালু হয়েছে' : '✓ Auto-reply enabled')
                        : m === 'draft' ? (bn ? '✓ সহকারী খসড়া লিখে রাখবে' : '✓ Draft mode enabled')
                          : m === 'telegram' ? (bn ? '✓ খসড়া আপনার Telegram বটে যাবে' : '✓ Telegram bot approval enabled')
                            : (bn ? 'নিয়ম সংরক্ষণ হয়েছে' : 'Rule saved')
                    );
                  }}
                />
                <ChipGroup<Engine>
                  label={bn ? 'কোন ইঞ্জিন উত্তর দেবে' : 'Which engine answers'}
                  options={ENGINES}
                  value={c.engine ?? 'combined'}
                  labelOf={(e) => (bn ? ENGINE_LABEL[e].bn : ENGINE_LABEL[e].en)}
                  hint={bn ? '“মিলিয়ে”: AI + নিয়ম + ব্রেন — এখন যেমন চলছে। “শুধু AI”: শুধু AI উত্তর দেবে, না পারলে সৎভাবে জানাবে। “শুধু নিয়ম”: শুধু আপনার লেখা নিয়মে উত্তর দেবে, AI কিছু পড়বে না। “শুধু ব্রেন”: ভেতরের ব্রেনের তৈরি উত্তর — AI-ও না, নিয়মের প্রশ্নও না। “টেলিগ্রাম বট”: বার্তা আপনার Telegram বটে যাবে, সেখানেই সিদ্ধান্ত নেবেন।' : '“Combined”: AI + rules + brain, as today. “AI only”: only AI answers. “Rules only”: only your written rules, no AI reading. “Brain only”: the built-in brain’s scripted answers. “Telegram bot”: the message goes to your Telegram bot for your decision.'}
                  onChange={(e) => {
                    if (!e || busy) return;
                    void act(
                      () => va.patchContact(c.id, { engine: e }),
                      bn ? `✓ ইঞ্জিন: ${ENGINE_LABEL[e].bn}` : `✓ Engine: ${ENGINE_LABEL[e].en}`,
                    );
                  }}
                />
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <View style={{ flex: 1 }}>
                    <AppButton
                      variant={c.category === 'business' || c.category === 'social' ? 'primary' : 'secondary'}
                      icon="brain"
                      label={c.is_family ? (familyAi ? (bn ? 'পরিবার (AI অটো-পড়া: চালু ✓)' : 'Family (AI auto-read: On ✓)') : (bn ? 'পরিবার (অটো বন্ধ · খসড়া চালু)' : 'Family (auto off · drafts on)')) : c.category === 'personal' ? (bn ? 'AI অটো-পড়া চালু করুন' : 'Enable AI auto-read') : (bn ? 'AI অটো-পড়া: চালু ✓' : 'AI auto-read: On ✓')}
                      disabled={busy || c.is_family}
                      onPress={() => void act(
                        () => va.patchContact(c.id, { category: c.category === 'personal' ? 'business' : 'personal', ...(c.category !== 'personal' && c.mode === 'auto' ? { mode: 'draft' } : {}) }),
                        c.category === 'personal' ? (bn ? '✓ এই চ্যাটে AI পড়া ও খসড়া চালু হয়েছে' : '✓ AI enabled') : (bn ? 'ব্যক্তিগত মোড চালু হয়েছে' : 'Personal mode enabled')
                      )}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppButton
                      variant="secondary"
                      icon={c.category === 'spam' ? 'inbox-arrow-down-outline' : 'alert-octagon-outline'}
                      label={c.category === 'spam' ? (bn ? 'স্প্যাম সরান' : 'Not spam') : (bn ? 'স্প্যাম করুন' : 'Mark spam')}
                      disabled={busy || c.is_family}
                      onPress={() => void act(() => va.patchContact(c.id, { category: c.category === 'spam' ? null : 'spam' }), c.category === 'spam' ? (bn ? 'ইনবক্সে ফিরিয়ে আনা হয়েছে' : 'Restored') : (bn ? 'স্প্যাম হিসেবে চিহ্নিত হয়েছে' : 'Marked spam'))}
                    />
                  </View>
                </View>
                {c.is_family ? <Text style={{ marginTop: 6, fontSize: 11, opacity: 0.7 }}>{familyAi ? (bn ? 'পরিবারের চ্যাটেও AI পড়া ও অটো উত্তর চালু আছে — বন্ধ করতে নিয়ম পাতায় “পরিবারের চ্যাটেও AI” বন্ধ করুন।' : 'AI reading & auto-reply are on for this family chat too — switch off “AI in family chats too” in Rules to stop it.') : (bn ? 'পরিবারের চ্যাটে অটো উত্তর সবসময় বন্ধ থাকে; তবে নিচের “সহকারী লিখে দিক” চেপে যেকোনো সময় খসড়া লিখিয়ে নিতে পারবেন।' : 'Auto-reply stays off for family chats, but you can tap “Let it write” below anytime for a draft.')}</Text> : null}
                <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: '600', opacity: 0.85 }}>{bn ? 'নোটিফিকেশন না থাকলে উত্তর পাঠানোর উপায়' : 'Fallback reply options'}</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {FALLBACK_OPTIONS.map((opt) => {
                      const on = fallbacks.includes(opt.key);
                      return (
                        <Pressable key={opt.key} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => toggleFallback(opt.key)}
                          style={{ minHeight: 38, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.primaryTint : colors.surface, justifyContent: 'center' }}>
                          <Text style={{ fontSize: 12, fontWeight: on ? '700' : '500', color: on ? colors.primary : colors.textPrimary }}>{on ? '✓ ' : ''}{bn ? opt.bn : opt.en}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {fallbacks.includes('auto') && !a11yOn ? (
                    <View style={{ marginTop: 4 }}>
                      <AppButton variant="secondary" icon="cog-outline" label={bn ? 'Accessibility সেটিং খুলুন' : 'Open Accessibility settings'} onPress={() => { openAccessibilitySettings(); }} />
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}
          </Card>

          {/* Gold-bordered AI Co-Pilot Draft Cards with Inline Edit */}
          {drafts.map((d) => {
            const isEditingThis = editingDraft?.id === d.id;
            return (
              <View
                key={d.id}
                style={{
                  padding: 12,
                  borderRadius: 16,
                  borderWidth: 1.5,
                  borderStyle: 'dashed',
                  borderColor: '#B7821D',
                  backgroundColor: dark ? '#2E2510' : '#FFFBEB',
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: dark ? '#F5C96B' : '#7A5614' }}>
                    {bn ? '✨ AI কো-পাইলট খসড়া উত্তর' : '✨ AI Co-Pilot Draft'}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 4 }}>
                    {DRAFT_TONES.map((t) => (
                      <Pressable
                        key={t.key}
                        accessibilityRole="button"
                        onPress={() => writeDraft({ tone: t.key })}
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 8,
                          backgroundColor: draftMeta?.tone === t.key ? colors.primary : colors.surface,
                        }}
                      >
                        <Text style={{ fontSize: 10.5, fontWeight: '700', color: draftMeta?.tone === t.key ? colors.onPrimary : colors.textPrimary }}>
                          {bn ? t.bn : t.en}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
                {isEditingThis ? (
                  <Field label="" value={editingDraft.text} onChangeText={(v) => setEditingDraft({ id: d.id, text: v })} multiline />
                ) : (
                  <View style={{ padding: 10, borderRadius: 12, backgroundColor: colors.surface }}>
                    <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textPrimary }}>“{d.body}”</Text>
                  </View>
                )}
                {d.note ? <Text style={{ opacity: 0.75, fontSize: 11.5 }}>{bn ? 'কারণ: ' : 'Why: '}{d.note}</Text> : null}
                {isEditingThis ? (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <AppButton
                        label={bn ? '➤ বদলে পাঠান' : '➤ Save & Send'}
                        icon="send"
                        loading={busy}
                        disabled={!editingDraft.text.trim()}
                        onPress={() => void act(async () => {
                          await va.approve(d.id, editingDraft.text.trim());
                          setEditingDraft(null);
                        }, bn ? '✓ বদলে পাঠানো হয়েছে' : '✓ Sent')}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <AppButton variant="secondary" label={bn ? 'বাতিল' : 'Cancel'} onPress={() => setEditingDraft(null)} />
                    </View>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <View style={{ flex: 1, minWidth: 130 }}>
                      <AppButton label={bn ? '➤ এভাবেই পাঠান' : '➤ Send this'} icon="send" loading={busy} onPress={() => void act(() => va.approve(d.id), bn ? '✓ খসড়া উত্তর পাঠানো হয়েছে' : '✓ Draft sent')} />
                    </View>
                    <AppButton variant="secondary" icon="pencil-outline" label={bn ? 'বদলান' : 'Edit'} disabled={busy} onPress={() => setEditingDraft({ id: d.id, text: d.body ?? '' })} />
                    <AppButton variant="secondary" label={bn ? 'বাদ' : 'Discard'} disabled={busy} onPress={() => setDiscardId(d.id)} />
                  </View>
                )}
              </View>
            );
          })}

          <AppConfirmDialog
            visible={!!discardId}
            danger
            icon="delete-outline"
            title={bn ? 'খসড়াটি বাদ দেবেন?' : 'Discard this draft?'}
            description={bn ? 'এই খসড়া উত্তরটি মুছে ফেলা হবে।' : 'This draft reply will be removed.'}
            confirmLabel={bn ? 'হ্যাঁ, বাদ দিন' : 'Discard'}
            cancelLabel={bn ? 'না' : 'No'}
            onCancel={() => setDiscardId(null)}
            onConfirm={() => {
              const mid = discardId;
              setDiscardId(null);
              if (mid) void act(() => va.discard(mid), bn ? '✓ খসড়া বাদ দেওয়া হয়েছে' : '✓ Draft discarded');
            }}
          />

          {/* Messages Timeline with WhatsApp Date Badges */}
          <View style={{ gap: 10 }}>
            {filteredMessages.length === 0 ? (
              <Text style={{ textAlign: 'center', color: colors.textMuted, paddingVertical: 20 }}>
                {chatSearch.trim() ? (bn ? 'এই শব্দে কোনো বার্তা মেলেনি।' : 'No matching messages.') : (bn ? 'এখনও কোনো বার্তা নেই।' : 'No messages yet.')}
              </Text>
            ) : (
              filteredMessages.map((m, idx, arr) => {
                const dayLabel = bnDateBadge(m.created_at, bn);
                const prevDay = idx > 0 ? bnDateBadge(arr[idx - 1]?.created_at ?? null, bn) : '';
                return (
                  <View key={m.id} style={{ gap: 8 }}>
                    {dayLabel && dayLabel !== prevDay ? (
                      <View style={{ alignItems: 'center', marginVertical: 4 }}>
                        <View style={{ paddingHorizontal: 12, paddingVertical: 3, borderRadius: 12, backgroundColor: colors.surfaceMuted, borderWidth: 1, borderColor: colors.border }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textMuted }}>{dayLabel}</Text>
                        </View>
                      </View>
                    ) : null}
                    <Bubble
                      m={m}
                      isWhatsApp={isWhatsApp}
                      media={m.media_id ? mediaMap[m.media_id] : undefined}
                      loadingMedia={Boolean(m.media_id && loadingMediaId === m.media_id)}
                      playingAudio={playingMsgId === m.id}
                      onLoadMedia={(mid) => void loadMedia(mid)}
                      onToggleAudio={(msgId, mid) => void toggleAudio(msgId, mid)}
                      onReact={sendReaction}
                      onTeachSylheti={async (term, meaning) => {
                        await va.sylhetiSave(term, meaning);
                        showSnackbar(bn ? '✓ ধন্যবাদ! সহকারী নতুন অর্থটি শিখে নিয়েছে' : '✓ Meaning learned', 'success');
                      }}
                      onRetryApp={fallbacks.includes('app') && chatPkg ? (t) => sendViaOpenApp(t) : undefined}
                      onRetrySms={fallbacks.includes('sms') && smsNumber ? (t) => sendViaSms(t) : undefined}
                      onRetryAuto={fallbacks.includes('auto') && chatPkg ? (t) => sendViaAutoClick(t) : undefined}
                    />
                  </View>
                );
              })
            )}
          </View>

          <Card>
            <Text style={{ opacity: 0.75, marginBottom: 8 }}>{bn ? 'WhatsApp বা অন্য অ্যাপে নিজে উত্তর দিয়ে থাকলে চাপুন, সহকারী তখন আর উত্তর দেবে না।' : 'Answered in the chat app yourself? Tap so the assistant stays quiet.'}</Text>
            <AppButton variant="secondary" icon="check-circle-outline" label={bn ? 'আমি নিজে উত্তর দিয়েছি' : 'I answered myself'} loading={busy}
              onPress={() => void act(() => va.sentByHand(c.id, text.trim() || (bn ? '(নিজে উত্তর দিয়েছি)' : '(I answered myself)')), bn ? 'লিখে রাখা হলো। সহকারী কিছুক্ষণ চুপ থাকবে' : 'Noted')} />
          </Card>

          <AppButton variant="secondary" icon={more ? 'chevron-up' : 'chevron-down'} label={more ? (bn ? 'তথ্য ও নিয়ম লুকান' : 'Hide details and rules') : (bn ? 'এই মানুষের তথ্য ও নিয়ম' : 'This person’s details and rules')} onPress={() => setMore((v) => !v)} />
          {more ? (<>
            <Card title={bn ? 'ইনি কেমন মানুষ ও সম্পর্ক?' : 'Category & Relationship'}>
              <Text style={{ opacity: 0.75, marginBottom: 6 }}>{categoryMeta(c.category) ? (bn ? categoryMeta(c.category)!.hintBn : categoryMeta(c.category)!.hintEn) : (bn ? 'সহকারী বার্তা পড়ে নিজে ঠিক করবে। আপনি বদলাতে পারেন।' : 'You can change this anytime.')}</Text>
              <ChipGroup<(typeof CATEGORY_KEYS)[number]> options={CATEGORY_KEYS} value={c.category} labelOf={(k) => (bn ? CATEGORY[k].bn : CATEGORY[k].en)} onChange={(k) => { if (k) void act(() => va.patchContact(c.id, { category: k }), bn ? '✓ বিভাগ সেভ হয়েছে' : '✓ Saved'); }} />
              <View style={{ marginTop: 10 }}>
                <ChipGroup<string>
                  label={bn ? 'সম্পর্ক (সেই অনুযায়ী সুর ও সম্বোধন হবে)' : 'Relationship'}
                  options={['স্ত্রী', 'পরিবার', 'বন্ধু', 'গুরুজন', 'ক্লায়েন্ট', 'অফিস', 'অচেনা']}
                  value={c.relation ?? ''}
                  labelOf={(r) => r}
                  onChange={(r) => { if (r) void act(() => va.patchContact(c.id, { relation: r }), bn ? `✓ সম্পর্ক: ${r} সেভ হয়েছে` : '✓ Relation saved'); }}
                />
              </View>
            </Card>

            <Card title={bn ? 'এই মানুষটির নিয়ম' : 'Rules for this person'}>
              <ToggleRow icon="account-heart-outline" label={bn ? 'পরিবার' : 'Family'} hint={familyAi ? (bn ? 'পরিবারের চ্যাটেও এখন AI পড়বে ও অটো উত্তর যাবে — নিয়ম পাতায় “পরিবারের চ্যাটেও AI” চালু আছে।' : 'Family chats now get AI reading & auto-replies — “AI in family chats too” is on in Rules.') : (bn ? 'পরিবারকে কখনও নিজে উত্তর দেওয়া হয় না, শুধু আপনাকে জানানো হয়।' : 'Family never gets auto-replies; you are only notified.')}
                value={c.is_family} onChange={(v) => void act(() => va.patchContact(c.id, { is_family: v }))} />
              <ToggleRow icon="star-outline" label="VIP" value={c.is_vip} onChange={(v) => void act(() => va.patchContact(c.id, { is_vip: v }))} />
              <ToggleRow icon="block-helper" label={bn ? 'ব্লক' : 'Block'} value={c.is_blocked} onChange={(v) => void act(() => va.patchContact(c.id, { is_blocked: v }))} />
              <ChipGroup<Contact['mode']> label={bn ? 'উত্তরের ধরন' : 'Reply style'} options={MODES} value={c.mode} labelOf={(m) => (bn ? MODE[m]?.bn : MODE[m]?.en) ?? m}
                hint={familyAi ? (bn ? '“নিজে উত্তর”: সহকারী এই মানুষকে নিজেই উত্তর দেবে। “Telegram-এ অনুমোদন”: প্রতিটি বার্তা খসড়াসহ আপনার Telegram বটে যাবে, সেখানে “পাঠান” চাপুন বা Reply-তে নিজে লিখুন। “শুধু খসড়া”: আপনি অ্যাপে দেখে পাঠাবেন। পরিবারের চ্যাটেও এখন নিজে উত্তর যায় (পরিবার AI চালু আছে)।' : '“Auto-reply”: the assistant answers this person itself. “Approve in Telegram”: each message comes to your Telegram bot with a draft; tap Send or reply there. “Drafts only”: you send from the app. Family chats now get auto-replies too (family AI is on in Rules).') : (bn ? '“নিজে উত্তর”: সহকারী এই মানুষকে নিজেই উত্তর দেবে। “Telegram-এ অনুমোদন”: প্রতিটি বার্তা খসড়াসহ আপনার Telegram বটে যাবে, সেখানে “পাঠান” চাপুন বা Reply-তে নিজে লিখুন। “শুধু খসড়া”: আপনি অ্যাপে দেখে পাঠাবেন। পরিবার ও ব্যক্তিগত মানুষকে কখনও নিজে উত্তর যায় না।' : '“Auto-reply”: the assistant answers this person itself. “Approve in Telegram”: each message comes to your Telegram bot with a draft; tap Send or reply there. “Drafts only”: you send from the app. Family and personal people never get auto-replies.')}
                onChange={(m) => { if (m) void act(() => va.patchContact(c.id, { mode: m })); }} />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                {c.state !== 'owner' ? <AppButton variant="secondary" label={bn ? 'আমি নিজে দেখব (সহকারী চুপ থাকবে)' : "I'll handle it"} onPress={() => void act(() => va.patchContact(c.id, { state: 'owner' }))} /> : null}
                {c.state !== 'done' ? <AppButton variant="secondary" label={bn ? 'কাজ শেষ' : 'Done'} onPress={() => void act(() => va.patchContact(c.id, { state: 'done' }))} /> : null}
                {c.state !== 'assistant' ? <AppButton variant="secondary" label={bn ? 'আবার সহকারীকে দিন' : 'Hand back to assistant'} onPress={() => void act(() => va.patchContact(c.id, { state: 'assistant' }))} /> : null}
              </View>
            </Card>
            <Card title={bn ? 'অন্য নাম / ডাকনাম' : 'Other names'}>
              <Text style={{ opacity: 0.75, marginBottom: 6 }}>{bn ? 'এই মানুষকে আপনি আর কী নামে চেনেন? কমা দিয়ে লিখুন।' : 'Other names separated by commas.'}</Text>
              <Field label="" value={aliasText ?? (aliases.data?.aliases ?? []).join(', ')} onChangeText={setAliasText} placeholder={bn ? 'যেমন: Rahim, বড় ভাই' : 'e.g. Rahim'} />
              <View style={{ marginTop: 8 }}>
                <AppButton variant="secondary" label={bn ? 'সংরক্ষণ' : 'Save'} disabled={aliasText === null}
                  onPress={() => void act(async () => { await va.setAliases(c.id, (aliasText ?? '').split(',').map((x) => x.trim()).filter(Boolean)); setAliasText(null); await aliases.reload(); }, bn ? 'সংরক্ষণ হয়েছে' : 'Saved')} />
              </View>
            </Card>
            <ContactMemory contactId={c.id} />
            <TagEditor tags={c.tags ?? []} onSave={(tags) => act(() => va.patchContact(c.id, { tags }))} />
            <ChatTransfer contactId={c.id} isPrivate={isPrivateChat} onLearned={() => void detail.reload()} />
            <HistoryImport contactId={c.id} isPrivate={isPrivateChat} />
          </>) : null}
        </>
      ) : null}
    </Page>
  );
}
