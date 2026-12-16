import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Image, KeyboardAvoidingView, Linking, Modal, Pressable, RefreshControl, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useSQLiteContext } from 'expo-sqlite';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, Field, IconAction, ToggleRow, useKit, type IconName } from '../src/ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshTime } from '../src/i18n/date-time';
import { fillOwner, num } from '../src/va/bd';
import { localizeMediaText } from '../src/va/mediaText';
import { va, type Contact, type Engine, type Message, type QuickCatalogItem, errTone } from '../src/va/api';
import { useAppActive, useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { BrandLogo, brandFor, brandName } from '../src/va/BrandLogo';
import { brandFromLabel, keepNameBesideLogo } from '../src/va/brandLabel';
import { TagEditor } from '../src/va/TagEditor';
import { ChatTransfer } from '../src/va/ChatTransfer';
import { HistoryImport } from '../src/va/HistoryImport';
import { ContactMemory, SamePersonBanner } from '../src/va/ContactMemory';
import { ChatMenuButton } from '../src/va/ChatMenu';
import { AppIcon } from '../src/ui/AppIcon';
import { CATEGORY, CATEGORY_KEYS, categoryMeta, CHANNEL, MESSAGE_STATUS, MODE, PRIORITY, displayName, initialOf, type PriorityMeta } from '../src/va/labels';
import {
  autoSendInApp,
  callDirect,
  hasReplyBox,
  isAccessibilityEnabled,
  onAudioState,
  openAccessibilitySettings,
  openChat,
  phoneNumberFor,
  getVaVideoView,
  playAudioBase64,
  speakBriefing,
  sendDirectSms,
  startVoiceInput,
  stopAudio,
} from '../modules/va-bridge';
import { mediaRoute } from '../src/va/onDevice';
import { localDraft } from '../src/va/localLlm/draft';
import { editedDraftTeachingNote, teachPayload } from '../src/va/profileCard';
import { dedupeThreadMessages } from '../src/va/chatFreshness';
import { menuAnchor, shouldAutoScrollToBottom, shouldShowScrollDown } from '../src/va/chatScroll';
import { MediaRouteNote } from '../src/va/MediaRouteNote';
import {
  chatMediaKind, extractUrls, isGenericMediaText, linkPreview,
  mediaAvailability, mediaSizeText, mediaUnavailableText, voiceTextParts,
} from '../src/va/chatMedia';

// ভিডিও চালানোর native অংশ — একবারই তৈরি (পুরনো সংস্করণে null, তখন সৎ বার্তা)।
const NativeVideo = getVaVideoView();

const MODES: Contact['mode'][] = ['inherit', 'auto', 'telegram', 'draft', 'notify'];
// Phase 5 (2026-12-08): per-contact engine — who answers this person.
const ENGINES: Engine[] = ['combined', 'ai', 'rules', 'brain', 'telegram'];
const ENGINE_HINT: Record<Engine, { bn: string; en: string }> = {
  combined: { bn: 'সব উপায় মিলিয়ে সবচেয়ে ভালো উত্তরটি দেবে।', en: 'Uses every method together for the best reply.' },
  ai: { bn: 'শুধু সহকারী উত্তর দেবে, না পারলে সৎভাবে জানাবে।', en: 'Only AI answers; if it cannot, it says so honestly.' },
  rules: { bn: 'শুধু আপনার লেখা নিয়মে উত্তর দেবে।', en: 'Only your written rules.' },
  brain: { bn: 'সহকারীর ভেতরে তৈরি সাধারণ উত্তরগুলোই দেবে।', en: 'Only the built-in everyday answers.' },
  telegram: { bn: 'বার্তা আপনার Telegram বটে যাবে, সেখানেই সিদ্ধান্ত নেবেন।', en: 'The message goes to your Telegram bot for your decision.' },
};
const ENGINE_LABEL: Record<Engine, { bn: string; en: string }> = {
  combined: { bn: 'সব মিলিয়ে', en: 'Combined' },
  ai: { bn: 'শুধু সহকারী', en: 'AI only' },
  rules: { bn: 'শুধু আমার নিয়ম', en: 'My rules only' },
  brain: { bn: 'সহকারীর তৈরি উত্তর', en: 'Built-in answers' },
  telegram: { bn: 'টেলিগ্রাম বটে পাঠান', en: 'Send to Telegram bot' },
};
type DraftTone = 'auto' | 'short' | 'warm' | 'formal';
type FallbackMethod = 'app' | 'sms' | 'auto';
type ToolTab = 'tpl' | 'ai' | 'pro';

const FALLBACK_OPTIONS: { key: FallbackMethod; bn: string; en: string }[] = [
  { key: 'app', bn: 'অ্যাপে খুলে পাঠান', en: 'Open in app' },
  { key: 'sms', bn: 'SMS দিয়ে পাঠান', en: 'Send by SMS instead' },
  { key: 'auto', bn: 'ফোন নিজে পাঠিয়ে দেবে', en: 'Phone sends it itself' },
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
  { label: 'কাজের খবর', hint: 'কাজের বর্তমান অবস্থা জানিয়ে আশ্বস্ত করুন' },
  { label: 'ভদ্রভাবে না বলুন', hint: 'এটি সম্ভব নয় তা অত্যন্ত ভদ্রভাবে বুঝিয়ে বলুন' },
];

const BUSINESS_TEMPLATES: { label: string; text: string }[] = [
  { label: 'ঠিকানা ও সময়', text: 'আমাদের ঠিকানা: ABO Enterprise, বিয়ানীবাজার, সিলেট। প্রতিদিন সকাল ৯টা থেকে রাত ৯টা পর্যন্ত খোলা থাকে। আসার আগে বার্তা বা কল করে নিলে ভালো হয়।' },
  { label: 'পেমেন্টের নিয়ম', text: 'আপনি ক্যাশ অন ডেলিভারি, বিকাশ, রকেট অথবা ব্যাংক কার্ডে পেমেন্ট করতে পারবেন। পেমেন্টের পর অনুগ্রহ করে স্ক্রিনশট বা লেনদেনের নম্বরটি এখানে পাঠিয়ে দিন।' },
  { label: 'কাজ তৈরি', text: 'আসসালামু আলাইকুম, আপনার কাজটি সম্পন্ন হয়েছে। আপনি সুবিধামতো সময়ে সংগ্রহ করতে পারেন অথবা ডেলিভারির ঠিকানা জানালে পাঠিয়ে দেব, ইনশাআল্লাহ।' },
  { label: 'একটু পর কল', text: 'আসসালামু আলাইকুম, বিষয়টি নোট করে রেখেছি। একটু ফ্রি হয়েই আপনাকে ফিরতি কল বা বার্তা দিচ্ছি, ইনশাআল্লাহ।' },
];

const PERSONAL_TEMPLATES: { label: string; text: string }[] = [
  { label: 'একটু পর কল দিচ্ছি', text: 'আসসালামু আলাইকুম, এখন একটু ব্যস্ত আছি। ফ্রি হয়েই একটু পর কল দিচ্ছি, ইনশাআল্লাহ।' },
  { label: 'বাসায় এসে কথা বলব', text: 'ঠিক আছে, বাসায় এসে সরাসরি কথা বলব ইনশাআল্লাহ।' },
  { label: 'টাকার বিষয়টা দেখছি', text: 'টাকার বিষয়টা মনে আছে, একটু সময় দাও — দেখছি এবং দ্রুত জানাচ্ছি।' },
  { label: 'দোয়া করবেন', text: 'আলহামদুলিল্লাহ ভালো আছি, দোয়া করবেন। ফ্রি হয়েই কথা বলব।' },
];

const REACTION_EMOJIS = ['👍', '❤️', '✅', '🤲'] as const;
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
  const shown = displayName(c);
  return shown === '—' ? '' : shown;
}

/** Message ticks: clock = waiting, one tick = sent, two ticks = delivered, blue = read, alert = failed. */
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

/** সহকারীর পাঠানো উত্তরে 👍/👎 — ব্রেইন এ থেকে শেখে (👍 ভালো উদাহরণ, 👎 আর এভাবে লিখবে না)। */
function Verdict({ m }: { m: Message }) {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [v, setV] = useState<number | null>(m.feedback ?? null);
  const [busy, setBusy] = useState(false);
  const give = async (good: boolean) => {
    if (busy || v === (good ? 1 : -1)) return;
    setBusy(true);
    try {
      const r = await va.messageFeedback(m.id, good);
      setV(r.feedback);
      showSnackbar(bn ? (good ? 'ধন্যবাদ — এভাবেই লিখবে' : 'বুঝেছি — এভাবে আর লিখবে না') : (good ? 'Thanks — noted' : 'Got it — will avoid this'), 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusy(false);
    }
  };
  const chip = (good: boolean) => {
    const on = v === (good ? 1 : -1);
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={bn ? (good ? 'ভালো উত্তর' : 'ভালো হয়নি') : (good ? 'Good reply' : 'Bad reply')}
        onPress={() => void give(good)} hitSlop={8}
        style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, borderWidth: 1, borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.primary + '22' : 'transparent', opacity: busy ? 0.5 : 1 }}>
        <AppIcon name={good ? (on ? 'thumb-up' : 'thumb-up-outline') : (on ? 'thumb-down' : 'thumb-down-outline')} size={14} color={on ? colors.primary : colors.textMuted} />
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginTop: 4 }}>
      <Text style={{ fontSize: 10.5, color: colors.textMuted }}>{bn ? 'সহকারীর উত্তর কেমন?' : 'How was this reply?'}</Text>
      {chip(true)}
      {chip(false)}
    </View>
  );
}

function Bubble({
  m,
  isWhatsApp,
  media,
  mediaError,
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
  /** মিডিয়া আনার শেষ ব্যর্থতার কারণ — থাকলে ভুয়া play নয়, সৎ অবস্থা + আবার চেষ্টা। */
  mediaError?: string | null;
  loadingMedia?: boolean;
  playingAudio?: boolean;
  /** Milliseconds played so far for this bubble (local timer — the native side only reports playing/stopped). */
  audioElapsedMs?: number;
  /** Full voice length in ms when known (server voice_duration_sec, else the player's own durationMs). */
  audioDurationMs?: number | null;
  onLoadMedia?: (mediaId: string, force?: boolean) => Promise<LoadedMedia | null>;
  onToggleAudio?: (msgId: string, mediaId: string) => void;
  onReact?: (waId: string, emoji: string) => void;
  onTeachSylheti?: (term: string, meaning: string) => Promise<void>;
  onCopy?: (msgText: string) => void;
  onRetryApp?: (msgText: string) => void;
  onRetrySms?: (msgText: string) => void;
  onRetryAuto?: (msgText: string) => void;
}) {
  const { colors, accents, bn, language } = useKit();
  const [showReact, setShowReact] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [teachOpen, setTeachOpen] = useState(false);
  const [teachTerm, setTeachTerm] = useState('');
  const [teachMeaning, setTeachMeaning] = useState('');
  const [savingTeach, setSavingTeach] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoBroken, setPhotoBroken] = useState(false);
  const [videoUri, setVideoUri] = useState<string | null>(null);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoBroken, setVideoBroken] = useState(false);
  const [openingDoc, setOpeningDoc] = useState(false);

  const mine = m.direction === 'out';
  const isDraft = mine && m.status === 'draft';
  const st = MESSAGE_STATUS[m.status] ?? { bn: String(m.status ?? ''), en: String(m.status ?? '') };
  // P0-7: a sealed body/transcript the server could not open is an explanation chip, never the raw placeholder.
  const rawText = m.kind === 'audio'
    ? (m.transcript || m.body || (m.media_id ? (bn ? 'ভয়েস বার্তা' : 'Voice message') : (bn ? 'ভয়েস বার্তা — মূলটি হোয়াটসঅ্যাপে আছে' : 'Voice message')))
    : (m.body || m.transcript || (m.kind === 'call' ? (bn ? 'হোয়াটসঅ্যাপ কল' : 'WhatsApp call') : (bn ? 'কোনো লেখা নেই' : 'No text')));
  // সার্ভারের ইংরেজি মিডিয়া-সারাংশ ("Sent 2 photos") বাংলায় দেখানো — মালিকের ভাষায়।
  const rawBody = localizeMediaText(rawText, bn);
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
  // ছোট লোগো চেনা গেলে অ্যাপের নাম লেখা হয় না (একই তথ্য, কম লেখা); অচেনা হলে নামই থাকে।
  const srcLabel = m.via || m.source || '';
  const srcBrand = brandFromLabel(srcLabel);
  const srcText = srcBrand && !keepNameBesideLogo(srcBrand) ? '' : srcLabel;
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
    ? (m.transcribe_skipped === 'private'
      ? (bn ? 'পরিবারের কথা গোপন রাখা হয়েছে, তাই লেখা হয়নি — শুনে দেখুন। লেখা চাইলে নিয়ম পাতায় “পরিবারের চ্যাটেও সহকারী” চালু করুন।' : 'Kept private (family), so not written — please listen.')
      : (bn ? 'কথাটা লেখা আকারে পাওয়া যায়নি — শুনে দেখুন।' : 'No written version — please listen.'))
    : '';

  // মিডিয়ার সৎ অবস্থা: আছে/নেই/মেয়াদ শেষ/আনা যায়নি — যা সত্যি শুধু তাই দেখানো হয়।
  const mediaKind = chatMediaKind(m.kind);
  const isMediaMsg = mediaKind !== 'other';
  const avail = mediaAvailability({ mediaId: m.media_id, mediaExpiresAt: m.media_expires_at, loadError: mediaError });
  const voiceParts = voiceTextParts({ transcript: m.transcript, body: m.body });
  const sizeText = mediaSizeText(media?.size ?? m.media_size, bn);

  // ছবি চ্যাটেই দেখা যাবে — bubble পর্দায় এলেই নিজে আনা হয় (একবারই; ব্যর্থ হলে
  // আবার-চেষ্টা বোতাম, নিজে নিজে বারবার চেষ্টা নয়)। ভিডিও/নথি বড় হতে পারে,
  // তাই সেগুলো চাপ দিলেই আনা হয়।
  const autoTriedRef = useRef<string | null>(null);
  useEffect(() => {
    if (mediaKind !== 'image' || avail.state !== 'ready' || !m.media_id || media || loadingMedia) return;
    if (autoTriedRef.current === m.media_id) return;
    autoTriedRef.current = m.media_id;
    void onLoadMedia?.(m.media_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaKind, avail.state, m.media_id, media, loadingMedia]);

  const retryMedia = () => {
    if (!m.media_id) return;
    setPhotoBroken(false);
    setVideoBroken(false);
    autoTriedRef.current = m.media_id;
    void onLoadMedia?.(m.media_id, true);
  };

  const extForMime = (mime: string): string => {
    const sub = (mime.split('/')[1] ?? '').split(';')[0]!.trim().toLowerCase();
    return /^[a-z0-9]{2,5}$/.test(sub) ? sub : 'bin';
  };

  const writeMediaFile = async (entry: LoadedMedia): Promise<string | null> => {
    if (!FileSystem.cacheDirectory) return null;
    const path = `${FileSystem.cacheDirectory}va-media-${m.id}.${extForMime(entry.mime)}`;
    await FileSystem.writeAsStringAsync(path, entry.data_b64, { encoding: FileSystem.EncodingType.Base64 });
    return path;
  };

  const toggleVideo = async () => {
    if (videoUri) { setVideoPlaying((v) => !v); return; }
    if (!m.media_id || !NativeVideo) return;
    const entry = media ?? (await onLoadMedia?.(m.media_id));
    if (!entry) return;
    try {
      const path = await writeMediaFile(entry);
      if (!path) { setVideoBroken(true); return; }
      setVideoBroken(false);
      setVideoUri(path);
      setVideoPlaying(true);
    } catch {
      setVideoBroken(true);
    }
  };

  const openDoc = async () => {
    if (!m.media_id || openingDoc) return;
    setOpeningDoc(true);
    try {
      const entry = media ?? (await onLoadMedia?.(m.media_id));
      if (!entry) return;
      const path = await writeMediaFile(entry);
      if (path && (await Sharing.isAvailableAsync())) {
        await Sharing.shareAsync(path, { mimeType: entry.mime, dialogTitle: bn ? 'নথিটি খুলুন' : 'Open document' });
      }
    } catch {
      // খোলা না গেলে নিচের সৎ অবস্থাই থাকবে; ভুয়া সাফল্য দেখানো হয় না।
    } finally {
      setOpeningDoc(false);
    }
  };

  const bubbleBg = isDraft ? accents.yellow.soft : mine ? colors.primaryTint : colors.surface;
  const bubbleBorder = isDraft ? accents.yellow.border : mine ? colors.primaryTint : colors.border;

  const openUrl = (u: string) => {
    void Linking.openURL(u).catch(() => {});
  };

  return (
    <Pressable
      onLongPress={() => { if (canAct) toggleActions(); }}
      style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '82%', gap: 4 }}
    >
      <View
        style={{
          paddingHorizontal: 14,
          paddingVertical: 12,
          borderRadius: 22,
          borderBottomRightRadius: mine ? 6 : 22,
          borderBottomLeftRadius: mine ? 22 : 6,
          borderWidth: 1,
          shadowColor: colors.primary,
          shadowOpacity: 0.07,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
          elevation: 1,
          borderColor: bubbleBorder,
          backgroundColor: bubbleBg,
          gap: 6,
        }}
      >
        {/* ছবি চ্যাটেই: নিজে আসে, চাপ দিলে বড় করে দেখা যায়। */}
        {mediaKind === 'image' && avail.state === 'ready' ? (
          media && media.mime.startsWith('image/') && !photoBroken ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'ছবিটি বড় করে দেখুন' : 'View photo larger'}
                onPress={() => setPhotoOpen(true)}
              >
                <Image
                  source={{ uri: `data:${media.mime};base64,${media.data_b64}` }}
                  style={{ width: 240, maxWidth: '100%', height: 190, borderRadius: 16, backgroundColor: colors.surfaceMuted }}
                  resizeMode="cover"
                  onError={() => setPhotoBroken(true)}
                />
              </Pressable>
              <Modal visible={photoOpen} transparent animationType="fade" onRequestClose={() => setPhotoOpen(false)}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={bn ? 'বন্ধ করুন' : 'Close'}
                  onPress={() => setPhotoOpen(false)}
                  style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center', padding: 16 }}
                >
                  <Image
                    source={{ uri: `data:${media.mime};base64,${media.data_b64}` }}
                    style={{ width: '100%', height: '82%' }}
                    resizeMode="contain"
                  />
                  <Text style={{ color: '#FFFFFF', fontSize: 13, marginTop: 12 }}>{bn ? 'বন্ধ করতে যেকোনো জায়গায় চাপ দিন' : 'Tap anywhere to close'}</Text>
                </Pressable>
              </Modal>
            </>
          ) : (
            <View style={{ width: 240, maxWidth: '100%', height: 150, borderRadius: 16, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 }}>
              <AppIcon name="image-outline" size={26} color={colors.textMuted} />
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textMuted, textAlign: 'center' }}>
                {photoBroken
                  ? (bn ? 'ছবিটি দেখানো যাচ্ছে না' : 'This photo cannot be shown')
                  : (bn ? 'ছবি আনা হচ্ছে…' : 'Bringing the photo…')}
              </Text>
              {photoBroken ? (
                <Pressable accessibilityRole="button" onPress={retryMedia} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.primary }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>{bn ? 'আবার চেষ্টা করুন' : 'Try again'}</Text>
                </Pressable>
              ) : null}
            </View>
          )
        ) : null}

        {/* ভিডিও চ্যাটেই চলবে: চাপ দিলে আনা হয়, তারপর এখানেই play/pause। */}
        {mediaKind === 'video' && avail.state === 'ready' ? (
          <View style={{ gap: 6 }}>
            {videoUri && NativeVideo && !videoBroken ? (
              <NativeVideo
                uri={videoUri}
                playing={videoPlaying}
                style={{ width: 240, maxWidth: '100%', height: 170, borderRadius: 16, backgroundColor: '#000000', overflow: 'hidden' }}
                onVideoError={() => { setVideoBroken(true); setVideoPlaying(false); }}
                onVideoEnd={() => setVideoPlaying(false)}
              />
            ) : (
              <View style={{ width: 240, maxWidth: '100%', height: 150, borderRadius: 16, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 }}>
                <AppIcon name="video-outline" size={28} color={colors.textMuted} />
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textMuted, textAlign: 'center' }}>
                  {!NativeVideo
                    ? (bn ? 'এই সংস্করণে ভিডিও চালানো যাচ্ছে না — নতুন সংস্করণে চলবে, এখন WhatsApp খুলে দেখুন' : 'Video cannot play in this version — please open WhatsApp')
                    : videoBroken
                      ? (bn ? 'ভিডিওটি চালানো যাচ্ছে না' : 'This video cannot be played')
                      : (bn ? 'ভিডিও বার্তা' : 'Video message')}
                  {sizeText ? ` · ${sizeText}` : ''}
                </Text>
              </View>
            )}
            {NativeVideo ? (
              <Pressable
                accessibilityRole="button"
                disabled={loadingMedia}
                onPress={() => void toggleVideo()}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.primary + '55', backgroundColor: colors.primaryTint, alignSelf: 'flex-start' }}
              >
                <AppIcon name={videoPlaying ? 'pause' : 'play'} size={17} color={colors.primary} />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>
                  {loadingMedia ? (bn ? 'ভিডিও আনা হচ্ছে…' : 'Bringing the video…') : videoPlaying ? (bn ? 'থামান' : 'Pause') : videoUri ? (bn ? 'আবার চালান' : 'Play') : (bn ? 'ভিডিওটি চালান' : 'Play video')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* নথি: চাপ দিলে আনা হয়, তারপর ফোনের নিজের ব্যবস্থায় খোলা যায়। */}
        {mediaKind === 'doc' && avail.state === 'ready' ? (
          <Pressable
            accessibilityRole="button"
            disabled={loadingMedia || openingDoc}
            onPress={() => void openDoc()}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.primary + '55', backgroundColor: colors.primaryTint }}
          >
            <AppIcon name="file-document-outline" size={20} color={colors.primary} />
            <Text style={{ flex: 1, fontSize: 12.5, fontWeight: '800', color: colors.primary }}>
              {loadingMedia || openingDoc ? (bn ? 'নথিটি আনা হচ্ছে…' : 'Bringing the document…') : (bn ? 'নথিটি খুলুন' : 'Open document')}
              {sizeText ? ` · ${sizeText}` : ''}
            </Text>
          </Pressable>
        ) : null}

        {/* ভয়েস চ্যাটেই শোনা যাবে — আসল দৈর্ঘ্য জানা থাকলেই দেখানো হয়, বানানো নয়। */}
        {mediaKind === 'audio' && avail.state === 'ready' && m.media_id ? (
          <View style={{ gap: 5 }}>
            <Pressable
              accessibilityRole="button"
              disabled={loadingMedia}
              onPress={() => onToggleAudio?.(m.id, m.media_id!)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                minHeight: 56,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: playingAudio ? colors.primary : colors.border,
                backgroundColor: playingAudio ? colors.primaryTint : colors.surfaceMuted,
              }}
            >
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: colors.primary,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <AppIcon name={playingAudio ? 'pause' : 'play'} size={20} color={colors.primary.toLowerCase() === '#c8f169' ? '#073B2E' : '#C8F169'} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 26, marginBottom: 2 }}>
                  {Array.from({ length: 22 }, (_, i) => (
                    <View key={i} style={{ flex: 1, height: 6 + ((i * 7) % 18), borderRadius: 999, backgroundColor: voiceProgress > i / 22 ? colors.primary : colors.borderStrong }} />
                  ))}
                </View>
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textPrimary }}>
                  {loadingMedia ? (bn ? 'ভয়েস আনা হচ্ছে…' : 'Bringing the voice…') : playingAudio ? (bn ? 'থামাতে চাপ দিন' : 'Tap to stop') : (bn ? 'শুনতে চাপ দিন' : 'Tap to listen')}
                  {voiceTimeLine ? ` · ${bn ? 'ভয়েস বার্তা' : 'Voice message'} · ${voiceTimeLine}` : ` · ${bn ? 'ভয়েস বার্তা' : 'Voice message'}`}
                </Text>
              </View>
            </Pressable>
            {playingAudio && voiceDurationMs ? (
              <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.surfaceMuted, overflow: 'hidden' }}>
                <View style={{ width: `${Math.round(voiceProgress * 100)}%`, height: 4, borderRadius: 2, backgroundColor: colors.primary }} />
              </View>
            ) : null}
          </View>
        ) : null}

        {/* মিডিয়া নেই/মেয়াদ শেষ/আনা যায়নি — ভুয়া play নয়, সৎ কথা (+ আবার চেষ্টা)। */}
        {isMediaMsg && avail.state !== 'ready' ? (
          <View style={{ gap: 6, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <AppIcon name={kindIcon ?? 'alert-circle-outline'} size={17} color={colors.textMuted} />
              <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.textMuted }}>
                {mediaUnavailableText(mediaKind, avail, bn)}
              </Text>
            </View>
            {avail.state === 'failed' ? (
              <Pressable accessibilityRole="button" disabled={loadingMedia} onPress={retryMedia} style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.primary }}>
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>
                  {loadingMedia ? (bn ? 'আনা হচ্ছে…' : 'Trying…') : (bn ? 'আবার চেষ্টা করুন' : 'Try again')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* ভয়েসের নিচে পুরো কথাটা লেখা আকারে + থাকলে সহজ কথায় সারাংশ। */}
        {mediaKind === 'audio' && !isUnreadable ? (
          voiceParts.transcript ? (
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: colors.textMuted }}>{bn ? 'কথাটা লেখা আকারে' : 'Written version'}</Text>
              <Text style={{ color: colors.textPrimary, fontSize: 15, lineHeight: 23 }}>{voiceParts.transcript}</Text>
              {voiceParts.summary ? (
                <View style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16, backgroundColor: colors.primaryTint, borderWidth: 1, borderColor: colors.primary + '33' }}>
                  <Text style={{ fontSize: 12.5, lineHeight: 19, color: colors.textPrimary }}>
                    <Text style={{ fontWeight: '800' }}>{bn ? 'সহজ কথায়: ' : 'In short: '}</Text>{voiceParts.summary}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : (
            <Text style={{ fontSize: 12, lineHeight: 17, color: colors.textMuted }}>
              {audioTranscriptState || (bn ? 'কথাটা লেখা আকারে পাওয়া যায়নি — শুনে দেখুন।' : 'No written version — please listen.')}
            </Text>
          )
        ) : null}
        {mediaKind === 'audio' && !isUnreadable && voiceParts.transcript ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'লেখাটা ভয়েসে শুনুন' : 'Listen to the written version'}
            onPress={() => { void speakBriefing(voiceParts.transcript.slice(0, 600), false); }}
            style={({ pressed }) => [{
              alignSelf: 'flex-start',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 44,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: colors.primaryTint,
              borderWidth: 1,
              borderColor: colors.primary + '55',
            }, pressed && { opacity: 0.78 }]}
          >
            <AppIcon name="volume-high" size={16} color={colors.primary} />
            <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>{bn ? 'লেখাটা ভয়েসে শুনুন' : 'Listen'}</Text>
          </Pressable>
        ) : null}

        {isUnreadable ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted }}>
            <AppIcon name="lock-outline" size={15} color={colors.textMuted} />
            <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.textMuted }}>
              {bn ? 'এই পুরনো লেখাটি আর খোলা যাচ্ছে না' : 'This old message can no longer be opened'}
            </Text>
          </View>
        ) : mediaKind === 'audio' ? null : (
          // ছবি/ভিডিও/নথির সঙ্গে লেখা থাকলে সেটাই; শুধু "ছবি পাঠানো হয়েছে" জাতীয়
          // সাধারণ কথা হলে নয় — মিডিয়াটা নিজেই উপরে দেখা যাচ্ছে।
          isMediaMsg && isGenericMediaText(mainBody) ? null : (
            <Text style={{ color: colors.textPrimary, fontSize: 15.5, lineHeight: 24 }}>{mainBody}</Text>
          )
        )}

        {/* AI Analysis Box for Image / Video / Doc */}
        {(m.kind === 'image' || m.kind === 'video' || m.kind === 'doc') && m.transcript && m.transcript.trim() !== UNREADABLE_TEXT ? (
          <View style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16, backgroundColor: colors.primaryTint, borderWidth: 1, borderColor: colors.primary + '33' }}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.textPrimary }}>
              {bn ? `সহকারী যা বুঝেছে: ` : 'The assistant understood it: '}{m.transcript}
            </Text>
          </View>
        ) : null}

        {/* 2026-12-16: one line under every incoming message — what the assistant understood (SMS read locally). */}
        {m.direction === 'in' && m.gist && m.gist !== voiceParts.summary && !(m.kind === 'image' || m.kind === 'video' || m.kind === 'doc') ? (
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 14, backgroundColor: colors.primaryTint }}>
            <Text style={{ fontSize: 13 }}>💡</Text>
            <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.textPrimary }}>
              <Text style={{ fontWeight: '800' }}>{bn ? 'সহকারী যা বুঝেছে: ' : 'Understood: '}</Text>{m.gist}
            </Text>
          </View>
        ) : null}

        {/* 2026-12-16: কে / কী চায় / কেন / কার জন্য / কখন / কোথায় / কীভাবে — only what the message really says. */}
        {m.direction === 'in' && m.w5 && Object.keys(m.w5).length > 0 ? (
          <View style={{ gap: 3, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: colors.primary + '33' }}>
            {W5_ROWS.filter(([k]) => m.w5?.[k]).map(([k, bnLabel, enLabel]) => (
              <Text key={k} style={{ fontSize: 12.5, lineHeight: 18, color: colors.textPrimary }}>
                <Text style={{ fontWeight: '800', color: colors.textSecondary }}>{bn ? bnLabel : enLabel}: </Text>{m.w5?.[k]}
              </Text>
            ))}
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
                  <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.textPrimary }} numberOfLines={2}>{linkPreview(u).title}</Text>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.primary }} numberOfLines={1}>{linkPreview(u).host}</Text>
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
                style={{ minHeight: 48, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surfaceMuted, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>
                  {bn ? 'কপি' : 'Copy'}
                </Text>
              </Pressable>
            ) : null}
            {!mine && isWhatsApp && m.wa_id && onReact ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowReact((v) => !v)}
                style={{ minHeight: 48, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surfaceMuted, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>
                  {showReact ? '✕' : (bn ? 'ইমোজি সাড়া' : 'React with emoji')}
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
                style={{ minHeight: 48, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surfaceMuted, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
                  {teachOpen ? (bn ? 'বন্ধ' : 'Close') : (bn ? 'ভুল অর্থ শেখান' : 'Teach meaning')}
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
                style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surfaceMuted, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 16 }}>{em}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {teachOpen && onTeachSylheti ? (
          <View style={{ marginTop: 4, padding: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.primary + '44', backgroundColor: colors.surfaceMuted, gap: 6 }}>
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
            {srcBrand ? <BrandLogo brand={srcBrand} size={14} /> : null}
            <Text style={{ color: colors.textMuted, fontSize: 10.5 }}>{srcText ? `${srcText} · ` : ''}{shortTime}</Text>
          </View>
        ) : null}

        {mine ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 }}>
            {kindIcon ? <AppIcon name={kindIcon} size={13} color={colors.textMuted} /> : null}
            {srcBrand ? <BrandLogo brand={srcBrand} size={14} /> : null}
            <Text style={{ color: m.status === 'failed' ? colors.danger : colors.textMuted, fontSize: 10.5 }}>
              {srcText ? `${srcText} · ` : ''}{shortTime}
              {m.status === 'discarded' && !m.reason?.trim()
                ? ''
                : ` · ${bn ? (m.delivery === 'read' ? 'দেখেছে' : m.delivery === 'delivered' ? 'পৌঁছেছে' : st.bn) : (m.delivery === 'read' ? 'Read' : m.delivery === 'delivered' ? 'Delivered' : st.en)}`}
              {m.tag ? ` · ${m.tag}` : ''}
              {m.stale ? (bn ? ' · পুরোনো খসড়া, নিজে সরানো হয়েছে' : ' · old draft, set aside') : ''}
            </Text>
            <Ticks m={m} />
          </View>
        ) : null}

        {mine && m.status === 'sent' && m.reason && m.reason !== 'owner' && m.delivery !== 'manual' ? <Verdict m={m} /> : null}

        {mine && m.status === 'failed' ? (
          <View style={{ marginTop: 4, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16, backgroundColor: colors.danger + '18', borderWidth: 1, borderColor: colors.danger + '55' }}>
            <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '600', lineHeight: 19 }}>
              {bn
                ? `বার্তাটি পাঠানো যায়নি। কারণ: ${m.error?.trim() && /[\u0980-\u09FF]/.test(m.error) ? m.error.trim() : 'উত্তর দেওয়ার জায়গাটি পাওয়া যায়নি, অথবা ইন্টারনেট ছিল না।'}`
                : `This message could not be sent. Reason: ${m.error?.trim() || 'the reply box was unavailable, or there was no internet.'}`}
            </Text>
          </View>
        ) : null}
      </View>

      {showRetry ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end', marginTop: 2 }}>
          {onRetryApp ? (
            <Pressable accessibilityRole="button" onPress={() => onRetryApp(m.body!)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface }}>
              <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '700' }}>{bn ? 'অ্যাপে খুলে পাঠান' : 'Open in app'}</Text>
            </Pressable>
          ) : null}
          {onRetrySms ? (
            <Pressable accessibilityRole="button" onPress={() => onRetrySms(m.body!)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
              <Text style={{ fontSize: 12, color: colors.textPrimary, fontWeight: '700' }}>{bn ? 'SMS পাঠান' : 'Send SMS'}</Text>
            </Pressable>
          ) : null}
          {onRetryAuto ? (
            <Pressable accessibilityRole="button" onPress={() => onRetryAuto(m.body!)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
              <Text style={{ fontSize: 12, color: colors.textPrimary, fontWeight: '700' }}>{bn ? 'ফোন নিজে পাঠাক' : 'Phone sends it'}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const W5_ROWS: [string, string, string][] = [
  ['who', '👤 কে', 'Who'], ['what', '🎯 কী চায়', 'Wants'], ['why', '❓ কেন', 'Why'], ['for_whom', '🤝 কার জন্য', 'For whom'],
  ['when', '🕐 কখন', 'When'], ['where', '📍 কোথায়', 'Where'], ['how', '🛠 কীভাবে', 'How'],
];

export default function ContactScreen() {
  const { id, info } = useLocalSearchParams<{ id: string; info?: string }>();
  const cid = typeof id === 'string' && id.trim() ? id.trim() : '';
  return <ContactScreenInner key={`${cid}|${info ?? ''}`} id={id} cid={cid} initialInfo={info === '1'} />;
}

function ContactScreenInner({ id, cid, initialInfo }: { id?: string; cid: string; initialInfo: boolean }) {
  const db = useSQLiteContext();
  const { bn, colors, accents } = useKit();
  const { showSnackbar } = useAppFeedback();
  const appActive = useAppActive();
  const detail = useLoad(() => (cid ? va.contact(cid) : Promise.reject(new Error(bn ? 'সঠিক ব্যক্তি পাওয়া যায়নি' : 'Missing contact id'))), `contact:${cid}`, 10000);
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
  const [draftWhyOpen, setDraftWhyOpen] = useState<string | null>(null);
  const [metaWhyOpen, setMetaWhyOpen] = useState(false);
  const [catalogQ, setCatalogQ] = useState('');
  const [catalogItems, setCatalogItems] = useState<QuickCatalogItem[]>([]);
  const [fallbacks, setFallbacks] = useState<FallbackMethod[]>(['app']);
  const [mediaMap, setMediaMap] = useState<Record<string, LoadedMedia>>({});
  const [mediaErrorMap, setMediaErrorMap] = useState<Record<string, string>>({});
  const [loadingMediaIds, setLoadingMediaIds] = useState<Record<string, boolean>>({});
  const mediaInFlightRef = useRef<Record<string, Promise<LoadedMedia | null>>>({});
  const mediaCacheRef = useRef<Record<string, LoadedMedia>>({});
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [audioElapsedMs, setAudioElapsedMs] = useState(0);
  const [audioDurationMs, setAudioDurationMs] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  // চ্যাটের নিচে যাওয়ার তীর + নতুন বার্তায় নিজে নিচে যাওয়া (শুধু আগে থেকেই নিচে থাকলে)।
  const listRef = useRef<FlatList<Message> | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const showScrollDownRef = useRef(false); // scroll events fire constantly; only a real change may re-render
  const nearBottomRef = useRef(true);
  const firstScrollRef = useRef(true);
  // Opening a chat must land on the newest message without the visible "jump": the thread stays
  // invisible for a moment while it settles at the bottom (no animation), then appears in place.
  const [readyCid, setReadyCid] = useState('');
  const threadReady = readyCid !== '' && readyCid === cid;  // another chat id starts hidden again by itself
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCountRef = useRef(0);
  // তথ্য-ড্রপডাউন (আগের বড় কার্ডের জায়গায়) + শেখাও ফর্ম।
  const [infoOpen, setInfoOpen] = useState(initialInfo);
  const [teachFormOpen, setTeachFormOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [teachText, setTeachText] = useState('');
  // ফোনে মডেল ফাইল থাকা মানেই ভয়েস/ছবি ফোনে বোঝা হচ্ছে না। ছোট মডেল
  // যাচাই + shadow মূল্যায়ন পাস করে "ready" হওয়ার কোনো প্রমাণ এই পর্দায়
  // নেই (manifest-ও এখনো blocked), তাই on-phone দাবি কখনো করা হয় না —
  // নোটে সৎভাবে ক্লাউড / ব্যক্তিগত-বন্ধ পথই দেখায়।
  const onDeviceReady = false;
  // appActive is a refresh trigger; isAccessibilityEnabled() takes no argument.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const a11yOn = useMemo(() => isAccessibilityEnabled(), [appActive]);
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
  // Header names the real app ("Facebook", "WhatsApp") — a generic "ফোন অ্যাপ" label gives way
  // to the app the latest incoming message came from (the same name shown under that message).
  const lastInSource = [...(detail.data?.messages ?? [])].reverse().find((m) => m.direction === 'in' && m.source)?.source;
  const contactApp = detail.data?.contact ? (detail.data.contact.source_label || (bn ? CHANNEL[detail.data.contact.channel]?.bn : CHANNEL[detail.data.contact.channel]?.en) || detail.data.contact.channel) : '';
  const chatApp = /^(ফোন অ্যাপ|Phone app)$/i.test(contactApp) && lastInSource ? lastInSource : contactApp;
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
    const n = displayMessages.length;
    const grew = n > lastCountRef.current;
    lastCountRef.current = n;
    // only a really NEW message scrolls smoothly, and only when the owner is already at the bottom
    if (!threadReady || !grew || !nearBottomRef.current || n === 0 || !listRef.current) return;
    listRef.current.scrollToEnd({ animated: true });
  }, [displayMessages.length, threadReady]);

  // A new chat (another id) starts hidden and settles again.
  useEffect(() => {
    firstScrollRef.current = true;
    nearBottomRef.current = true;
    lastCountRef.current = 0;
  }, [cid]);

  // Safety net: the thread always appears, even if no size change arrives (empty chat, slow phone).
  useEffect(() => {
    if (threadReady || !detail.data) return undefined;
    const t = setTimeout(() => setReadyCid(cid), (detail.data.messages ?? []).length ? 900 : 0);
    return () => clearTimeout(t);
  }, [threadReady, detail.data, cid]);

  useEffect(() => () => { if (settleTimerRef.current) clearTimeout(settleTimerRef.current); }, []);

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
      let r: Awaited<ReturnType<typeof va.suggest>>;
      try {
        r = await va.suggest(c.id, { instruction, tone, avoid: nextAvoid, variant: nextVariant });
      } catch (e) {
        // ইন্টারনেট/সার্ভার না পেলে ফোনের ছোট AI (বসানো থাকলে) খসড়া লেখে — ফোনের ভেতরেই, কিছু বাইরে যায় না।
        const lastIn = [...(detail.data?.messages ?? [])].reverse().find((m) => m.direction === 'in');
        const local = await localDraft(db, {
          name: c.name || '', lastMessage: (lastIn?.transcript || lastIn?.body || '').trim(), instruction,
        }).catch(() => null);
        if (!local) throw e;
        r = { text: local, source: 'ai', note: bn ? 'ইন্টারনেট ছিল না — ফোনের নিজের সহকারী লিখেছে, পাঠানোর আগে দেখে নিন' : 'Offline — drafted by the on-phone small AI' } as Awaited<ReturnType<typeof va.suggest>>;
      }
      const draft = (r.text ?? r.reply ?? '').trim();
      if (draft) {
        setText(draft);
        setDraftAvoid(nextAvoid);
        setDraftVariant(nextVariant);
        setDraftMeta({ pattern: r.pattern ?? '', source: r.source ?? 'ai', tone: r.tone ?? tone, note: r.note, warning: r.warning });
        setToolsOpen(false);
      }
      if (r.warning) showSnackbar(r.warning, 'info');
      else if (draft) showSnackbar(bn ? 'খসড়া লেখা হয়েছে — পছন্দ না হলে “আরেকটি লিখুন” চাপুন' : 'Draft ready', 'success');
    });
  };

  const loadCatalog = async (q: string) => {
    setCatalogQ(q);
    try { setCatalogItems(await va.catalogQuick(q.trim(), 10)); }
    catch { /* ignore */ }
  };

  const loadMedia = (mediaId: string, force = false): Promise<LoadedMedia | null> => {
    if (!force && mediaCacheRef.current[mediaId]) return Promise.resolve(mediaCacheRef.current[mediaId]);
    const flying = mediaInFlightRef.current[mediaId];
    if (flying) return flying;
    setLoadingMediaIds((prev) => ({ ...prev, [mediaId]: true }));
    const job = (async (): Promise<LoadedMedia | null> => {
      try {
        const r = await va.coexMedia(mediaId);
        const entry: LoadedMedia = { mime: r.mime, data_b64: r.data_b64, size: r.size };
        mediaCacheRef.current[mediaId] = entry;
        setMediaMap((prev) => ({ ...prev, [mediaId]: entry }));
        setMediaErrorMap((prev) => {
          if (!(mediaId in prev)) return prev;
          const next = { ...prev };
          delete next[mediaId];
          return next;
        });
        return entry;
      } catch (e) {
        // ব্যর্থতাটা bubble-এই সৎভাবে দেখা যাবে (আবার চেষ্টাসহ) — শুধু ক্ষণিকের বার্তা নয়।
        const reason = e instanceof Error && e.message ? e.message : (bn ? 'ছবি-ভিডিও আনা যায়নি' : 'Could not bring the photo/video');
        setMediaErrorMap((prev) => ({ ...prev, [mediaId]: reason }));
        return null;
      } finally {
        delete mediaInFlightRef.current[mediaId];
        setLoadingMediaIds((prev) => {
          const next = { ...prev };
          delete next[mediaId];
          return next;
        });
      }
    })();
    mediaInFlightRef.current[mediaId] = job;
    return job;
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
    }, bn ? 'বাংলা ভয়েস বার্তা হোয়াটসঅ্যাপে পাঠানো হয়েছে' : 'Bangla voice message sent');
  };

  const sendReaction = (waId: string, emoji: string) => {
    if (!c || !isWhatsApp || busy) return;
    void act(() => va.coexReact(c.id, waId, emoji), bn ? `ইমোজি সাড়া পাঠানো হয়েছে ${emoji}` : `Reacted ${emoji}`);
  };

  const sendViaOpenApp = (msgText: string, clearAfter = false) => {
    if (!c || !chatPkg || !msgText.trim() || busy) return;
    const res = openChat(chatPkg, chatName, msgText.trim());
    if (res.how === 'none') {
      showSnackbar(bn ? 'এই অ্যাপটি ফোনে খোলা যায়নি।' : 'Could not open this app on the phone.', 'danger');
      return;
    }
    if (clearAfter) clearComposer();
    void va.sentByHand(c.id, msgText.trim()).then(() => detail.reload()).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'উত্তরটি লিখে রাখা যায়নি।' : 'The reply could not be recorded.'), errTone(e)));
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
    void act(() => va.sentByHand(c.id, `[SMS] ${msgText.trim()}`), bn ? `SMS পাঠানো হয়েছে (${res.number ?? target})` : `SMS sent`);
  };

  const sendViaAutoClick = (msgText: string, clearAfter = false) => {
    if (!c || !chatPkg || !msgText.trim() || busy) return;
    if (!isAccessibilityEnabled()) {
      // সেটিংস নিজে থেকে খুলে দেওয়া হয় না — মালিক "পাঠান" চেপেছেন, সেটিংসে যেতে চাননি।
      // নিচের তথ্য-পাতার "অ্যাক্সেসিবিলিটি সেটিংস খুলুন" বোতামে চাপলে তবেই খুলবে।
      showSnackbar(bn ? 'ফোন নিজে পাঠাতে হলে আগে ফোনের সাহায্য সেটিংসে “সুমনের ভার্চুয়াল সহকারী” চালু করুন — নিচের তথ্য-পাতায় বোতাম আছে।' : 'Turn on “Sumon’s Virtual Assistant” in phone help settings first — the button is in the info sheet below.', 'info');
      return;
    }
    const res = autoSendInApp(chatPkg, chatName, msgText.trim());
    if (res.armed) {
      if (clearAfter) clearComposer();
      void va.sentByHand(c.id, msgText.trim()).then(() => detail.reload()).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'উত্তরটি লিখে রাখা যায়নি।' : 'The reply could not be recorded.'), errTone(e)));
      showSnackbar(bn ? 'চ্যাট খোলা হয়েছে, ফোন নিজে পাঠিয়ে দেবে।' : 'Chat opened; the phone will send it itself.', 'success');
    } else if (res.how !== 'none') {
      if (clearAfter) clearComposer();
      showSnackbar(bn ? 'খসড়া তৈরি, চ্যাট খুলে পাঠান — সরাসরি নিজে পাঠানো করা যায়নি।' : 'Draft ready — open the chat to send.', 'info');
    } else {
      showSnackbar(bn ? 'খসড়া তৈরি, চ্যাট খুলে পাঠান — এই অ্যাপে সরাসরি নিজে পাঠানো সম্ভব হয়নি।' : 'Draft ready — open the chat to send.', 'info');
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
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <AppButton variant="secondary" icon="magnify" label={bn ? 'বার্তা খুঁজুন' : 'Search messages'} onPress={() => { setInfoOpen(false); setSearchOpen(true); }} />
            </View>
            {chatPkg ? (
              <View style={{ flex: 1 }}>
                <AppButton variant="secondary" icon="open-in-new" label={bn ? 'অ্যাপে খুলুন' : 'Open in app'} onPress={() => {
                  const res = openChat(chatPkg, chatName, '');
                  if (res.how === 'none') showSnackbar(bn ? 'এই অ্যাপটি ফোনে খোলা যায়নি।' : 'Could not open this app on the phone.', 'danger');
                }} />
              </View>
            ) : null}
          </View>
          <Card>
            <Text style={{ fontSize: 14, lineHeight: 20, marginBottom: 8, color: colors.textSecondary }}>{bn ? 'অন্য অ্যাপে নিজে উত্তর দিয়ে থাকলে এখানে চাপুন। সহকারী তখন আর উত্তর দেবে না।' : 'If you already answered in the other app, tap here and the assistant will stay quiet.'}</Text>
            <AppButton variant="secondary" icon="check-circle-outline" label={bn ? 'আমি নিজে উত্তর দিয়েছি' : 'I answered myself'} loading={busy}
              onPress={() => void act(() => va.sentByHand(c.id, text.trim() || (bn ? '(নিজে উত্তর দিয়েছি)' : '(I answered myself)')), bn ? 'লিখে রাখা হয়েছে। সহকারী কিছুক্ষণ চুপ থাকবে।' : 'Noted. The assistant will stay quiet for a while.')} />
          </Card>

            <Card icon="account-group-outline" title={bn ? 'ভাগ ও সম্পর্ক' : 'Group and relationship'}>
              <Text style={{ fontSize: 14, lineHeight: 20, marginBottom: 6, color: colors.textSecondary }}>{categoryMeta(c.category) ? (bn ? categoryMeta(c.category)!.hintBn : categoryMeta(c.category)!.hintEn) : (bn ? 'সহকারী বার্তা পড়ে নিজে ঠিক করবে। আপনি বদলাতে পারেন।' : 'You can change this anytime.')}</Text>
              <ChipGroup<(typeof CATEGORY_KEYS)[number]> options={CATEGORY_KEYS} value={c.category} labelOf={(k) => (bn ? CATEGORY[k].bn : CATEGORY[k].en)} onChange={(k) => { if (k) void act(() => va.patchContact(c.id, { category: k }), bn ? 'ভাগ সংরক্ষণ হয়েছে' : 'Saved'); }} />
              <View style={{ marginTop: 10 }}>
                <ChipGroup<string>
                  label={bn ? 'সম্পর্ক' : 'Relationship'}
                  options={[
                    // Restoration phase 3 (ABO good era, 2026-12-03): the assistant addresses each person by this relation
                    // ("ভাবি", "আম্মা", "চাচা", "তুমি" to a younger brother) and tells the owner who it is.
                    'স্ত্রী', 'আম্মা', 'আব্বা', 'ছোট ভাই', 'ছোট বোন', 'বড় ভাই', 'বড় বোন',
                    'চাচা', 'চাচি', 'ফুফু', 'মামা', 'মামি', 'খালা', 'খালু', 'নানা', 'নানি', 'দাদা', 'দাদি',
                    'শ্বশুর', 'শাশুড়ি', 'শালা', 'দুলাভাই', 'চাচাতো ভাই', 'মামাতো ভাই', 'খালাতো ভাই', 'ভাতিজা', 'ভাগ্নে',
                    'বন্ধু', 'প্রতিবেশী', 'হুজুর', 'অংশীদার', 'কর্মচারী', 'ড্রাইভার', 'ভাড়াটিয়া',
                    'পরিবার', 'গুরুজন', 'ক্লায়েন্ট', 'অফিস', 'অচেনা',
                  ]}
                  value={c.relation ?? ''}
                  labelOf={(r) => r}
                  onChange={(r) => { if (r) void act(() => va.patchContact(c.id, { relation: r }), bn ? `সম্পর্ক সংরক্ষণ হয়েছে: ${r}` : 'Relationship saved'); }}
                />
              </View>
            </Card>

            <Card icon="tune-variant" title={bn ? 'এই ব্যক্তির নিয়ম' : 'Rules for this person'}>
              <ToggleRow icon="account-heart-outline" label={bn ? 'পরিবার' : 'Family'} hint={familyAi ? (bn ? 'পরিবারের চ্যাটেও সহকারী উত্তর দিতে পারবে, কারণ নিয়মে তা চালু আছে।' : 'The assistant may reply in family chats too, as allowed in Rules.') : (bn ? 'পরিবারের বার্তায় সহকারী নিজে উত্তর দেবে না, শুধু আপনাকে জানাবে।' : 'Family messages are never answered automatically; you are only notified.')}
                value={c.is_family} onChange={(v) => void act(() => va.patchContact(c.id, { is_family: v }))} />
              <ToggleRow icon="star-outline" label={bn ? 'গুরুত্বপূর্ণ' : 'Important'} value={c.is_vip} onChange={(v) => void act(() => va.patchContact(c.id, { is_vip: v }))} />
              <ToggleRow icon="block-helper" label={bn ? 'ব্লক' : 'Block'} value={c.is_blocked} onChange={(v) => void act(() => va.patchContact(c.id, { is_blocked: v }))} />
              <ChipGroup<Contact['mode']> label={bn ? 'উত্তরের ধরন' : 'Reply style'} options={MODES} value={c.mode} labelOf={(m) => (bn ? MODE[m]?.bn : MODE[m]?.en) ?? m}
                hint={bn ? 'কীভাবে উত্তর যাবে, তা বেছে নিন।' : 'Choose how replies are sent.'}
                onChange={(m) => { if (m) void act(() => va.patchContact(c.id, { mode: m })); }} />
              {/* ইঞ্জিন বাছাই — আগে বড় তথ্য-কার্ডে ছিল, এখন এখানে (নিয়মের ভেতর)। */}
              <ChipGroup<Engine>
                label={bn ? 'কে উত্তর দেবে' : 'Who answers'}
                options={ENGINES}
                value={c.engine ?? 'combined'}
                labelOf={(e) => (bn ? ENGINE_LABEL[e].bn : ENGINE_LABEL[e].en)}
                hint={bn ? ENGINE_HINT[(c.engine ?? 'combined')].bn : ENGINE_HINT[(c.engine ?? 'combined')].en}
                onChange={(e) => {
                  if (!e || busy) return;
                  void act(
                    () => va.patchContact(c.id, { engine: e }),
                    bn ? `উত্তর দেবে: ${ENGINE_LABEL[e].bn}` : `Answers: ${ENGINE_LABEL[e].en}`,
                  );
                }}
              />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                {c.state !== 'owner' ? <AppButton variant="secondary" label={bn ? 'আমি নিজে দেখব' : "I'll handle it"} onPress={() => void act(() => va.patchContact(c.id, { state: 'owner' }))} /> : null}
                {c.state !== 'done' ? <AppButton variant="secondary" label={bn ? 'শেষ হিসেবে রাখুন' : 'Mark done'} onPress={() => void act(() => va.patchContact(c.id, { state: 'done' }))} /> : null}
                {c.state !== 'assistant' ? <AppButton variant="secondary" label={bn ? 'আবার সহকারীকে দিন' : 'Hand back to assistant'} onPress={() => void act(() => va.patchContact(c.id, { state: 'assistant' }))} /> : null}
              </View>
              <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'বার্তা না গেলে অন্য উপায়' : 'If a message cannot go'}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {FALLBACK_OPTIONS.map((opt) => {
                    const on = fallbacks.includes(opt.key);
                    return (
                      <Pressable key={opt.key} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => toggleFallback(opt.key)}
                        style={{ minHeight: 48, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.primaryTint : colors.surface, justifyContent: 'center' }}>
                        <Text style={{ fontSize: 13.5, fontWeight: on ? '700' : '500', color: on ? colors.primary : colors.textPrimary }}>{on ? '✓ ' : ''}{bn ? opt.bn : opt.en}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {fallbacks.includes('auto') && !a11yOn ? (
                  <View style={{ marginTop: 4 }}>
                    <AppButton variant="secondary" icon="cog-outline" label={bn ? 'এই অ্যাপের নিজে উত্তর পাঠানোর সুইচের পাতা খুলুন' : 'Open this app’s switch page (Accessibility)'} onPress={() => { if (!openAccessibilitySettings()) showSnackbar(bn ? 'সুইচের পাতা খোলা যায়নি — ফোনের সেটিংস → “Accessibility” লেখা জায়গায় গিয়ে “সুমনের সহকারী (অটো-পাঠানো)” চালু করুন' : 'Could not open the switch page — go to Settings → Accessibility and turn on this app', 'danger'); }} />
                  </View>
                ) : null}
              </View>
            </Card>
            <Card icon="account-outline" title={bn ? 'অন্য নাম বা ডাকনাম' : 'Other names'}>
              <Text style={{ fontSize: 14, lineHeight: 20, marginBottom: 6, color: colors.textSecondary }}>{bn ? 'এই ব্যক্তিকে আর যে নামে চেনেন, কমা দিয়ে লিখুন।' : 'Other names you know this person by, separated by commas.'}</Text>
              <Field label="" value={aliasText ?? (aliases.data?.aliases ?? []).join(', ')} onChangeText={setAliasText} placeholder={bn ? 'যেমন: রহিম, বড় ভাই' : 'e.g. Rahim'} />
              <View style={{ marginTop: 8 }}>
                <AppButton variant="secondary" label={bn ? 'সংরক্ষণ করুন' : 'Save'} disabled={aliasText === null}
                  onPress={() => void act(async () => { await va.setAliases(c.id, (aliasText ?? '').split(',').map((x) => x.trim()).filter(Boolean)); setAliasText(null); await aliases.reload(); }, bn ? 'সংরক্ষণ হয়েছে' : 'Saved')} />
              </View>
            </Card>
            <ContactMemory contactId={c.id} />
            <TagEditor tags={c.tags ?? []} onSave={(tags) => act(() => va.patchContact(c.id, { tags }))} />
            <ChatTransfer contactId={c.id} isPrivate={isPrivateChat} onLearned={() => void detail.reload()} />
            <HistoryImport contactId={c.id} isPrivate={isPrivateChat} />
    </>
  ) : null;


  // খসড়া কার্ড — বার্তার তালিকার মাথায় নয়, লেখার বাক্সের ঠিক উপরে ছোট গোছানো
  // কার্ডে। কারণ ভাঁজ করা থাকে; চাপলেই খোলে। পুরনো খসড়ায় {owner} থাকলেও
  // দেখানো/শোনা/বদলানোর লেখায় আসল নামই থাকে।
  const draftCards = drafts.map((d) => {
    const isEditingThis = editingDraft?.id === d.id;
    const shownBody = fillOwner(d.body ?? '', ac?.owner_name, { assistant: ac?.assistant_name, replyBy: ac?.reply_by, bn });
    const whyOpen = draftWhyOpen === d.id;
    const smallBtn = (primary: boolean) => ({
      flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 5,
      minHeight: 48, paddingHorizontal: 13, borderRadius: 999,
      backgroundColor: primary ? colors.primary : colors.surface,
      borderWidth: 1, borderColor: primary ? colors.primary : colors.border,
      opacity: busy ? 0.55 : 1,
    });
    return (
      <View key={d.id} style={{ padding: 10, borderRadius: 20, backgroundColor: accents.yellow.soft, gap: 6 }}>
        <Text numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, fontWeight: '800', color: accents.yellow.on }}>
          {bn ? 'সহকারীর তৈরি উত্তর — পাঠানোর আগে দেখুন' : 'Reply the assistant prepared — check before sending'}
        </Text>
        {isEditingThis ? (
          <>
            <Field label="" value={editingDraft.text} onChangeText={(v) => setEditingDraft({ id: d.id, text: v })} multiline />
            <Text style={{ fontSize: 11.5, lineHeight: 17, color: colors.primary, fontWeight: '600' }}>{editedDraftTeachingNote(bn)}</Text>
          </>
        ) : (
          <ScrollView style={{ maxHeight: 132 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
            <Text style={{ fontSize: 14, lineHeight: 21, color: colors.textPrimary }}>{shownBody}</Text>
          </ScrollView>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 4 }}>
            {DRAFT_TONES.map((t) => (
              <Pressable
                key={t.key}
                accessibilityRole="button"
                accessibilityState={{ selected: draftMeta?.tone === t.key }}
                disabled={busy}
                onPress={() => writeDraft({ tone: t.key })}
                style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 999, backgroundColor: draftMeta?.tone === t.key ? colors.primary : colors.surface }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: draftMeta?.tone === t.key ? colors.onPrimary : colors.textPrimary }}>
                  {bn ? t.bn : t.en}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
        {d.note ? (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: whyOpen }}
              onPress={() => setDraftWhyOpen(whyOpen ? null : d.id)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, alignSelf: 'flex-start', paddingRight: 8 }}
            >
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textSecondary }}>{bn ? 'কেন এই উত্তর' : 'Why this reply'}</Text>
              <AppIcon name={whyOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
            </Pressable>
            {whyOpen ? <Text style={{ fontSize: 12.5, lineHeight: 19, color: colors.textSecondary }}>{d.note}</Text> : null}
          </View>
        ) : null}
        {isEditingThis ? (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              disabled={busy || !editingDraft.text.trim()}
              onPress={() => void act(async () => {
                await va.approve(d.id, editingDraft.text.trim());
                setEditingDraft(null);
              }, editedDraftTeachingNote(bn))}
              style={{ ...smallBtn(true), flex: 1 }}
            >
              <AppIcon name="send" size={15} color={colors.onPrimary} />
              <Text style={{ fontSize: 13, fontWeight: '800', color: colors.onPrimary }}>{bn ? 'বদলে পাঠান' : 'Save & Send'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setEditingDraft(null)} style={smallBtn(false)}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'বাতিল' : 'Cancel'}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void act(() => va.approve(d.id), bn ? 'খসড়া উত্তর পাঠানো হয়েছে' : 'Draft sent')}
              style={{ ...smallBtn(true), flex: 1, minWidth: 120 }}
            >
              <AppIcon name="send" size={15} color={colors.onPrimary} />
              <Text style={{ fontSize: 13, fontWeight: '800', color: colors.onPrimary }}>{bn ? 'ঠিক আছে, পাঠান' : 'Looks good, send'}</Text>
            </Pressable>
            {shownBody.trim() ? (
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void speakBriefing(shownBody.trim().slice(0, 600), false); }} style={smallBtn(false)}>
                <AppIcon name="volume-high" size={15} color={colors.primary} />
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'শুনুন' : 'Listen'}</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setEditingDraft({ id: d.id, text: shownBody })} style={smallBtn(false)}>
              <AppIcon name="pencil-outline" size={15} color={colors.primary} />
              <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'বদলান' : 'Edit'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setDiscardId(d.id)} style={smallBtn(false)}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'ফেলুন' : 'Discard'}</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  });

  return (
    <Page
      title={c ? displayName(c) : (bn ? 'চ্যাট' : 'Chat')}
      subtitle={c ? [c.source_label || (bn ? CHANNEL[c.channel]?.bn : CHANNEL[c.channel]?.en) || c.channel, c.ago].filter(Boolean).join(' · ') : undefined}
      hideHeader
      scroll={false}
      // চ্যাটে নিচের ন্যাভ বার নেই — ডিফল্ট ~৯৬px ফাঁকা জায়গা (Page-এর compactNavHeight)
      // এখানে বসে যেত। ৮px-ই যথেষ্ট; বাকি ফাঁকা জায়গাটাই স্ক্রিনশটের "খালি জায়গা" ছিল।
      bottomPadding={8}
      onRefresh={detail.reload}
      refreshing={detail.loading && !!detail.data}
      footer={c ? (
        <View style={{ gap: 6 }}>
          {draftCards}
          {/* UX 2026-12-16 (owner: "বড় লেখার জায়গায় আইকন"): one round ✨ button opens the six helpers
              (তৈরি উত্তর, দাম, ভয়েস উত্তর, সহকারী লেখক, শেখাও, কথা বলুন) as one row of icons; the small
              note beside it still says where a voice goes — nothing removed, one row saved. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'সহকারীর সাহায্য' : 'Assistant help'}
              accessibilityState={{ expanded: helpOpen }}
              onPress={() => setHelpOpen((v) => !v)}
              hitSlop={4}
              style={({ pressed }) => [{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.primary, backgroundColor: helpOpen ? colors.primary : colors.primaryTint }, pressed && { opacity: 0.7 }]}
            >
              <AppIcon name={helpOpen ? 'close' : 'auto-fix'} size={20} color={helpOpen ? colors.onPrimary : colors.primary} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <MediaRouteNote kind="voice" route={mediaRoute({ kind: 'voice', onDeviceReady, isPrivate: isPrivateChat, familyAiOn: familyAi })} />
            </View>
          </View>
          {helpOpen ? <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {([
              {
                key: 'tpl', icon: 'message-text-outline' as const, label: bn ? 'তৈরি উত্তর' : 'Ready replies', active: toolsOpen && toolTab === 'tpl', filled: false,
                onPress: () => {
                  const next = !(toolsOpen && toolTab === 'tpl');
                  setToolTab('tpl');
                  setToolsOpen(next);
                },
              },
              {
                key: 'pro', icon: 'tag-outline' as const, label: bn ? 'দাম' : 'Price', active: toolsOpen && toolTab === 'pro', filled: false,
                onPress: () => {
                  setToolTab('pro');
                  setToolsOpen(true);
                  if (catalogItems.length === 0) void loadCatalog('');
                },
              },
              {
                key: 'voice', icon: 'volume-high' as const, label: bn ? 'ভয়েস' : 'Voice', active: false, filled: false,
                onPress: () => {
                  if (isWhatsApp && text.trim()) sendVoiceNote();
                  else if (text.trim()) void speakBriefing(text.trim().slice(0, 600), false);
                  else router.push('/f0?voice=1' as never);
                },
              },
              {
                key: 'ai', icon: draftMeta ? 'refresh' as const : 'auto-fix' as const,
                label: draftMeta ? (bn ? 'আরেকটি' : 'Another') : (bn ? 'লিখে দিক' : 'AI write'),
                active: false, filled: false,
                onPress: () => writeDraft(draftMeta ? { another: true } : undefined),
              },
              {
                key: 'teach', icon: 'school-outline' as const, label: bn ? 'শেখাও' : 'Teach', active: teachFormOpen, filled: false,
                onPress: () => setTeachFormOpen((v) => !v),
              },
              {
                key: 'talk', icon: 'microphone-outline' as const, label: bn ? 'কথা বলুন' : 'Talk', active: false, filled: true,
                onPress: () => router.push('/f0?voice=1' as never),
              },
            ]).map((b) => (
              <IconAction key={b.key} icon={b.icon} label={b.label} hint={b.label} active={b.active || b.filled}
                disabled={busy && b.key !== 'talk'} onPress={b.onPress} />
            ))}
          </View> : null}

          {teachFormOpen ? (
            <View style={{ padding: 14, borderRadius: 24, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}>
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
                      void act(() => va.teachAdd(payload.body), bn ? 'শেখানো হয়েছে — সহকারী এই মানুষকে এভাবেই মনে রাখবে' : 'Learned');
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
            <View style={{ padding: 14, borderRadius: 24, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {([
                  ['tpl', bn ? 'তৈরি উত্তর' : 'Ready replies'],
                  ['ai', bn ? 'সহকারী লেখক' : 'AI Writer'],
                  ...(!c.is_family ? [['pro', bn ? 'পণ্যের দাম' : 'Prices']] : []),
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
                        minHeight: 48,
                        justifyContent: 'center',
                        paddingVertical: 10,
                        paddingHorizontal: 8,
                        borderRadius: 999,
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
                      style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary }}>{qt.label}</Text>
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
                      style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: colors.primary + '55', backgroundColor: colors.primaryTint }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '700', color: colors.primary }}>{qp.label}</Text>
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
                          showSnackbar(bn ? `লেখার বাক্সে বসানো হয়েছে: ${it.name}` : `Placed in the writing box: ${it.name}`, 'success');
                        }}
                        style={{ minHeight: 48, justifyContent: 'center', padding: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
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
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 4, alignItems: 'center' }}>
                  {draftMeta.pattern ? <AppBadge label={bn ? `ধরন: ${draftMeta.pattern}` : draftMeta.pattern} tone="primary" /> : null}
                  <AppBadge label={draftMeta.source === 'ai' ? (bn ? 'সহকারী লিখেছে' : 'Written by AI') : (bn ? 'আমার নিয়মে লেখা' : 'Written by my rules')} tone="neutral" />
                  {DRAFT_TONES.map((t) => (
                    <Pressable
                      key={t.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected: draftMeta.tone === t.key }}
                      disabled={busy}
                      onPress={() => writeDraft({ tone: t.key })}
                      style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 999, borderWidth: 1, borderColor: draftMeta.tone === t.key ? colors.primary : colors.border, backgroundColor: draftMeta.tone === t.key ? colors.primary : colors.surface }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: draftMeta.tone === t.key ? colors.onPrimary : colors.textPrimary }}>{bn ? t.bn : t.en}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
                {draftMeta.note ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: metaWhyOpen }}
                    onPress={() => setMetaWhyOpen((v) => !v)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 48, paddingHorizontal: 6 }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textSecondary }}>{bn ? 'কেন এই উত্তর' : 'Why'}</Text>
                    <AppIcon name={metaWhyOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
                  </Pressable>
                ) : null}
              </View>
              {draftMeta.note && metaWhyOpen ? <Text style={{ fontSize: 12.5, lineHeight: 19, color: colors.textSecondary }}>{draftMeta.note}</Text> : null}
            </View>
          ) : null}

          {/* P0-6: one WhatsApp-style row — mic + input + send. The input is a local
              TextInput (not Field) so its empty height stays one line tall (max ~4 lines);
              Field's textarea min-height is 96px, which was the tall empty box. */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 2, backgroundColor: colors.surface, borderRadius: 26, paddingLeft: 16, paddingRight: 4, paddingVertical: 4, shadowColor: colors.primary, shadowOpacity: 0.09, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 2 }}>
              <TextInput
                value={text}
                onChangeText={(v) => { setText(v); if (!v.trim()) { setDraftMeta(null); setDraftAvoid([]); setDraftVariant(0); } }}
                multiline
                placeholder={bn ? 'বার্তা লিখুন…' : 'Write a message…'}
                placeholderTextColor={colors.textMuted}
                scrollEnabled
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 48,
                  maxHeight: 138,
                  paddingVertical: 11,
                  color: colors.textPrimary,
                  fontSize: 16,
                  lineHeight: 23,
                  textAlignVertical: 'center',
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'মুখে বলে উত্তর লিখুন' : 'Voice typing'}
                onPress={() => void handleVoiceDictate()}
                style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: listening ? colors.danger + '22' : 'transparent' }}
              >
                <AppIcon name={listening ? 'microphone-off' : 'microphone-outline'} size={22} color={listening ? colors.danger : colors.primary} />
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'পাঠান' : 'Send'}
              disabled={!text.trim() || busy}
              onPress={sendSmart}
              style={{
                width: 52,
                height: 52,
                borderRadius: 26,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.primary,
                opacity: !text.trim() || busy ? 0.45 : 1,
              }}
            >
              <AppIcon name="send" size={22} color={colors.primary.toLowerCase() === '#c8f169' ? '#073B2E' : '#C8F169'} />
            </Pressable>
          </View>

          {text.trim() && fallbacks.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {fallbacks.includes('app') && chatPkg ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => sendViaOpenApp(text, true)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface, opacity: busy ? 0.5 : 1 }}>
                  <Text style={{ fontSize: 13, color: colors.primary, fontWeight: '700' }}>{bn ? 'অ্যাপে খুলে পাঠান' : 'Open in app'}</Text>
                </Pressable>
              ) : null}
              {fallbacks.includes('sms') && smsNumber ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => sendViaSms(text, true)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: busy ? 0.5 : 1 }}>
                  <Text style={{ fontSize: 13, color: colors.textPrimary, fontWeight: '700' }}>{bn ? 'SMS পাঠান' : 'Send SMS'}</Text>
                </Pressable>
              ) : null}
              {fallbacks.includes('auto') && chatPkg ? (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => sendViaAutoClick(text, true)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, opacity: busy ? 0.5 : 1 }}>
                  <Text style={{ fontSize: 13, color: colors.textPrimary, fontWeight: '700' }}>{bn ? 'ফোন নিজে পাঠাক' : 'Phone sends it'}</Text>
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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 0, paddingHorizontal: 2, paddingVertical: 4, borderRadius: 24, backgroundColor: colors.surface, shadowColor: colors.primary, shadowOpacity: 0.07, shadowRadius: 18, shadowOffset: { width: 0, height: 4 }, elevation: 2 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'পেছনে যান' : 'Back'}
            onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/' as never); }}
            style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="arrow-left" size={24} color={colors.textPrimary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'ব্যক্তির তথ্য' : 'About this person'}
            onPress={() => setInfoOpen(true)}
            style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 }}
          >
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: colors.primary }}>
                {initialOf(displayName(c))}
              </Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ fontSize: 15.5, lineHeight: 21, fontWeight: '700', color: colors.textPrimary }}>{displayName(c)}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 12.5, lineHeight: 17, color: colors.textMuted }}>
                {chatApp}{c.ago ? ` · ${c.ago}` : (bn ? ' · সহকারী নজরে রেখেছে' : ' · watched by the assistant')}
              </Text>
            </View>
          </Pressable>
          {/* Only when there is a real phone number to ring — an e-mail or a page name has none. */}
          {(c.channel === 'whatsapp' || c.channel === 'sms' || c.channel === 'notif') && /\d{6,}/.test((smsNumber || c.phone.split(':').slice(-1)[0] || '').replace(/[\s-]/g, '')) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'কল করুন' : 'Call'}
              onPress={() => {
                const num = smsNumber || c.phone.split(':').slice(-1)[0] || c.phone;
                const r = callDirect(num);
                if (!r.ok) showSnackbar(bn ? 'কল করা যায়নি। নম্বরটি ঠিক আছে কি না দেখুন।' : 'Could not place the call. Please check the number.', 'danger');
                else showSnackbar(bn ? 'কল হচ্ছে…' : 'Calling…', 'success');
              }}
              style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <AppIcon name="phone-outline" size={23} color={colors.textPrimary} />
            </Pressable>
          ) : null}
          <ChatMenuButton
            contact={c}
            onChanged={() => void detail.reload()}
            size={24}
            onOpenInfo={() => setInfoOpen(true)}
            onOpenSearch={() => { setSearchOpen((v) => !v); if (searchOpen) setChatSearch(''); }}
            onOpenInApp={chatPkg ? () => {
              const res = openChat(chatPkg, chatName, '');
              if (res.how === 'none') showSnackbar(bn ? 'এই অ্যাপটি ফোনে খোলা যায়নি' : 'Could not open this app', 'danger');
            } : undefined}
          />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 6, paddingVertical: 8, borderRadius: 24, backgroundColor: colors.surface }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'পেছনে যান' : 'Back'}
            onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/' as never); }}
            style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <AppIcon name="arrow-left" size={24} color={colors.textPrimary} />
          </Pressable>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'চ্যাট' : 'Chat'}</Text>
        </View>
      )}
      <Status loading={detail.loading && !detail.data} error={detail.data ? null : detail.error} onRetry={detail.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {/* UX 2026-12-16: "সহকারী যা বুঝেছে" — what this person wants, before reading the whole chat. Tap = details. */}
      {c && (c.need || c.summary) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? `সহকারী যা বুঝেছে: ${c.need || c.summary}` : `Understood: ${c.need || c.summary}`}
          onPress={() => setInfoOpen(true)}
          style={({ pressed }) => [{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginTop: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18, backgroundColor: colors.primaryTint, borderLeftWidth: 4, borderLeftColor: colors.primary }, pressed && { opacity: 0.8 }]}
        >
          <AppIcon name="lightbulb-on-outline" size={20} color={colors.primary} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: colors.primary }}>{bn ? 'সহকারী যা বুঝেছে' : 'What the assistant understood'}</Text>
            <Text numberOfLines={summaryOpen ? undefined : 2} style={{ fontSize: 15, lineHeight: 22, color: colors.textPrimary }}>{localizeMediaText(c.need || c.summary, bn)}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={summaryOpen ? (bn ? 'ছোট করুন' : 'Show less') : (bn ? 'পুরোটা দেখুন' : 'Show all')} hitSlop={10} onPress={() => setSummaryOpen((v) => !v)}>
            <AppIcon name={summaryOpen ? 'chevron-up' : 'chevron-down'} size={22} color={colors.primary} />
          </Pressable>
        </Pressable>
      ) : null}
      {c && pr ? (
        <View style={{ flex: 1 }}>
          {/* P1-14: the thread is a FlatList (windowed, keyed by message id) — the old
              ScrollView mounted every bubble and re-rendered the whole thread on each
              10s poll. Header/footer content below is unchanged, only relocated. */}
          <SamePersonBanner contactId={c.id} />
          <FlatList
            ref={listRef}
            data={displayMessages}
            keyExtractor={(m) => m.id}
            onScroll={(e) => {
              const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
              const args = { offsetY: contentOffset.y, contentHeight: contentSize.height, layoutHeight: layoutMeasurement.height };
              nearBottomRef.current = shouldAutoScrollToBottom(args);
              const show = shouldShowScrollDown(args);
              if (show !== showScrollDownRef.current) { showScrollDownRef.current = show; setShowScrollDown(show); }
            }}
            onContentSizeChange={() => {
              if (displayMessages.length === 0) return;
              if (!threadReady) {
                // still settling: jump straight to the end (never animated), reveal once the size stops changing
                listRef.current?.scrollToEnd({ animated: false });
                if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
                settleTimerRef.current = setTimeout(() => { firstScrollRef.current = false; setReadyCid(cid); }, 160);
                return;
              }
              // a picture loaded / a card grew: keep the bottom in place quietly, no animated jump
              if (nearBottomRef.current) listRef.current?.scrollToEnd({ animated: false });
            }}
            scrollEventThrottle={16}
            renderItem={({ item: m, index }) => {
              const dayLabel = bnDateBadge(m.created_at, bn);
              const prevDay = index > 0 ? bnDateBadge(displayMessages[index - 1]?.created_at ?? null, bn) : '';
              return (
                <View style={{ gap: 8 }}>
                  {dayLabel && dayLabel !== prevDay ? (
                    <View style={{ alignItems: 'center', marginVertical: 4 }}>
                      <View style={{ paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.surface, shadowColor: colors.primary, shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 1 }}>
                        <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.textMuted }}>{dayLabel}</Text>
                      </View>
                    </View>
                  ) : null}
                  <Bubble
                    m={m}
                    isWhatsApp={isWhatsApp}
                    media={m.media_id ? mediaMap[m.media_id] : undefined}
                    loadingMedia={Boolean(m.media_id && loadingMediaIds[m.media_id])}
                    mediaError={m.media_id ? mediaErrorMap[m.media_id] : undefined}
                    playingAudio={playingMsgId === m.id}
                    audioElapsedMs={playingMsgId === m.id ? audioElapsedMs : 0}
                    audioDurationMs={playingMsgId === m.id ? audioDurationMs : null}
                    onLoadMedia={loadMedia}
                    onToggleAudio={(msgId, mid) => void toggleAudio(msgId, mid)}
                    onReact={sendReaction}
                    onTeachSylheti={async (term, meaning) => {
                      await va.sylhetiSave(term, meaning);
                      showSnackbar(bn ? 'ধন্যবাদ! সহকারী নতুন অর্থটি শিখে নিয়েছে' : 'Meaning learned', 'success');
                    }}
                    onCopy={(msgText) => {
                      void Clipboard.setStringAsync(msgText).then(() => {
                        showSnackbar(bn ? 'বার্তাটি কপি করা হয়েছে' : 'Copied', 'success');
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
            <Field label="" value={chatSearch} onChangeText={setChatSearch} placeholder={bn ? 'বার্তা খুঁজুন…' : 'Search messages…'} />
          ) : null}

              </>
            )}
            ListEmptyComponent={(
              <View style={{ alignItems: 'center', paddingVertical: 28, paddingHorizontal: 24, gap: 6 }}>
                <AppIcon name="message-text-outline" size={30} color={colors.textMuted} />
                <Text style={{ textAlign: 'center', fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.textPrimary }}>
                  {chatSearch.trim() ? (bn ? 'এই শব্দে কোনো বার্তা মেলেনি' : 'No message matches that word') : (bn ? 'এখনো কোনো বার্তা নেই' : 'No messages yet')}
                </Text>
                <Text style={{ textAlign: 'center', fontSize: 13.5, lineHeight: 20, color: colors.textMuted }}>
                  {chatSearch.trim() ? (bn ? 'অন্য শব্দ লিখে খুঁজে দেখুন।' : 'Try searching with another word.') : (bn ? 'নিচে লিখে বা মুখে বলে প্রথম বার্তাটি পাঠান।' : 'Write below, or speak, to send the first message.')}
                </Text>
              </View>
            )}
            style={{ opacity: threadReady ? 1 : 0 }}
            windowSize={8}
            initialNumToRender={Math.min(Math.max(displayMessages.length, 12), 40)}
            maxToRenderPerBatch={12}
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
              style={{ position: 'absolute', right: 12, bottom: 12, width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', elevation: 3, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}
            >
              <AppIcon name="arrow-down" size={22} color={colors.primary} />
            </Pressable>
          ) : null}
          <AppConfirmDialog
            visible={!!discardId}
            danger
            icon="delete-outline"
            title={bn ? 'খসড়াটি ফেলে দেবেন?' : 'Discard this draft?'}
            description={bn ? 'এই খসড়া উত্তরটি মুছে ফেলা হবে।' : 'This draft reply will be removed.'}
            confirmLabel={bn ? 'হ্যাঁ, ফেলে দিন' : 'Discard'}
            cancelLabel={bn ? 'না' : 'No'}
            onCancel={() => setDiscardId(null)}
            onConfirm={() => {
              const mid = discardId;
              setDiscardId(null);
              if (mid) void act(() => va.discard(mid), bn ? 'খসড়া ফেলে দেওয়া হয়েছে' : 'Draft discarded');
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
  pr: PriorityMeta;
  familyAi: boolean;
  isPrivate: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { bn, colors } = useKit();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const anchor = menuAnchor({ insetsTop: insets.top, screenWidth: width, screenHeight: height });
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.overlay }} onPress={onClose} accessibilityLabel={bn ? 'বন্ধ' : 'Close'} />
        <View style={{ position: 'absolute', top: anchor.top, right: anchor.right, width: anchor.width, maxHeight: anchor.maxHeight, borderRadius: 24, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <BrandLogo brand={brandFor(c.channel, c.phone)} size={32} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={{ fontWeight: '800', fontSize: 16, lineHeight: 22, color: colors.textPrimary }}>{displayName(c)}</Text>
            <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: 11.5, lineHeight: 16 }}>{brandName(brandFor(c.channel, c.phone))} · {c.phone.split(':').slice(-1)[0]}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'বন্ধ' : 'Close'} onPress={onClose} hitSlop={8} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="close" size={20} color={colors.textPrimary} />
          </Pressable>
        </View>
        <ScrollView style={{ maxHeight: anchor.maxHeight - 60 }}>
          <View style={{ gap: 12, padding: 14, paddingBottom: 20 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <AppBadge label={bn ? pr.bn : pr.en} tone={pr.tone} />
              {categoryMeta(c.category) ? <AppBadge label={bn ? categoryMeta(c.category)!.bn : categoryMeta(c.category)!.en} tone={categoryMeta(c.category)!.tone} /> : null}
              {c.is_vip ? <AppBadge label={bn ? 'গুরুত্বপূর্ণ' : 'Important'} tone="warning" /> : null}
              {c.is_family && c.category !== 'family' ? <AppBadge label={bn ? 'পরিবার' : 'Family'} tone="success" /> : null}
              {c.is_blocked ? <AppBadge label={bn ? 'ব্লক' : 'Blocked'} tone="danger" /> : null}
              {c.category === 'spam' ? <AppBadge label={bn ? 'স্প্যাম' : 'Spam'} tone="warning" /> : null}
              <AppBadge label={c.mode === 'auto' ? (bn ? 'নিজে উত্তর দেবে' : 'Replies by itself') : c.mode === 'telegram' ? (bn ? 'টেলিগ্রামে দেখে পাঠানো' : 'Approve in Telegram') : (bn ? 'আপনি দেখে পাঠাবেন' : 'You review and send')} tone={c.mode === 'auto' ? 'primary' : 'neutral'} />
            </View>
            <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textSecondary }}>
              {bn ? `জরুরির মাত্রা: ${pr.explainBn}` : `Urgency: ${pr.explainEn}`}
            </Text>
            {isPrivate ? (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 18, borderWidth: 1, borderColor: colors.primary + '44', backgroundColor: colors.primaryTint }}>
                <View style={{ marginTop: 1 }}>
                  <AppIcon name="shield-lock-outline" size={16} color={colors.primary} />
                </View>
                <Text style={{ flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 20, fontWeight: '600', color: colors.textPrimary }}>
                  {c.is_family && familyAi ? (bn ? 'পরিবারের চ্যাটেও সহকারী উত্তর দিতে পারবে, কারণ নিয়মে তা চালু আছে।' : 'The assistant may reply in this family chat, as allowed in Rules.') : (bn ? 'এটি ব্যক্তিগত চ্যাট। সহকারী নিজে উত্তর দেবে না, শুধু আপনি চাইলে খসড়া তৈরি করবে।' : 'This is a private chat. The assistant will not reply by itself; it only prepares drafts when you ask.')}
                </Text>
              </View>
            ) : null}
            <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textSecondary }}>
              {bn ? `উত্তরের ধরন: ${MODE[c.mode]?.bn ?? c.mode} · উত্তর দেবে: ${ENGINE_LABEL[c.engine ?? 'combined'].bn}` : `Reply style: ${MODE[c.mode]?.en ?? c.mode} · Answers: ${ENGINE_LABEL[c.engine ?? 'combined'].en}`}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <AppButton variant="secondary" icon="account-circle-outline" label={bn ? 'তথ্য দেখুন' : 'View details'} onPress={() => { onClose(); router.push({ pathname: '/profile', params: { id: c.id } } as never); }} />
              </View>
            </View>
            {children}
          </View>
        </ScrollView>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
