import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Image, Linking, Modal, Pressable, RefreshControl, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useSQLiteContext } from 'expo-sqlite';
import { File, Paths } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, Field, ToggleRow, useKit, type IconName } from '../src/ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshTime } from '../src/i18n/date-time';
import { num } from '../src/va/bd';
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
  isLlamaAvailable,
  onAudioState,
  openAccessibilitySettings,
  openChat,
  phoneNumberFor,
  playAudioBase64,
  sendDirectSms,
  startVoiceInput,
  stopAudio,
} from '../modules/va-bridge';
import { ON_DEVICE_MODEL, mediaRoute } from '../src/va/onDevice';
import { editedDraftTeachingNote, teachPayload } from '../src/va/profileCard';
import { dedupeThreadMessages } from '../src/va/chatFreshness';
import { menuAnchor, shouldAutoScrollToBottom, shouldShowScrollDown } from '../src/va/chatScroll';
import { MediaRouteNote } from '../src/va/MediaRouteNote';

const MODES: Contact['mode'][] = ['inherit', 'auto', 'telegram', 'draft', 'notify'];
// Phase 5 (2026-12-08): per-contact engine — who answers this person.
const ENGINES: Engine[] = ['combined', 'ai', 'rules', 'brain', 'telegram'];
const ENGINE_HINT: Record<Engine, { bn: string; en: string }> = {
  combined: { bn: 'AI + নিয়ম + ব্রেন মিলিয়ে উত্তর দেবে — এখন যেমন চলছে।', en: 'AI + rules + brain together, as today.' },
  ai: { bn: 'শুধু AI উত্তর দেবে, না পারলে সৎভাবে জানাবে।', en: 'Only AI answers; if it cannot, it says so honestly.' },
  rules: { bn: 'শুধু আপনার লেখা নিয়মে উত্তর দেবে, AI কিছু পড়বে না।', en: 'Only your written rules; no AI reading.' },
  brain: { bn: 'ভেতরের ব্রেনের তৈরি উত্তর — AI-ও না, নিয়মের প্রশ্নও না।', en: 'The built-in brain’s scripted answers — no AI, no rules questions.' },
  telegram: { bn: 'বার্তা আপনার Telegram বটে যাবে, সেখানেই সিদ্ধান্ত নেবেন।', en: 'The message goes to your Telegram bot for your decision.' },
};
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
  { key: 'auto', bn: 'অটো-Send (ফোনের সাহায্যে)', en: 'Auto-Send (via phone help)' },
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

/** The server's placeholder for a sealed message whose key is gone — never shown raw to the owner (P0-7). */
const UNREADABLE_TEXT = '(এই লেখা পড়া যায়নি)';

/** Voice length as m:ss, in Bangla digits when the UI is Bangla. Returns '' when there is no real duration — never guessed. */
function fmtVoiceDuration(totalSec: number | null | undefined, bn: boolean): string {
  if (totalSec == null || !Number.isFinite(totalSec) || totalSec < 0) return '';
  const s = Math.round(totalSec);
  return num(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, bn);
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
  audioElapsedMs,
  audioDurationMs,
  onLoadMedia,
  onToggleAudio,
  onReact,
  onTeachSylheti,
  onCopy,
  onRetryApp,
  onRetrySms,
  onRetryAuto,
}: {
  m: Message;
  isWhatsApp: boolean;
  media?: LoadedMedia;
  loadingMedia?: boolean;
  playingAudio?: boolean;
  /** Milliseconds played so far for this bubble (local timer — the native side only reports playing/stopped). */
  audioElapsedMs?: number;
  /** Full voice length in ms when known (server voice_duration_sec, else the player's own durationMs). */
  audioDurationMs?: number | null;
  onLoadMedia?: (mediaId: string) => void;
  onToggleAudio?: (msgId: string, mediaId: string) => void;
  onReact?: (waId: string, emoji: string) => void;
  onTeachSylheti?: (term: string, meaning: string) => Promise<void>;
  onCopy?: (msgText: string) => void;
  onRetryApp?: (msgText: string) => void;
  onRetrySms?: (msgText: string) => void;
  onRetryAuto?: (msgText: string) => void;
}) {
  const { colors, bn, language } = useKit();
  const dark = colors.background.toLowerCase().startsWith('#0') || colors.background.toLowerCase().startsWith('#1');
  const [showReact, setShowReact] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [teachOpen, setTeachOpen] = useState(false);
  const [teachTerm, setTeachTerm] = useState('');
  const [teachMeaning, setTeachMeaning] = useState('');
  const [savingTeach, setSavingTeach] = useState(false);

  const mine = m.direction === 'out';
  const isDraft = mine && m.status === 'draft';
  const st = MESSAGE_STATUS[m.status] ?? { bn: String(m.status ?? ''), en: String(m.status ?? '') };
  // P0-7: a sealed body/transcript the server could not open is an explanation chip, never the raw placeholder.
  const rawText = m.kind === 'audio'
    ? (m.transcript || m.body || (m.media_id ? (bn ? 'ভয়েস মেসেজ — নিচে শুনুন' : 'Voice note — tap to play') : (bn ? 'ভয়েস মেসেজ (মূল অডিও ফোনের WhatsApp-এ)' : 'Voice note')))
    : (m.body || m.transcript || (m.kind === 'call' ? (bn ? '📞 WhatsApp কল' : '📞 WhatsApp call') : (bn ? '(লেখা নেই)' : '(no text)')));
  // সার্ভারের ইংরেজি মিডিয়া-সারাংশ ("Sent 2 photos") বাংলায় দেখানো — মালিকের ভাষায়।
  const localizeMediaSummary = (txt: string): string => {
    if (!bn) return txt;
    const clean = txt.trim();
    const pv = clean.match(/^(?:📷\s*)?Sent\s+(\d+)\s+photos?,\s*(\d+)\s+videos?$/i);
    if (pv) return `📷 ${num(pv[1]!, true)}টি ছবি ও ${num(pv[2]!, true)}টি ভিডিও পাঠানো হয়েছে`;
    const sp = clean.match(/^(?:📷\s*)?Sent\s+(\d+)\s+photos?$/i);
    if (sp) return `📷 ${num(sp[1]!, true)}টি ছবি পাঠানো হয়েছে`;
    const sv = clean.match(/^(?:🎥\s*)?Sent\s+(\d+)\s+videos?$/i);
    if (sv) return `🎥 ${num(sv[1]!, true)}টি ভিডিও পাঠানো হয়েছে`;
    if (/^(?:📷\s*)?Sent a photo$/i.test(clean) || /^Photo$/i.test(clean)) return '📷 ছবি';
    if (/^(?:🎥\s*)?Sent a video$/i.test(clean) || /^Video$/i.test(clean)) return '🎥 ভিডিও';
    if (/^Sent a sticker$/i.test(clean) || /^Sticker$/i.test(clean)) return '🏷️ স্টিকার';
    if (/^Sent a (?:voice message|audio)$/i.test(clean) || /^(?:Voice message|Audio)$/i.test(clean)) return '🎤 ভয়েস নোট';
    if (/^Sent a document$/i.test(clean) || /^Document$/i.test(clean)) return '📄 ডকুমেন্ট';
    if (/^(?:This message was deleted|You deleted this message)$/i.test(clean)) return '🗑️ বার্তাটি মুছে ফেলা হয়েছে';
    const mp = clean.match(/^(?:📷\s*)?(\d+)\s+photos?$/i);
    if (mp) return `📷 ${num(mp[1]!, true)}টি ছবি`;
    const mv = clean.match(/^(?:🎥\s*)?(\d+)\s+videos?$/i);
    if (mv) return `🎥 ${num(mv[1]!, true)}টি ভিডিও`;
    return txt;
  };
  const rawBody = localizeMediaSummary(rawText);
  const isUnreadable = rawBody.trim() === UNREADABLE_TEXT;
  const mainBody = rawBody;
  const urls = useMemo(() => extractUrls(`${m.body ?? ''} ${m.transcript ?? ''}`), [m.body, m.transcript]);
  const showRetry = mine && m.status === 'failed' && Boolean(m.body?.trim()) && (onRetryApp || onRetrySms || onRetryAuto);
  const canCopy = !isUnreadable && Boolean(mainBody.trim()) && Boolean(onCopy);
  const showDots = !mine && (isWhatsApp || Boolean(onTeachSylheti)) && !isUnreadable;
  const canAct = showDots || canCopy;
  // Closing the ⋯ menu also closes whatever it opened, so the teach form can never be orphaned.
  const toggleActions = () => {
    if (showActions) { setShowReact(false); setTeachOpen(false); }
    setShowActions((v) => !v);
  };

  // P1-1: the kind is a small icon only — no full "💬 বার্তা" label row.
  const kindIcon: IconName | null =
    m.kind === 'call' ? 'phone'
    : m.kind === 'audio' ? 'microphone'
    : m.kind === 'image' ? 'image-outline'
    : m.kind === 'video' ? 'video-outline'
    : m.kind === 'doc' ? 'file-document-outline'
    : null;
  const shortTime = m.created_at ? formatBangladeshTime(m.created_at, language) : '';
  // P0-4: real duration only (server voice_duration_sec, never faked); progress is the local
  // elapsed timer capped at the known length. No transcript yet = an honest state, not a guess.
  const voiceDurationMs = audioDurationMs ?? (m.voice_duration_sec != null ? m.voice_duration_sec * 1000 : null);
  const voiceProgress = voiceDurationMs && voiceDurationMs > 0 ? Math.min(1, (audioElapsedMs ?? 0) / voiceDurationMs) : 0;
  const voiceTimeLine = m.kind === 'audio'
    ? [
        fmtVoiceDuration(m.voice_duration_sec, bn),
        playingAudio ? fmtVoiceDuration((audioElapsedMs ?? 0) / 1000, bn) : '',
      ].filter(Boolean).join(' / ')
    : '';
  const audioTranscriptState = m.kind === 'audio' && !m.transcript?.trim()
    ? (bn ? 'লেখা যায়নি — শুনে দেখুন' : 'No transcript — listen instead')
    : '';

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
    <Pressable
      onLongPress={() => { if (canAct) toggleActions(); }}
      style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '88%', gap: 4 }}
    >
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

        {/* Inline WhatsApp Voice Note Player (P0-4): real duration when the server sent one,
            live progress while playing, and an honest transcript state — never a made-up length. */}
        {m.kind === 'audio' && m.media_id ? (
          <View style={{ gap: 5 }}>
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
                  {voiceTimeLine || (bn ? 'ভয়েস নোট' : 'Voice note')}
                </Text>
              </View>
            </Pressable>
            {playingAudio && voiceDurationMs ? (
              <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.surfaceMuted, overflow: 'hidden' }}>
                <View style={{ width: `${Math.round(voiceProgress * 100)}%`, height: 4, borderRadius: 2, backgroundColor: colors.primary }} />
              </View>
            ) : null}
            {audioTranscriptState ? (
              <Text style={{ fontSize: 11, color: colors.textMuted }}>{audioTranscriptState}</Text>
            ) : null}
          </View>
        ) : null}

        {isUnreadable ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted }}>
            <AppIcon name="lock-outline" size={15} color={colors.textMuted} />
            <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.textMuted }}>
              {bn ? 'এই পুরনো লেখাটি আর খোলা যাচ্ছে না' : 'This old message can no longer be opened'}
            </Text>
          </View>
        ) : (
          <Text style={{ color: colors.textPrimary, fontSize: 14, lineHeight: 22 }}>{mainBody}</Text>
        )}

        {/* AI Analysis Box for Image / Video / Doc */}
        {(m.kind === 'image' || m.kind === 'video' || m.kind === 'doc') && m.transcript && m.transcript.trim() !== UNREADABLE_TEXT ? (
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

        {/* রিঅ্যাকশন/কপি/শেখানো লং-প্রেসেই খোলে (WhatsApp-এর মতো) — প্রতিটি বুদবুদে স্থায়ী "⋯"
            পিল আর নেই; ওটা দেখতে মরা প্লেসহোল্ডারের মতো লাগত (মালিকের নির্দেশ 2026-12-08)।
            দেওয়া রিঅ্যাকশন সবসময় দেখা যায়। */}
        {canAct && m.reaction ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
            <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, backgroundColor: colors.surfaceMuted, borderWidth: 1, borderColor: colors.border }}>
              <Text style={{ fontSize: 13 }}>{m.reaction}</Text>
            </View>
          </View>
        ) : null}

        {showActions && canAct ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            {canCopy ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onCopy?.(mainBody.trim());
                  toggleActions();
                }}
                style={{ minHeight: 36, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, backgroundColor: colors.surfaceMuted, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>
                  📋 {bn ? 'কপি' : 'Copy'}
                </Text>
              </Pressable>
            ) : null}
            {!mine && isWhatsApp && m.wa_id && onReact ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowReact((v) => !v)}
                style={{ minHeight: 36, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, backgroundColor: colors.surfaceMuted, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>
                  {showReact ? '✕' : (bn ? '😊 রিঅ্যাকশন' : '😊 React')}
                </Text>
              </Pressable>
            ) : null}
            {!mine && onTeachSylheti && (mainBody.trim().length > 1) ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setTeachOpen((v) => {
                    const next = !v;
                    if (next && !teachTerm) setTeachTerm((m.transcript || m.body || '').slice(0, 40));
                    return next;
                  });
                }}
                style={{ minHeight: 36, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, backgroundColor: colors.surfaceMuted, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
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

        {/* P2-3: short time in the bubble (WhatsApp-style); the full date lives only in the day separator. */}
        {!mine ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 }}>
            {kindIcon ? <AppIcon name={kindIcon} size={13} color={colors.textMuted} /> : null}
            <Text style={{ color: colors.textMuted, fontSize: 10.5 }}>{shortTime}</Text>
          </View>
        ) : null}

        {mine ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 }}>
            {kindIcon ? <AppIcon name={kindIcon} size={13} color={colors.textMuted} /> : null}
            <Text style={{ color: m.status === 'failed' ? colors.danger : colors.textMuted, fontSize: 10.5 }}>
              {shortTime}
              {m.status === 'discarded' && !m.reason?.trim()
                ? ''
                : ` · ${bn ? (m.delivery === 'read' ? 'দেখেছে' : m.delivery === 'delivered' ? 'পৌঁছেছে' : st.bn) : (m.delivery === 'read' ? 'Read' : m.delivery === 'delivered' ? 'Delivered' : st.en)}`}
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
    </Pressable>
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
  const [audioElapsedMs, setAudioElapsedMs] = useState(0);
  const [audioDurationMs, setAudioDurationMs] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  // চ্যাটের নিচে যাওয়ার তীর + নতুন বার্তায় নিজে নিচে যাওয়া (শুধু আগে থেকেই নিচে থাকলে)।
  const listRef = useRef<FlatList<Message> | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const nearBottomRef = useRef(true);
  const firstScrollRef = useRef(true);
  // তথ্য-ড্রপডাউন (আগের বড় কার্ডের জায়গায়) + শেখাও ফর্ম।
  const [infoOpen, setInfoOpen] = useState(false);
  const [teachFormOpen, setTeachFormOpen] = useState(false);
  const [teachText, setTeachText] = useState('');
  // ফোনের ছোট মডেল তৈরি কি না (ফাইল + নেটিভ অংশ) — ভয়েস/ছবি কোথায় যাচ্ছে, সেই নোটের জন্য।
  const [onDeviceReady] = useState(() => { try { return isLlamaAvailable() && new File(Paths.document, ON_DEVICE_MODEL.fileName).exists; } catch { return false; } });
  const a11yOn = useMemo(() => (appActive ? isAccessibilityEnabled() : isAccessibilityEnabled()), [appActive]);
  const aliases = useLoad(() => (cid ? va.aliases(cid) : Promise.resolve({ contact_id: '', aliases: [] })), `aliases:${cid}`, 60000);

  useEffect(() => {
    const off = onAudioState((playing) => {
      if (!playing) {
        setPlayingMsgId(null);
        setAudioElapsedMs(0);
        setAudioDurationMs(null);
      }
    });
    return () => {
      off();
      stopAudio();
    };
  }, []);

  // P0-4: the native side only reports playing/stopped, so progress is a local elapsed
  // timer, capped at the known length. It stops with playback (see onAudioState above).
  useEffect(() => {
    if (!playingMsgId) return undefined;
    const t = setInterval(() => {
      setAudioElapsedMs((v) => (audioDurationMs ? Math.min(v + 500, audioDurationMs) : v + 500));
    }, 500);
    return () => clearInterval(t);
  }, [playingMsgId, audioDurationMs]);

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

  // P0-10 (verified: the thread had no dedup at all — the list above is rendered as-is):
  // display-only dedup, exact match only — same kind + same media_id + same created_at.
  // Messages that merely look similar are never hidden.
  const displayMessages = useMemo(() => dedupeThreadMessages(filteredMessages), [filteredMessages]);

  // নতুন বার্তা এলে (বা চ্যাট খুললে) নিজে নিচে যাওয়া — শুধু আগে থেকেই নিচে থাকলে,
  // নইলে পুরনো বার্তা পড়ার সময় স্ক্রিন লাফিয়ে যাবে।
  useEffect(() => {
    if (!nearBottomRef.current) return;
    listRef.current?.scrollToEnd({ animated: !firstScrollRef.current });
    firstScrollRef.current = false;
  }, [displayMessages.length]);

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
      setAudioElapsedMs(0);
      setAudioDurationMs(null);
      return;
    }
    const entry = await loadMedia(mediaId);
    if (!entry) return;
    const res = await playAudioBase64(entry.data_b64, entry.mime);
    if (!res.ok) {
      showSnackbar(res.error || (bn ? 'ভয়েস চালানো যায়নি' : 'Could not play voice'), 'danger');
      return;
    }
    // The server's voice_duration_sec is the displayed length; the player's own
    // durationMs is the fallback when the server sent none — neither is ever invented.
    const msg = detail.data?.messages.find((x) => x.id === msgId);
    setAudioDurationMs(msg?.voice_duration_sec != null ? msg.voice_duration_sec * 1000 : (res.durationMs ?? null));
    setAudioElapsedMs(0);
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


  // মালিকের নির্দেশ (2026-12-08): চ্যাটের বার্তা-তালিকার নিচের বড় তথ্য/নিয়ম কার্ড
  // আর তালিকায় নয় — হেডারের (i) আইকনের তথ্য-ড্রপডাউনে (ChatInfoSheet) থাকে। চ্যাটের
  // স্ক্রিনে শুধু হেডার + বার্তা + কম্পোজার। সব কাজ একই আছে (নিজে উত্তর, বিভাগ/সম্পর্ক,
  // নিয়ম, ইঞ্জিন, ট্যাগ, মেমোরি, শেখানো) — শুধু জায়গা বদলেছে।
  const infoBody = c ? (
    <>
          <Card>
            <Text style={{ opacity: 0.75, marginBottom: 8, color: colors.textPrimary }}>{bn ? 'WhatsApp বা অন্য অ্যাপে নিজে উত্তর দিয়ে থাকলে চাপুন, সহকারী তখন আর উত্তর দেবে না।' : 'Answered in the chat app yourself? Tap so the assistant stays quiet.'}</Text>
            <AppButton variant="secondary" icon="check-circle-outline" label={bn ? 'আমি নিজে উত্তর দিয়েছি' : 'I answered myself'} loading={busy}
              onPress={() => void act(() => va.sentByHand(c.id, text.trim() || (bn ? '(নিজে উত্তর দিয়েছি)' : '(I answered myself)')), bn ? 'লিখে রাখা হলো। সহকারী কিছুক্ষণ চুপ থাকবে' : 'Noted')} />
          </Card>

            <Card title={bn ? 'ইনি কেমন মানুষ ও সম্পর্ক?' : 'Category & Relationship'}>
              <Text style={{ opacity: 0.75, marginBottom: 6, color: colors.textPrimary }}>{categoryMeta(c.category) ? (bn ? categoryMeta(c.category)!.hintBn : categoryMeta(c.category)!.hintEn) : (bn ? 'সহকারী বার্তা পড়ে নিজে ঠিক করবে। আপনি বদলাতে পারেন।' : 'You can change this anytime.')}</Text>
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
              {/* ইঞ্জিন বাছাই — আগে বড় তথ্য-কার্ডে ছিল, এখন এখানে (নিয়মের ভেতর)। */}
              <ChipGroup<Engine>
                label={bn ? 'কোন ইঞ্জিন উত্তর দেবে' : 'Which engine answers'}
                options={ENGINES}
                value={c.engine ?? 'combined'}
                labelOf={(e) => (bn ? ENGINE_LABEL[e].bn : ENGINE_LABEL[e].en)}
                hint={bn ? ENGINE_HINT[(c.engine ?? 'combined')].bn : ENGINE_HINT[(c.engine ?? 'combined')].en}
                onChange={(e) => {
                  if (!e || busy) return;
                  void act(
                    () => va.patchContact(c.id, { engine: e }),
                    bn ? `✓ ইঞ্জিন: ${ENGINE_LABEL[e].bn}` : `✓ Engine: ${ENGINE_LABEL[e].en}`,
                  );
                }}
              />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                {c.state !== 'owner' ? <AppButton variant="secondary" label={bn ? 'আমি নিজে দেখব (সহকারী চুপ থাকবে)' : "I'll handle it"} onPress={() => void act(() => va.patchContact(c.id, { state: 'owner' }))} /> : null}
                {c.state !== 'done' ? <AppButton variant="secondary" label={bn ? 'কাজ শেষ' : 'Done'} onPress={() => void act(() => va.patchContact(c.id, { state: 'done' }))} /> : null}
                {c.state !== 'assistant' ? <AppButton variant="secondary" label={bn ? 'আবার সহকারীকে দিন' : 'Hand back to assistant'} onPress={() => void act(() => va.patchContact(c.id, { state: 'assistant' }))} /> : null}
              </View>
              <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', opacity: 0.85, color: colors.textPrimary }}>{bn ? 'নোটিফিকেশন না থাকলে উত্তর পাঠানোর উপায়' : 'Fallback reply options'}</Text>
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
            </Card>
            <Card title={bn ? 'অন্য নাম / ডাকনাম' : 'Other names'}>
              <Text style={{ opacity: 0.75, marginBottom: 6, color: colors.textPrimary }}>{bn ? 'এই মানুষকে আপনি আর কী নামে চেনেন? কমা দিয়ে লিখুন।' : 'Other names separated by commas.'}</Text>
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
    </>
  ) : null;

  return (
    <Page
      title={c ? displayName(c) : '…'}
      subtitle={c ? [c.source_label || (bn ? CHANNEL[c.channel]?.bn : CHANNEL[c.channel]?.en) || c.channel, c.ago].filter(Boolean).join(' · ') : undefined}
      hideHeader
      scroll={false}
      // চ্যাটে নিচের ন্যাভ বার নেই — ডিফল্ট ~৯৬px ফাঁকা জায়গা (Page-এর compactNavHeight)
      // এখানে বসে যেত। ৮px-ই যথেষ্ট; বাকি ফাঁকা জায়গাটাই স্ক্রিনশটের "খালি জায়গা" ছিল।
      bottomPadding={8}
      onRefresh={detail.reload}
      refreshing={detail.loading && !!detail.data}
      footer={c ? (
        <View style={{ gap: 8 }}>
          {/* ভয়েস/ছবি কোথায় যাচ্ছে — কম্পোজারের উপরে ছোট নোট (Phase 0)। */}
          <MediaRouteNote kind="voice" route={mediaRoute({ kind: 'voice', onDeviceReady, isPrivate: isPrivateChat, familyAiOn: familyAi })} />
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
            {/* P0-6: "সহকারী লিখুক" lives here now, not as a full-width button under the composer. */}
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => writeDraft(draftMeta ? { another: true } : undefined)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                minHeight: 38,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.primary + '55',
                backgroundColor: colors.primaryTint,
                opacity: busy ? 0.5 : 1,
              }}
            >
              <AppIcon name={draftMeta ? 'refresh' : 'auto-fix'} size={14} color={colors.primary} />
              <Text style={{ fontSize: 12, fontWeight: '800', color: colors.primary }}>
                {draftMeta ? (bn ? '✨ আরেকটি লিখুন' : '✨ Write another') : (bn ? '✨ সহকারী লিখুক' : '✨ Let it write')}
              </Text>
            </Pressable>
            {/* "শেখাও" — সহকারীকে এই মানুষটি সম্পর্কে এক লাইনে শেখান (আগের POST /admin/wa/coex/teach)। */}
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => setTeachFormOpen((v) => !v)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 11,
                paddingVertical: 6,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: teachFormOpen ? colors.primary : colors.border,
                backgroundColor: teachFormOpen ? colors.primaryTint : colors.surface,
                opacity: busy ? 0.5 : 1,
              }}
            >
              <AppIcon name="school-outline" size={14} color={colors.primary} />
              <Text style={{ fontSize: 12, fontWeight: '800', color: colors.primary }}>
                {bn ? '🎓 শেখাও' : '🎓 Teach'}
              </Text>
            </Pressable>
          </View>

          {teachFormOpen ? (
            <View style={{ padding: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted, gap: 8 }}>
              <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.textPrimary }}>
                {bn ? `সহকারীকে ${displayName(c)} সম্পর্কে এক লাইনে শেখান — যেমন: "ও সবসময় বাংলায় উত্তর চায়"।` : `Teach the assistant one line about ${displayName(c)}.`}
              </Text>
              <Field label="" value={teachText} onChangeText={setTeachText} multiline placeholder={bn ? 'যেমন: ওর দোকান সকাল ৯টায় খোলে…' : 'e.g. His shop opens at 9am…'} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <AppButton
                    label={bn ? 'শেখান' : 'Teach'}
                    icon="school-outline"
                    loading={busy}
                    disabled={!teachText.trim() || busy}
                    onPress={() => {
                      const scope = c.category === 'business' ? 'BUSINESS' : (c.category === 'family' || c.category === 'personal') ? 'PERSONAL' : 'BOTH';
                      const payload = teachPayload({ personName: displayName(c), text: teachText, category: c.category ?? '', scope });
                      if (!payload.ok) { showSnackbar(payload.reasonBn, 'danger'); return; }
                      setTeachText('');
                      setTeachFormOpen(false);
                      void act(() => va.teachAdd(payload.body), bn ? '✓ শেখানো হয়েছে — সহকারী এই মানুষকে এভাবেই মনে রাখবে' : '✓ Learned');
                    }}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <AppButton variant="secondary" label={bn ? 'বাতিল' : 'Cancel'} onPress={() => { setTeachFormOpen(false); setTeachText(''); }} />
                </View>
              </View>
            </View>
          ) : null}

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
                        <Text style={{ fontWeight: '700', fontSize: 12.5, color: colors.textPrimary }}>{it.snippet}</Text>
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
              {draftMeta.note ? <Text style={{ fontSize: 11, opacity: 0.75, color: colors.textPrimary }}>{draftMeta.note}</Text> : null}
            </View>
          ) : null}

          {/* P0-6: one WhatsApp-style row — mic + input + send. The input is a local
              TextInput (not Field) so its empty height stays one line tall (max ~4 lines);
              Field's textarea min-height is 96px, which was the tall empty box. */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'মুখে বলে উত্তর লিখুন' : 'Voice typing'}
              onPress={() => void handleVoiceDictate()}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: listening ? colors.danger : colors.border,
                backgroundColor: listening ? colors.danger + '22' : colors.surface,
              }}
            >
              <AppIcon name={listening ? 'microphone-off' : 'microphone-outline'} size={21} color={listening ? colors.danger : colors.primary} />
            </Pressable>
            <TextInput
              value={text}
              onChangeText={(v) => { setText(v); if (!v.trim()) { setDraftMeta(null); setDraftAvoid([]); setDraftVariant(0); } }}
              multiline
              placeholder={bn ? 'উত্তর লিখুন বা মুখে বলুন…' : 'Write or dictate your reply…'}
              placeholderTextColor={colors.textMuted}
              style={{
                flex: 1,
                minHeight: 44,
                maxHeight: 120,
                paddingHorizontal: 14,
                paddingVertical: 11,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 22,
                backgroundColor: colors.surface,
                color: colors.textPrimary,
                fontSize: 14,
                lineHeight: 20,
                textAlignVertical: 'center',
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'পাঠান' : 'Send'}
              disabled={!text.trim() || busy}
              onPress={sendSmart}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.primary,
                opacity: !text.trim() || busy ? 0.45 : 1,
              }}
            >
              <AppIcon name="send" size={20} color={colors.onPrimary} />
            </Pressable>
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
      {/* Phase 6 (2026-12-08): one WhatsApp-style top bar — back + avatar + name/phone + icons + ⋮ menu.
          The Page header is hidden for this screen (hideHeader above); this bar is the only header.
          মালিকের নির্দেশ (2026-12-08): হেডারে শুধু আইকন — খুঁজুন / অ্যাপে খুলুন / তথ্য এখানে,
          নিচের বড় কার্ড-ব্যানার আর নেই। সাবটাইটেলে নামের পুনরাবৃত্তি নেই — শুধু "কখন"। */}
      {c ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 2 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'ইনবক্স' : 'Inbox'}
            onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/' as never); }}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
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
              {c.ago ? c.ago : (c.source_label || (bn ? CHANNEL[c.channel]?.bn : CHANNEL[c.channel]?.en) || c.channel)}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'খুঁজুন' : 'Search'}
            onPress={() => { setSearchOpen((v) => !v); if (searchOpen) setChatSearch(''); }}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="magnify" size={22} color={searchOpen ? colors.primary : colors.textSecondary} />
          </Pressable>
          {chatPkg ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'অ্যাপে খুলুন' : 'Open in app'}
              onPress={() => {
                const res = openChat(chatPkg, chatName, '');
                if (res.how === 'none') showSnackbar(bn ? 'এই অ্যাপটি ফোনে খোলা যায়নি' : 'Could not open this app', 'danger');
              }}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <AppIcon name="open-in-new" size={22} color={colors.textSecondary} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'এই মানুষটির তথ্য' : 'About this person'}
            onPress={() => setInfoOpen(true)}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="information-outline" size={22} color={colors.textSecondary} />
          </Pressable>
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
        <View style={{ flex: 1 }}>
          {/* P1-14: the thread is a FlatList (windowed, keyed by message id) — the old
              ScrollView mounted every bubble and re-rendered the whole thread on each
              10s poll. Header/footer content below is unchanged, only relocated. */}
          <FlatList
            ref={listRef}
            data={displayMessages}
            keyExtractor={(m) => m.id}
            onScroll={(e) => {
              const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
              const args = { offsetY: contentOffset.y, contentHeight: contentSize.height, layoutHeight: layoutMeasurement.height };
              nearBottomRef.current = shouldAutoScrollToBottom(args);
              setShowScrollDown(shouldShowScrollDown(args));
            }}
            scrollEventThrottle={16}
            renderItem={({ item: m, index }) => {
              const dayLabel = bnDateBadge(m.created_at, bn);
              const prevDay = index > 0 ? bnDateBadge(displayMessages[index - 1]?.created_at ?? null, bn) : '';
              return (
                <View style={{ gap: 8 }}>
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
                    audioElapsedMs={playingMsgId === m.id ? audioElapsedMs : 0}
                    audioDurationMs={playingMsgId === m.id ? audioDurationMs : null}
                    onLoadMedia={(mid) => void loadMedia(mid)}
                    onToggleAudio={(msgId, mid) => void toggleAudio(msgId, mid)}
                    onReact={sendReaction}
                    onTeachSylheti={async (term, meaning) => {
                      await va.sylhetiSave(term, meaning);
                      showSnackbar(bn ? '✓ ধন্যবাদ! সহকারী নতুন অর্থটি শিখে নিয়েছে' : '✓ Meaning learned', 'success');
                    }}
                    onCopy={(msgText) => {
                      void Clipboard.setStringAsync(msgText).then(() => {
                        showSnackbar(bn ? '✓ বার্তাটি কপি করা হয়েছে' : '✓ Copied', 'success');
                      });
                    }}
                    onRetryApp={fallbacks.includes('app') && chatPkg ? (t) => sendViaOpenApp(t) : undefined}
                    onRetrySms={fallbacks.includes('sms') && smsNumber ? (t) => sendViaSms(t) : undefined}
                    onRetryAuto={fallbacks.includes('auto') && chatPkg ? (t) => sendViaAutoClick(t) : undefined}
                  />
                </View>
              );
            }}
            ListHeaderComponent={(
              <>
          {/* In-Chat Search Bar — হেডারের 🔍 আইকনে খোলে; খুঁজুন/অ্যাপে-খুলুন চিপ আর এখানে নেই। */}
          {searchOpen ? (
            <Field label="" value={chatSearch} onChangeText={setChatSearch} placeholder={bn ? 'এই চ্যাটের ভেতরের কথা খুঁজুন…' : 'Search inside this chat…'} />
          ) : null}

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
                {/* বদলে পাঠানো = শেখার সংকেত — বদলানোর সময়ই সাদা বাংলায় লেখা থাকে। */}
                {isEditingThis ? (
                  <Text style={{ fontSize: 11.5, lineHeight: 17, color: colors.primary, fontWeight: '600' }}>{editedDraftTeachingNote(bn)}</Text>
                ) : null}
                {d.note ? <Text style={{ opacity: 0.75, fontSize: 11.5, color: colors.textPrimary }}>{bn ? 'কারণ: ' : 'Why: '}{d.note}</Text> : null}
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
                        }, editedDraftTeachingNote(bn))}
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
              </>
            )}
            ListEmptyComponent={(
              <Text style={{ textAlign: 'center', color: colors.textMuted, paddingVertical: 20 }}>
                {chatSearch.trim() ? (bn ? 'এই শব্দে কোনো বার্তা মেলেনি।' : 'No matching messages.') : (bn ? 'এখনও কোনো বার্তা নেই।' : 'No messages yet.')}
              </Text>
            )}
            windowSize={10}
            initialNumToRender={20}
            maxToRenderPerBatch={10}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ gap: 10, paddingBottom: 8, flexGrow: 1, justifyContent: 'flex-end' }}
            refreshControl={(
              <RefreshControl
                refreshing={detail.loading && !!detail.data}
                onRefresh={detail.reload}
                colors={[colors.primary]}
                progressBackgroundColor={colors.surface}
                tintColor={colors.primary}
              />
            )}
          />
          {/* নিচে যাওয়ার তীর — উপরে উঠে পুরনো বার্তা পড়লেই দেখায়; চাপলে একদম নিচে (সবশেষ বার্তা)। */}
          {showScrollDown ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'সবশেষ বার্তায় যান' : 'Go to latest message'}
              onPress={() => { nearBottomRef.current = true; setShowScrollDown(false); listRef.current?.scrollToEnd({ animated: true }); }}
              style={{ position: 'absolute', right: 12, bottom: 12, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', elevation: 3, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}
            >
              <AppIcon name="arrow-down" size={22} color={colors.primary} />
            </Pressable>
          ) : null}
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
        </View>
      ) : null}
      {infoOpen && c && pr ? (
        <ChatInfoSheet
          contact={c}
          pr={pr}
          familyAi={familyAi}
          isPrivate={isPrivateChat}
          onClose={() => setInfoOpen(false)}
        >
          {infoBody}
        </ChatInfoSheet>
      ) : null}
    </Page>
  );
}

/**
 * তথ্য-ড্রপডাউন — আগের বড় তথ্য-কার্ড + সুরক্ষা-ব্যানার + তালিকার নিচের তথ্য/নিয়ম
 * কার্ডগুলোর জায়গায়। হেডারের (i) আইকনে খোলে, ডান-উপরে ছোট ড্রপডাউন (⋮ মেনুর মতোই)।
 * ভেতরে: ব্যাজ, মূল কথা, সুরক্ষা-লেখা, ধরন/ইঞ্জিন, "এই মানুষটির কার্ড" বোতাম, আর
 * children-এ আসা সব তথ্য/নিয়ম (নিজে উত্তর, বিভাগ/সম্পর্ক, নিয়ম, ইঞ্জিন, ট্যাগ, মেমোরি)।
 * লেখা কখনো কাটে না — সব Text-এ স্পষ্ট রং ও যথেষ্ট lineHeight আছে।
 */
function ChatInfoSheet({ contact: c, pr, familyAi, isPrivate, onClose, children }: {
  contact: Contact;
  pr: { bn: string; en: string; tone: 'danger' | 'warning' | 'primary' | 'neutral' };
  familyAi: boolean;
  isPrivate: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { bn, colors } = useKit();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const anchor = menuAnchor({ insetsTop: insets.top, screenWidth: width });
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.overlay }} onPress={onClose} accessibilityLabel={bn ? 'বন্ধ' : 'Close'} />
      <View style={{ position: 'absolute', top: anchor.top, right: anchor.right, width: anchor.width, maxHeight: anchor.maxHeight, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <BrandLogo brand={brandFor(c.channel, c.phone)} size={32} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontWeight: '800', fontSize: 14, lineHeight: 19, color: colors.textPrimary }}>{displayName(c)}</Text>
            <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: 11.5, lineHeight: 16 }}>{brandName(brandFor(c.channel, c.phone))} · {c.phone.split(':').slice(-1)[0]}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'বন্ধ' : 'Close'} onPress={onClose} hitSlop={8} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="close" size={20} color={colors.textPrimary} />
          </Pressable>
        </View>
        <ScrollView style={{ maxHeight: anchor.maxHeight - 60 }}>
          <View style={{ gap: 10, padding: 12 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <AppBadge label={bn ? pr.bn : pr.en} tone={pr.tone} />
              {categoryMeta(c.category) ? <AppBadge label={bn ? categoryMeta(c.category)!.bn : categoryMeta(c.category)!.en} tone={categoryMeta(c.category)!.tone} /> : null}
              {c.is_vip ? <AppBadge label="VIP" tone="warning" /> : null}
              {c.is_family && c.category !== 'family' ? <AppBadge label={bn ? 'পরিবার' : 'Family'} tone="success" /> : null}
              {c.is_blocked ? <AppBadge label={bn ? 'ব্লক' : 'Blocked'} tone="danger" /> : null}
              {c.category === 'spam' ? <AppBadge label={bn ? 'স্প্যাম' : 'Spam'} tone="warning" /> : null}
              <AppBadge label={c.mode === 'auto' ? (bn ? 'অটো উত্তর' : 'Auto-reply') : c.mode === 'telegram' ? (bn ? 'Telegram-এ দেখে পাঠানো' : 'Approve in Telegram') : (bn ? 'ম্যানুয়াল উত্তর' : 'Manual reply')} tone={c.mode === 'auto' ? 'primary' : 'neutral'} />
            </View>
            {isPrivate ? (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.primary + '44', backgroundColor: colors.primaryTint }}>
                <View style={{ marginTop: 1 }}>
                  <AppIcon name="shield-lock-outline" size={16} color={colors.primary} />
                </View>
                <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 17, fontWeight: '600', color: colors.textPrimary }}>
                  {c.is_family && familyAi ? (bn ? 'পরিবারের চ্যাটে AI পড়া ও অটো উত্তর চালু আছে (নিয়ম পাতায় “পরিবারের চ্যাটেও AI” চালু)। বন্ধ করতে নিয়ম পাতা থেকে বন্ধ করুন।' : 'AI reading & auto-reply are on for this family chat (“AI in family chats too” is on in Rules).') : (bn ? 'ব্যক্তিগত ও পরিবারের চ্যাট সুরক্ষিত — অটো-উত্তর বন্ধ থাকে, শুধু আপনি চাইলে খসড়া পাবেন।' : 'Private/family chat protected — auto-reply is always off.')}
                </Text>
              </View>
            ) : null}
            {c.need ? <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textPrimary }}>{bn ? '✨ মূল কথা: ' : '✨ Needs: '}{c.need}</Text> : null}
            <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.textSecondary }}>
              {bn ? `উত্তরের ধরন: ${MODE[c.mode]?.bn ?? c.mode} · ইঞ্জিন: ${ENGINE_LABEL[c.engine ?? 'combined'].bn}` : `Reply style: ${MODE[c.mode]?.en ?? c.mode} · Engine: ${ENGINE_LABEL[c.engine ?? 'combined'].en}`}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <AppButton variant="secondary" icon="account-circle-outline" label={bn ? 'এই মানুষটির কার্ড' : 'Profile card'} onPress={() => { onClose(); router.push({ pathname: '/profile', params: { id: c.id } } as never); }} />
              </View>
            </View>
            {children}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
