import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Image, KeyboardAvoidingView, Linking, Modal, Pressable, RefreshControl, ScrollView, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useSQLiteContext } from 'expo-sqlite';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppBadge } from '../src/ui/AppSurface';
import { useKit, type IconName } from '../src/ui/AppKit';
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
import { NocturneAvatar } from '../src/ui/nocturne/NocturnePrimitives';
import { Choices, GlassInput, Pill, RoundIcon, Section, SheetLabel, SheetRow, ToolTile, useChatColors } from '../src/va/chat/ChatKit';
import { fonts } from '../src/theme';
import { categoryMeta, CHANNEL, MESSAGE_STATUS, PRIORITY, displayName, identLine, initialOf, type PriorityMeta } from '../src/va/labels';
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
  stopAudio,
} from '../modules/va-bridge';
import { useLiveDictation } from '../src/va/useLiveDictation';
import { VoiceDictateBar } from '../src/va/VoiceDictateBar';
import { mediaRoute } from '../src/va/onDevice';
import { localDraft } from '../src/va/localLlm/draft';
import { editedDraftTeachingNote, teachPayload } from '../src/va/profileCard';
import { dedupeThreadMessages } from '../src/va/chatFreshness';
import { shouldAutoScrollToBottom, shouldShowScrollDown } from '../src/va/chatScroll';
import { MediaRouteNote } from '../src/va/MediaRouteNote';
import {
  chatMediaKind, extractUrls, isGenericMediaText, linkPreview,
  mediaAvailability, mediaSizeText, mediaUnavailableText, voiceTextParts,
} from '../src/va/chatMedia';

// ভিডিও চালানোর native অংশ — একবারই তৈরি (পুরনো সংস্করণে null, তখন সৎ বার্তা)।
const NativeVideo = getVaVideoView();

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
  const { bn } = useKit();
  const k = useChatColors();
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
      <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={bn ? (good ? 'ভালো উত্তর' : 'ভালো হয়নি') : (good ? 'Good reply' : 'Bad reply')}
        onPress={() => void give(good)} hitSlop={8}
        style={{ width: 36, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: on ? k.ctx.emerald.border : k.pal.glassBorder, backgroundColor: on ? k.ctx.emerald.soft : 'transparent', opacity: busy ? 0.5 : 1 }}>
        <AppIcon name={good ? (on ? 'thumb-up' : 'thumb-up-outline') : (on ? 'thumb-down' : 'thumb-down-outline')} size={14} color={on ? k.accent : k.pal.textMuted} />
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
      <Text style={{ fontSize: 11, lineHeight: 15, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? 'সহকারীর উত্তর কেমন?' : 'How was this reply?'}</Text>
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
  onCallBack,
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
  /** Missed-call card: ring the person back (only passed when a real number is known). */
  onCallBack?: () => void;
}) {
  const { bn, language } = useKit();
  const k = useChatColors();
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
  const isMissedCall = m.direction === 'in' && (m.kind === 'call' || /মিসড\s*কল|missed\s+(voice\s+|video\s+)?call/i.test(m.body ?? '')) && /মিসড|missed/i.test(`${m.body ?? ''} ${m.transcript ?? ''} ${m.gist ?? ''}`);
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
  // via = "WhatsApp · 8801…": the number is already in the header — show only the app part.
  const srcLabel = (m.via || m.source || '').split(' · ')[0]!.trim();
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
      : m.transcribe_error
        ? (bn ? 'লেখায় আনা যায়নি — ওপরে চেপে শুনুন।' : 'Could not be written out — tap above to listen.')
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

  // SUMONIX 2026-12-18: new bubble — frosted glass for them, emerald glass for me, gold for a waiting draft.
  const grad = isDraft ? k.draftGrad : mine ? k.outGrad : k.inGrad;
  const bubbleBorder = isDraft ? k.draftBorder : mine ? k.outBorder : k.inBorder;
  const muted = { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium, color: k.pal.textMuted } as const;
  const softBox = { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 13, backgroundColor: k.ctx.emerald.soft, borderWidth: 1, borderColor: k.ctx.emerald.border } as const;
  const placeholderBox = { width: 240, maxWidth: '100%' as const, height: 150, borderRadius: 14, backgroundColor: k.soft, borderWidth: 1, borderColor: k.pal.glassBorder, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 8, paddingHorizontal: 14 };

  const openUrl = (u: string) => {
    void Linking.openURL(u).catch(() => {});
  };

  return (
    <Pressable
      onLongPress={() => { if (canAct) toggleActions(); }}
      delayLongPress={300}
      accessibilityHint={canAct ? (bn ? 'লম্বা চাপ দিলে কপি, সাড়া ও শেখানো' : 'Long press for copy, react and teach') : undefined}
      style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%', gap: 4 }}
    >
      <LinearGradient
        colors={grad}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{
          paddingHorizontal: 13,
          paddingVertical: 10,
          borderRadius: 20,
          borderBottomRightRadius: mine ? 6 : 20,
          borderBottomLeftRadius: mine ? 20 : 6,
          borderWidth: 1,
          borderColor: bubbleBorder,
          gap: 7,
          flexShrink: 1,
          maxWidth: '100%',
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
                  style={{ width: 240, maxWidth: '100%', height: 190, borderRadius: 14, backgroundColor: k.soft }}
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
                  <Text style={{ color: '#FFFFFF', fontSize: 13, fontFamily: fonts.medium, marginTop: 12 }}>{bn ? 'বন্ধ করতে যেকোনো জায়গায় চাপ দিন' : 'Tap anywhere to close'}</Text>
                </Pressable>
              </Modal>
            </>
          ) : (
            <View style={placeholderBox}>
              <AppIcon name="image-outline" size={26} color={k.pal.textMuted} />
              <Text style={[muted, { textAlign: 'center', fontFamily: fonts.semibold }]}>
                {photoBroken
                  ? (bn ? 'ছবিটি দেখানো যাচ্ছে না' : 'This photo cannot be shown')
                  : (bn ? 'ছবি আনা হচ্ছে…' : 'Bringing the photo…')}
              </Text>
              {photoBroken ? <Pill tone="soft" icon="refresh" label={bn ? 'আবার চেষ্টা করুন' : 'Try again'} onPress={retryMedia} /> : null}
            </View>
          )
        ) : null}

        {/* ভিডিও চ্যাটেই চলবে: চাপ দিলে আনা হয়, তারপর এখানেই চালানো/থামানো। */}
        {mediaKind === 'video' && avail.state === 'ready' ? (
          <View style={{ gap: 7 }}>
            {videoUri && NativeVideo && !videoBroken ? (
              <NativeVideo
                uri={videoUri}
                playing={videoPlaying}
                style={{ width: 240, maxWidth: '100%', height: 170, borderRadius: 14, backgroundColor: '#000000', overflow: 'hidden' }}
                onVideoError={() => { setVideoBroken(true); setVideoPlaying(false); }}
                onVideoEnd={() => setVideoPlaying(false)}
              />
            ) : (
              <View style={placeholderBox}>
                <AppIcon name="video-outline" size={28} color={k.pal.textMuted} />
                <Text style={[muted, { textAlign: 'center', fontFamily: fonts.semibold }]}>
                  {!NativeVideo
                    ? (bn ? 'এই সংস্করণে ভিডিও চালানো যাচ্ছে না — এখন WhatsApp খুলে দেখুন' : 'Video cannot play in this version — please open WhatsApp')
                    : videoBroken
                      ? (bn ? 'ভিডিওটি চালানো যাচ্ছে না' : 'This video cannot be played')
                      : (bn ? 'ভিডিও বার্তা' : 'Video message')}
                  {sizeText ? ` · ${sizeText}` : ''}
                </Text>
              </View>
            )}
            {NativeVideo ? (
              <View style={{ alignSelf: 'flex-start' }}>
                <Pill
                  tone="soft"
                  icon={videoPlaying ? 'pause' : 'play'}
                  loading={loadingMedia}
                  label={loadingMedia ? (bn ? 'ভিডিও আনা হচ্ছে…' : 'Bringing the video…') : videoPlaying ? (bn ? 'থামান' : 'Pause') : videoUri ? (bn ? 'আবার চালান' : 'Play') : (bn ? 'ভিডিওটি চালান' : 'Play video')}
                  onPress={() => void toggleVideo()}
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {/* নথি: চাপ দিলে আনা হয়, তারপর ফোনের নিজের ব্যবস্থায় খোলা যায়। */}
        {mediaKind === 'doc' && avail.state === 'ready' ? (
          <Pressable
            accessibilityRole="button"
            disabled={loadingMedia || openingDoc}
            onPress={() => void openDoc()}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 14, borderWidth: 1, borderColor: k.ctx.emerald.border, backgroundColor: k.ctx.emerald.soft }, pressed && { opacity: 0.8 }]}
          >
            <View style={{ width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: k.soft }}>
              <AppIcon name="file-document-outline" size={20} color={k.accent} />
            </View>
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, fontFamily: fonts.bold, color: k.accent }}>
              {loadingMedia || openingDoc ? (bn ? 'নথিটি আনা হচ্ছে…' : 'Bringing the document…') : (bn ? 'নথিটি খুলুন' : 'Open document')}
              {sizeText ? ` · ${sizeText}` : ''}
            </Text>
            <AppIcon name="open-in-new" size={16} color={k.accent} />
          </Pressable>
        ) : null}

        {/* ভয়েস চ্যাটেই শোনা যাবে — আসল দৈর্ঘ্য জানা থাকলেই দেখানো হয়, বানানো নয়। */}
        {mediaKind === 'audio' && avail.state === 'ready' && m.media_id ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playingAudio ? (bn ? 'ভয়েস থামান' : 'Stop voice') : (bn ? 'ভয়েস শুনুন' : 'Play voice')}
            disabled={loadingMedia}
            onPress={() => onToggleAudio?.(m.id, m.media_id!)}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, minWidth: 210 }, pressed && { opacity: 0.85 }]}
          >
            <LinearGradient colors={['#10B981', '#059669']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={playingAudio ? 'pause' : 'play'} size={20} color="#FFFFFF" />
            </LinearGradient>
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 26 }}>
                {Array.from({ length: 22 }, (_, i) => (
                  <View key={i} style={{ flex: 1, height: 6 + ((i * 7) % 18), borderRadius: 999, backgroundColor: voiceProgress > i / 22 ? k.accent : k.pal.glassBorder }} />
                ))}
              </View>
              <Text numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 16, fontFamily: fonts.semibold, color: k.pal.textSecondary }}>
                {loadingMedia ? (bn ? 'ভয়েস আনা হচ্ছে…' : 'Bringing the voice…') : playingAudio ? (bn ? 'থামাতে চাপ দিন' : 'Tap to stop') : (bn ? 'শুনতে চাপ দিন' : 'Tap to listen')}
                {voiceTimeLine ? ` · ${voiceTimeLine}` : ''}
              </Text>
            </View>
          </Pressable>
        ) : null}

        {/* মিডিয়া নেই/মেয়াদ শেষ/আনা যায়নি — ভুয়া চালানো নয়, সৎ কথা (+ আবার চেষ্টা)। */}
        {isMediaMsg && avail.state !== 'ready' ? (
          <View style={{ gap: 7, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 13, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.soft }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <AppIcon name={kindIcon ?? 'alert-circle-outline'} size={17} color={k.pal.textMuted} />
              <Text style={[muted, { flex: 1 }]}>{mediaUnavailableText(mediaKind, avail, bn)}</Text>
            </View>
            {avail.state === 'failed' ? (
              <View style={{ alignSelf: 'flex-start' }}>
                <Pill tone="soft" icon="refresh" loading={loadingMedia} label={bn ? 'আবার চেষ্টা করুন' : 'Try again'} onPress={retryMedia} />
              </View>
            ) : null}
          </View>
        ) : null}

        {/* ভয়েসের নিচে পুরো কথাটা লেখা আকারে + থাকলে সহজ কথায় সারাংশ। */}
        {mediaKind === 'audio' && !isUnreadable ? (
          voiceParts.transcript ? (
            <View style={{ gap: 5 }}>
              <Text style={{ fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold, color: k.pal.textMuted }}>{bn ? 'কথাটা লেখা আকারে' : 'Written version'}</Text>
              <Text style={{ color: k.pal.textPrimary, fontSize: 15, lineHeight: 23, fontFamily: fonts.regular }}>{voiceParts.transcript}</Text>
              {voiceParts.summary ? (
                <View style={softBox}>
                  <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textPrimary }}>
                    <Text style={{ fontFamily: fonts.bold, color: k.accent }}>{bn ? 'সহজ কথায়: ' : 'In short: '}</Text>{voiceParts.summary}
                  </Text>
                </View>
              ) : null}
              <View style={{ alignSelf: 'flex-start' }}>
                <Pill tone="soft" icon="volume-high" label={bn ? 'লেখাটা ভয়েসে শুনুন' : 'Listen'} onPress={() => { void speakBriefing(voiceParts.transcript.slice(0, 600), false); }} />
              </View>
            </View>
          ) : (
            <Text style={muted}>
              {audioTranscriptState || (bn ? 'কথাটা লেখা আকারে পাওয়া যায়নি — শুনে দেখুন।' : 'No written version — please listen.')}
            </Text>
          )
        ) : null}

        {isMissedCall ? (
          <View style={{ gap: 10, minWidth: 210 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
              <View style={{ width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(220,38,38,0.14)', borderWidth: 1, borderColor: 'rgba(220,38,38,0.4)' }}>
                <AppIcon name="phone-missed" size={22} color="#DC2626" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 15.5, lineHeight: 24, fontFamily: fonts.bold, color: k.pal.textPrimary }}>{bn ? 'মিসড কল' : 'Missed call'}</Text>
                {shortTime ? <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textMuted }}>{shortTime}</Text> : null}
              </View>
            </View>
            {onCallBack ? (
              <View style={{ alignSelf: 'flex-start' }}>
                <Pill tone="soft" icon="phone-outline" label={bn ? 'কল ব্যাক' : 'Call back'} onPress={onCallBack} />
              </View>
            ) : null}
          </View>
        ) : isUnreadable ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.soft }}>
            <AppIcon name="lock-outline" size={15} color={k.pal.textMuted} />
            <Text style={[muted, { flex: 1 }]}>{bn ? 'এই পুরোনো লেখাটি আর খোলা যাচ্ছে না' : 'This old message can no longer be opened'}</Text>
          </View>
        ) : mediaKind === 'audio' ? null : (
          // ছবি/ভিডিও/নথির সঙ্গে লেখা থাকলে সেটাই; শুধু "ছবি পাঠানো হয়েছে" জাতীয়
          // সাধারণ কথা হলে নয় — মিডিয়াটা নিজেই উপরে দেখা যাচ্ছে।
          isMediaMsg && isGenericMediaText(mainBody) ? null : (
            <Text selectable style={{ flexShrink: 1, color: k.pal.textPrimary, fontSize: 15.5, lineHeight: 25, fontFamily: fonts.regular, paddingBottom: 1 }}>{mainBody}</Text>
          )
        )}

        {/* ছবি / ভিডিও / নথি থেকে সহকারী যা বুঝেছে */}
        {(m.kind === 'image' || m.kind === 'video' || m.kind === 'doc') && m.transcript && m.transcript.trim() !== UNREADABLE_TEXT ? (
          <View style={softBox}>
            <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textPrimary }}>
              <Text style={{ fontFamily: fonts.bold, color: k.accent }}>{bn ? 'সহকারী যা বুঝেছে: ' : 'The assistant understood: '}</Text>{m.transcript}
            </Text>
          </View>
        ) : null}

        {/* প্রতিটি আসা বার্তার নিচে এক লাইনে — সহকারী কী বুঝেছে। */}
        {m.direction === 'in' && m.gist && m.gist !== voiceParts.summary && !(m.kind === 'image' || m.kind === 'video' || m.kind === 'doc') ? (
          <View style={[softBox, { flexDirection: 'row', gap: 7, alignItems: 'flex-start' }]}>
            <AppIcon name="lightbulb-on-outline" size={15} color={k.accent} />
            <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textPrimary }}>
              <Text style={{ fontFamily: fonts.bold, color: k.accent }}>{bn ? 'সহকারী যা বুঝেছে: ' : 'Understood: '}</Text>{m.gist}
            </Text>
          </View>
        ) : null}

        {/* কে / কী চায় / কেন / কার জন্য / কখন / কোথায় / কীভাবে — বার্তায় যা সত্যি আছে শুধু তাই। */}
        {m.direction === 'in' && m.w5 && Object.keys(m.w5).length > 0 ? (
          <View style={{ gap: 3, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 13, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.soft }}>
            {W5_ROWS.filter(([key]) => m.w5?.[key]).map(([key, bnLabel, enLabel]) => (
              <Text key={key} style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textPrimary }}>
                <Text style={{ fontFamily: fonts.bold, color: k.pal.textSecondary }}>{bn ? bnLabel : enLabel}: </Text>{m.w5?.[key]}
              </Text>
            ))}
          </View>
        ) : null}

        {/* লিংক — চাপলে খোলে */}
        {urls.length > 0 ? (
          <View style={{ gap: 6 }}>
            {urls.map((u) => (
              <Pressable
                key={u}
                accessibilityRole="link"
                onPress={() => openUrl(u)}
                style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.soft }, pressed && { opacity: 0.8 }]}
              >
                <AppIcon name="link-variant" size={16} color={k.accent} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold, color: k.pal.textPrimary }} numberOfLines={2}>{linkPreview(u).title}</Text>
                  <Text style={{ fontSize: 11, lineHeight: 15, fontFamily: fonts.semibold, color: k.accent }} numberOfLines={1}>{linkPreview(u).host}</Text>
                </View>
                <AppIcon name="open-in-new" size={14} color={k.accent} />
              </Pressable>
            ))}
          </View>
        ) : null}

        {/* দেওয়া রিঅ্যাকশন সবসময় দেখা যায়; কপি/সাড়া/শেখানো লম্বা চাপে খোলে। */}
        {canAct && m.reaction ? (
          <View style={{ alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 2, borderRadius: 12, backgroundColor: k.soft, borderWidth: 1, borderColor: k.pal.glassBorder }}>
            <Text style={{ fontSize: 14 }}>{m.reaction}</Text>
          </View>
        ) : null}

        {showActions && canAct ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            {canCopy ? (
              <Pill icon="content-copy" label={bn ? 'কপি' : 'Copy'} onPress={() => { onCopy?.(mainBody.trim()); toggleActions(); }} />
            ) : null}
            {!mine && isWhatsApp && m.wa_id && onReact ? (
              <Pill icon={showReact ? 'close' : 'emoticon-happy-outline'} label={showReact ? (bn ? 'বন্ধ' : 'Close') : (bn ? 'ইমোজি সাড়া' : 'React')} onPress={() => setShowReact((v) => !v)} />
            ) : null}
            {!mine && onTeachSylheti && (mainBody.trim().length > 1) ? (
              <Pill
                tone="soft"
                icon="school-outline"
                label={teachOpen ? (bn ? 'বন্ধ' : 'Close') : (bn ? 'ভুল অর্থ শেখান' : 'Teach meaning')}
                onPress={() => {
                  setTeachOpen((v) => {
                    const next = !v;
                    if (next && !teachTerm) setTeachTerm((m.transcript || m.body || '').slice(0, 40));
                    return next;
                  });
                }}
              />
            ) : null}
          </View>
        ) : null}

        {showReact && isWhatsApp && m.wa_id && onReact ? (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {REACTION_EMOJIS.map((em) => (
              <Pressable
                key={em}
                accessibilityRole="button"
                accessibilityLabel={em}
                onPress={() => { setShowReact(false); onReact(m.wa_id!, em); }}
                style={({ pressed }) => [{ width: 46, height: 46, borderRadius: 23, backgroundColor: k.soft, borderWidth: 1, borderColor: k.pal.glassBorder, alignItems: 'center', justifyContent: 'center' }, pressed && { transform: [{ scale: 0.92 }] }]}
              >
                <Text style={{ fontSize: 18 }}>{em}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {teachOpen && onTeachSylheti ? (
          <View style={{ padding: 11, borderRadius: 14, borderWidth: 1, borderColor: k.ctx.emerald.border, backgroundColor: k.soft, gap: 7 }}>
            <GlassInput value={teachTerm} onChangeText={setTeachTerm} placeholder={bn ? 'সিলেটি বা ভুল শব্দ (যেমন: ইগুণ)…' : 'Term…'} />
            <GlassInput value={teachMeaning} onChangeText={setTeachMeaning} placeholder={bn ? 'আসল বাংলা অর্থ (যেমন: এগুলো)…' : 'Meaning…'} />
            <Pill
              tone="primary"
              icon="school-outline"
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

        {/* ছোট সময় বুদবুদের ভেতরে; পুরো তারিখ শুধু দিনের ভাগে। */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, flexWrap: 'wrap' }}>
          {kindIcon ? <AppIcon name={kindIcon} size={13} color={k.pal.textMuted} /> : null}
          {srcBrand ? <BrandLogo brand={srcBrand} size={14} /> : null}
          <Text style={{ color: mine && m.status === 'failed' ? k.danger : k.pal.textMuted, fontSize: 10.5, lineHeight: 15, fontFamily: fonts.medium, flexShrink: 1 }}>
            {srcText ? `${srcText} · ` : ''}{shortTime}
            {mine
              ? (m.status === 'discarded' && !m.reason?.trim()
                ? ''
                : ` · ${bn ? (m.delivery === 'read' ? 'দেখেছে' : m.delivery === 'delivered' ? 'পৌঁছেছে' : st.bn) : (m.delivery === 'read' ? 'Read' : m.delivery === 'delivered' ? 'Delivered' : st.en)}`)
              : ''}
            {mine && m.tag ? ` · ${m.tag}` : ''}
            {mine && m.audio_sent ? (bn ? ' · 🎤 ভয়েসে পাঠানো হয়েছে' : ' · 🎤 sent as voice') : ''}
            {mine && m.stale ? (bn ? ' · পুরোনো খসড়া, নিজে সরানো হয়েছে' : ' · old draft, set aside') : ''}
          </Text>
          {mine ? <Ticks m={m} /> : null}
        </View>

        {mine && m.status === 'sent' && m.reason && m.reason !== 'owner' && m.delivery !== 'manual' ? <Verdict m={m} /> : null}

        {mine && m.status === 'failed' ? (
          <View style={{ paddingHorizontal: 11, paddingVertical: 8, borderRadius: 13, backgroundColor: k.ctx.danger.soft, borderWidth: 1, borderColor: k.ctx.danger.border }}>
            <Text style={{ color: k.danger, fontSize: 13, lineHeight: 19, fontFamily: fonts.semibold }}>
              {bn
                ? `বার্তাটি পাঠানো যায়নি। কারণ: ${m.error?.trim() && /[ঀ-৿]/.test(m.error) ? m.error.trim() : 'উত্তর দেওয়ার জায়গাটি পাওয়া যায়নি, অথবা ইন্টারনেট ছিল না।'}`
                : `This message could not be sent. Reason: ${m.error?.trim() || 'the reply box was unavailable, or there was no internet.'}`}
            </Text>
          </View>
        ) : null}
      </LinearGradient>

      {showRetry ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
          {onRetryApp ? <Pill tone="soft" icon="open-in-new" label={bn ? 'অ্যাপে খুলে পাঠান' : 'Open in app'} onPress={() => onRetryApp(m.body!)} /> : null}
          {onRetrySms ? <Pill icon="message-processing-outline" label={bn ? 'SMS পাঠান' : 'Send SMS'} onPress={() => onRetrySms(m.body!)} /> : null}
          {onRetryAuto ? <Pill icon="robot-outline" label={bn ? 'ফোন নিজে পাঠাক' : 'Phone sends it'} onPress={() => onRetryAuto(m.body!)} /> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

type ModeKey = Contact['mode'] | 'owner';
/** How the assistant answers this one person — plain words (owner 2026-12-18: no "Auto Reply / Pause" English;
 *  "Pause" and "Owner Taking Over" did the same thing, so they are one choice now). */
const MODE_STRIP: { key: ModeKey; bn: string; en: string; hintBn: string; hintEn: string }[] = [
  { key: 'inherit', bn: 'সবার মতো', en: 'Like everyone', hintBn: 'বাকি সবার মতো — এখন সহকারী নিজে বুঝে উত্তর দেবে।', hintEn: 'Follows the general rule from Settings.' },
  { key: 'auto', bn: 'নিজে উত্তর দেবে', en: 'Replies itself', hintBn: 'সহকারী নিজেই উত্তর পাঠাবে।', hintEn: 'The assistant sends replies by itself.' },
  { key: 'draft', bn: 'আমি দেখে পাঠাব', en: 'I check first', hintBn: 'সহকারী উত্তর লিখে রাখবে, আপনি দেখে পাঠাবেন।', hintEn: 'The assistant prepares a reply; you check and send.' },
  { key: 'telegram', bn: 'Telegram-এ জিজ্ঞেস করবে', en: 'Ask on Telegram', hintBn: 'আপনার Telegram বটে জিজ্ঞেস করবে, সেখান থেকে হ্যাঁ/না বলবেন।', hintEn: 'Asks you on your Telegram bot first.' },
  { key: 'notify', bn: 'শুধু জানাবে', en: 'Only tell me', hintBn: 'উত্তর দেবে না, শুধু আপনাকে খবর দেবে।', hintEn: 'Does not reply; only tells you.' },
  { key: 'owner', bn: 'আমি নিজে সামলাব', en: 'I handle it', hintBn: 'সহকারী চুপ থাকবে, আপনি নিজে উত্তর দেবেন। কিছু সময় পরে নিজে থেকে আবার সহকারীর হাতে যাবে।', hintEn: 'The assistant stays quiet; it takes over again by itself later.' },
];
// The relations, grouped so the owner finds one at a glance instead of 39 buttons in one heap.
const REL_GROUPS: { bn: string; en: string; items: string[] }[] = [
  { bn: 'নিজের পরিবার', en: 'Own family', items: ['স্ত্রী', 'আম্মা', 'আব্বা', 'ছোট ভাই', 'ছোট বোন', 'বড় ভাই', 'বড় বোন'] },
  { bn: 'আত্মীয়', en: 'Relatives', items: ['চাচা', 'চাচি', 'ফুফু', 'মামা', 'মামি', 'খালা', 'খালু', 'নানা', 'নানি', 'দাদা', 'দাদি', 'শ্বশুর', 'শাশুড়ি', 'শালা', 'দুলাভাই', 'চাচাতো ভাই', 'মামাতো ভাই', 'খালাতো ভাই', 'ভাতিজা', 'ভাগ্নে', 'পরিবার', 'গুরুজন'] },
  { bn: 'কাজ ও পরিচিত', en: 'Work & others', items: ['অংশীদার', 'কর্মচারী', 'ক্লায়েন্ট', 'অফিস', 'ড্রাইভার', 'ভাড়াটিয়া', 'বন্ধু', 'প্রতিবেশী', 'হুজুর', 'অচেনা'] },
];
// The assistant addresses each person by this relation ("ভাবি", "আম্মা", "চাচা", "তুমি" to a younger brother).

const W5_ROWS: [string, string, string][] = [
  ['who', '👤 কে', 'Who'], ['what', '🎯 কী চায়', 'Wants'], ['why', '❓ কেন', 'Why'], ['for_whom', '🤝 কার জন্য', 'For whom'],
  ['when', '🕐 কখন', 'When'], ['where', '📍 কোথায়', 'Where'], ['how', '🛠 কীভাবে', 'How'],
];

/** #77: after the owner answers, the assistant is quiet only a short while, then carries on by itself. */
function ownerStateLabel(c: { state?: string; hold_until?: string | null; profile?: Record<string, unknown> | null } | null | undefined, bn: boolean): string {
  if (c?.state !== 'owner') return '';
  if (c.profile?.quiet_window && c.hold_until) {
    const t = formatBangladeshTime(c.hold_until, bn ? 'bn' : 'en');
    return bn ? `আপনি উত্তর দিয়েছেন — সহকারী ${t} পর্যন্ত চুপ, তারপর নিজে চালাবে` : `You answered — assistant quiet till ${t}`;
  }
  return bn ? 'আপনি নিজে সামলাচ্ছেন' : 'You are handling it';
}

/** #81 (owner 2026-12-22): ONE clear line on top of the chat — who is answering this person right now. */
function replyStatus(c: Parameters<typeof ownerStateLabel>[0] & { mode?: string }, bn: boolean): { dot: string; text: string } {
  if (c?.state === 'owner') return { dot: '🟡', text: ownerStateLabel(c, bn) };
  switch (c?.mode) {
    case 'draft': return { dot: '⚪', text: bn ? 'আপনি দেখে পাঠাবেন — সহকারী শুধু উত্তর লিখে রাখবে' : 'You check first — the assistant only prepares replies' };
    case 'notify': return { dot: '🔔', text: bn ? 'সহকারী উত্তর দেবে না, শুধু আপনাকে জানাবে' : 'The assistant only tells you' };
    case 'telegram': return { dot: '⚪', text: bn ? 'আগে Telegram-এ আপনাকে জিজ্ঞেস করবে' : 'Asks you on Telegram first' };
    case 'auto': return { dot: '🟢', text: bn ? 'সহকারী নিজে উত্তর দিচ্ছে' : 'The assistant replies by itself' };
    default: return { dot: '🟢', text: bn ? 'সহকারী চালাচ্ছে (সবার নিয়মে)' : 'The assistant is answering (general rule)' };
  }
}

export default function ContactScreen() {
  const { id, info } = useLocalSearchParams<{ id: string; info?: string }>();
  const cid = typeof id === 'string' && id.trim() ? id.trim() : '';
  return <ContactScreenInner key={`${cid}|${info ?? ''}`} id={id} cid={cid} initialInfo={info === '1'} />;
}

function ContactScreenInner({ id, cid, initialInfo }: { id?: string; cid: string; initialInfo: boolean }) {
  const db = useSQLiteContext();
  const { bn } = useKit();
  const k = useChatColors();
  const { showSnackbar } = useAppFeedback();
  const appActive = useAppActive();
  const detail = useLoad(() => (cid ? va.contact(cid) : Promise.reject(new Error(bn ? 'সঠিক ব্যক্তি পাওয়া যায়নি' : 'Missing contact id'))), `contact:${cid}`, 10000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);

  const [text, setText] = useState('');
  // #77: while this chat is open (app in front) the server knows the owner is here — a new message gives him the first
  // chance; when he types, the ping is sent at once. Nothing is sent to the person.
  const lastWatchRef = useRef(0);
  useEffect(() => {
    if (!cid || !appActive) return;
    const ping = () => { lastWatchRef.current = Date.now(); void va.watching(cid).catch(() => undefined); };
    ping();
    const t = setInterval(ping, 60000);
    return () => clearInterval(t);
  }, [cid, appActive]);
  useEffect(() => {
    if (!cid || !text.trim() || Date.now() - lastWatchRef.current < 30000) return;
    lastWatchRef.current = Date.now();
    void va.watching(cid).catch(() => undefined);
  }, [cid, text]);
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
  const dictation = useLiveDictation({
    bn,
    text,
    setText,
    onNotice: (msg) => showSnackbar(msg, 'info'),
  });
  const listening = dictation.listening;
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
  const [openRow, setOpenRow] = useState<string | null>(null);  // the one open row of the person sheet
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
  const privateVoice = ac?.ai?.private_voice ?? true;
  const isWhatsApp = c?.channel === 'whatsapp';
  const isPrivateChat = Boolean(c?.is_family || c?.category === 'personal');
  const drafts = (detail.data?.messages ?? []).filter((m) => m.status === 'draft');
  // Header names the real app ("Facebook", "WhatsApp") — a generic "ফোন অ্যাপ" label gives way
  // to the app the latest incoming message came from (the same name shown under that message).
  const lastInSource = [...(detail.data?.messages ?? [])].reverse().find((m) => m.direction === 'in' && m.source)?.source;
  // Owner check 2026-12-17: "what the assistant understood" is shown only when it adds something — a summary that is just
  // the start of the last message again (no AI understanding yet) is hidden instead of repeating the message.
  const openTasks = useMemo(() => (detail.data?.tasks ?? []).filter((t) => !t.is_done), [detail.data?.tasks]);
  const chatNotes = detail.data?.notes ?? [];
  const understood = (() => {
    const t = (c?.need || c?.summary || '').trim();
    if (!t) return '';
    const last = [...(detail.data?.messages ?? [])].reverse().find((m) => m.direction === 'in');
    const flat = (x: string) => x.replace(/[…]+$|\.{3}$/, '').replace(/\s+/g, ' ').trim();
    const body = flat(last?.body ?? '');
    const norm = flat(t);
    // #42/#65: the same words already sit inside the newest message (its "যা বুঝেছে" line or its written-out voice) — say it once
    const inside = [last?.gist, last?.transcript].map((x) => flat(x ?? '')).filter(Boolean);
    if (inside.some((x) => x === norm || (norm.length >= 8 && (x.startsWith(norm) || norm.startsWith(x.slice(0, 60)))))) return '';
    return body && norm.length >= 8 && (body.startsWith(norm) || norm.startsWith(body.slice(0, 60))) ? '' : t;
  })();
  const contactApp = detail.data?.contact ? (detail.data.contact.source_label || (bn ? CHANNEL[detail.data.contact.channel]?.bn : CHANNEL[detail.data.contact.channel]?.en) || detail.data.contact.channel) : '';
  const chatApp = /^(ফোন অ্যাপ|Phone app)$/i.test(contactApp) && lastInSource ? lastInSource : contactApp;
  const ownerStateText = ownerStateLabel(c, bn);
  const pr = c ? (PRIORITY[c.priority] ?? PRIORITY[5]!) : null;
  const chatPkg = c ? pkgForContact(c) : '';
  const chatName = c ? targetNameFor(c) : '';
  const cPhone = c?.phone ?? '';
  const smsNumber = useMemo(
    () => (cPhone ? (phoneNumberFor(chatName) || phoneNumberFor(cPhone.split(':').slice(-1)[0] ?? '')) : ''),
    [cPhone, chatName],
  );

  const callBackNumber = smsNumber || cPhone.split(':').slice(-1)[0] || '';
  const canCallBack = /\d{6,}/.test(callBackNumber.replace(/[\s-]/g, ''));
  const callBackNow = () => {
    const r = callDirect(callBackNumber);
    if (!r.ok) showSnackbar(bn ? 'কল করা যায়নি। নম্বরটি ঠিক আছে কি না দেখুন।' : 'Could not place the call. Please check the number.', 'danger');
    else showSnackbar(bn ? 'কল হচ্ছে…' : 'Calling…', 'success');
  };

  // #41 (audit 2026-12-22): the chat reloads every 10 s and each reload is a NEW array — the list re-measured its rows
  // (uneven heights, pictures) and jumped to old messages. While nothing in the thread changed, the same array is kept.
  const rawMessages = detail.data?.messages;
  const threadSig = useMemo(() => (rawMessages ?? []).map((m) => `${m.id}|${m.status}|${m.delivery ?? ''}|${m.transcript?.length ?? 0}|${m.body?.length ?? 0}|${m.reaction ?? ''}|${m.feedback ?? ''}|${m.transcribe_error ? 1 : 0}|${m.audio_sent ? 1 : 0}`).join(','), [rawMessages]);
  // keyed on the signature on purpose: a reload with the same thread keeps the very same array
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableMessages = useMemo(() => rawMessages ?? [], [threadSig]);

  const filteredMessages = useMemo(() => {
    const list = stableMessages;
    const q = chatSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.toLowerCase().includes(q));
  }, [stableMessages, chatSearch]);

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

  const handleVoiceDictate = () => {
    if (dictation.listening) dictation.stop();
    else void dictation.start();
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
      showSnackbar(bn ? 'ফোন নিজে পাঠাতে হলে আগে ফোনের সাহায্য সেটিংসে “SUMONIX AI” চালু করুন — নিচের তথ্য-পাতায় বোতাম আছে।' : 'Turn on “SUMONIX AI” in phone help settings first — the button is in the info sheet below.', 'info');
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


  // তথ্য-পাতা (হেডারে নাম চাপলে নিচ থেকে ওঠে): নিজে উত্তর দিয়েছি · সম্পর্ক · উত্তর লিখবে কে ·
  // অন্য নাম · মনে রাখা কথা · ট্যাগ · পুরোনো চ্যাট। কিছুই বাদ নেই — শুধু নতুন সাজ।
  // ⋮ মেনুতে যা আছে (খোঁজা, অ্যাপে খোলা, পরিবার/গুরুত্বপূর্ণ/ব্লক, শেষ) তা এখানে আর নেই — কিছু দুবার নয়।
  const engineOptions = ENGINES.filter((e) => e !== 'telegram' || c?.engine === 'telegram');
  const modeNow: ModeKey | undefined = c ? (c.state === 'owner' ? 'owner' : c.mode) : undefined;
  const modeMeta = MODE_STRIP.find((x) => x.key === modeNow);
  // #81: the per-person rules, in the owner's order — who is this · who answers · how to talk · the rest (folded)
  // Owner 2026-12-22: "৩ ডটের এগুলো সুন্দর করে প্রফেশনালভাবে সাজান — পুরোনো UI বাদ". Every per-person setting is now
  // one tidy row (icon · name · what is chosen now); tapping opens its choices under it and only one row is open
  // at a time. Nothing was removed — the 39 relations are grouped, the rarely used ones sit under "আরও".
  const row = (id: string) => ({ open: openRow === id, onToggle: () => setOpenRow(openRow === id ? null : id) });
  const aliasNow = (aliases.data?.aliases ?? []).join(', ');
  const fallbackNow = FALLBACK_OPTIONS.filter((o) => fallbacks.includes(o.key)).map((o) => (bn ? o.bn : o.en)).join(', ');
  const infoBody = c ? (
    <>
      <Pill
        tone="soft"
        icon="check-circle-outline"
        label={bn ? 'অন্য অ্যাপে আমি নিজে উত্তর দিয়েছি' : 'I answered in the other app'}
        loading={busy}
        onPress={() => void act(() => va.sentByHand(c.id, text.trim() || (bn ? '(নিজে উত্তর দিয়েছি)' : '(I answered myself)')), bn ? 'লিখে রাখা হয়েছে। সহকারী কিছুক্ষণ চুপ থাকবে।' : 'Noted. The assistant will stay quiet for a while.')}
      />

      <SheetLabel>{bn ? 'এই মানুষ' : 'This person'}</SheetLabel>
      <SheetRow icon="account-heart-outline" title={bn ? 'ইনি আপনার কে' : 'Relationship'}
        value={c.relation ? (bn ? `${c.relation} — সহকারী এই নামেই ডাকবে` : c.relation) : (bn ? 'এখনো বাছা হয়নি' : 'Not chosen yet')} {...row('rel')}>
        {REL_GROUPS.map((g) => (
          <View key={g.bn} style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, lineHeight: 16, fontFamily: fonts.bold, color: k.pal.textMuted }}>{bn ? g.bn : g.en}</Text>
            <Choices<string>
              options={g.items}
              value={c.relation ?? ''}
              labelOf={(r) => r}
              onChange={(r) => { if (r && r !== c.relation) void act(() => va.patchContact(c.id, { relation: r }), bn ? `সম্পর্ক রাখা হয়েছে: ${r}` : 'Relationship saved'); }}
            />
          </View>
        ))}
      </SheetRow>
      <SheetRow icon="card-account-details-outline" title={bn ? 'অন্য নাম বা ডাকনাম' : 'Other names'}
        value={aliasNow || (bn ? 'নেই — যোগ করতে চাপুন' : 'None — tap to add')} {...row('alias')}>
        <Text style={{ fontSize: 12.5, lineHeight: 18, color: k.pal.textSecondary }}>{bn ? 'এই মানুষকে আর যে নামে চেনেন, কমা দিয়ে লিখুন।' : 'Other names, separated by commas.'}</Text>
        <GlassInput value={aliasText ?? aliasNow} onChangeText={setAliasText} placeholder={bn ? 'যেমন: রহিম, বড় ভাই' : 'e.g. Rahim'} />
        <Pill
          tone="primary"
          icon="content-save-outline"
          label={bn ? 'রাখুন' : 'Save'}
          disabled={aliasText === null}
          onPress={() => void act(async () => { await va.setAliases(c.id, (aliasText ?? '').split(',').map((x) => x.trim()).filter(Boolean)); setAliasText(null); await aliases.reload(); }, bn ? 'রাখা হয়েছে' : 'Saved')}
        />
      </SheetRow>
      <ContactMemory contactId={c.id} open={openRow} onOpen={setOpenRow} />

      <SheetLabel>{bn ? 'উত্তর' : 'Replies'}</SheetLabel>
      <SheetRow icon="robot-outline" title={bn ? 'উত্তর কে দেবে' : 'Who answers'}
        value={modeMeta ? (bn ? `${modeMeta.bn} — ${modeMeta.hintBn}` : `${modeMeta.en} — ${modeMeta.hintEn}`) : (bn ? 'সবার নিয়মে' : 'General rule')} {...row('mode')}>
        <Choices<ModeKey>
          options={/* #68: owner uses only WhatsApp — Telegram hidden unless already chosen */ MODE_STRIP.filter((x) => x.key !== 'telegram' || modeNow === 'telegram').map((x) => x.key)}
          value={modeNow}
          labelOf={(key) => { const x = MODE_STRIP.find((y) => y.key === key)!; return bn ? x.bn : x.en; }}
          onChange={(key) => {
            if (busy || key === modeNow) return;
            const x = MODE_STRIP.find((y) => y.key === key)!;
            const ok = bn ? `${displayName(c)}: ${x.bn}` : `${displayName(c)}: ${x.en}`;
            if (key === 'owner') void act(() => va.patchContact(c.id, { state: 'owner' }), ok);
            else void act(() => va.patchContact(c.id, { mode: key, state: 'assistant' }), ok);
          }}
        />
      </SheetRow>
      <SheetRow icon="account-edit-outline" title={bn ? 'উত্তর লিখবে কে' : 'Who writes the reply'}
        value={bn ? `${ENGINE_LABEL[c.engine ?? 'combined'].bn} — ${ENGINE_HINT[(c.engine ?? 'combined')].bn}` : ENGINE_LABEL[c.engine ?? 'combined'].en} {...row('engine')}>
        <Choices<Engine>
          options={engineOptions}
          value={c.engine ?? 'combined'}
          labelOf={(e) => (bn ? ENGINE_LABEL[e].bn : ENGINE_LABEL[e].en)}
          onChange={(e) => {
            if (busy || e === (c.engine ?? 'combined')) return;
            void act(() => va.patchContact(c.id, { engine: e }), bn ? `উত্তর লিখবে: ${ENGINE_LABEL[e].bn}` : `Answers: ${ENGINE_LABEL[e].en}`);
          }}
        />
      </SheetRow>
      <SheetRow icon="swap-horizontal" title={bn ? 'বার্তা না গেলে অন্য উপায়' : 'If a message cannot go'}
        value={fallbackNow || (bn ? 'কোনোটা চালু নেই' : 'None on')} {...row('fallback')}>
        <Text style={{ fontSize: 12.5, lineHeight: 18, color: k.pal.textSecondary }}>{bn ? 'যেগুলো চালু রাখবেন, লেখার ঘরের নিচে সেগুলোর বোতাম আসবে।' : 'Buttons for the ones you keep on appear under the writing box.'}</Text>
        <Choices<FallbackMethod>
          multi
          options={FALLBACK_OPTIONS.map((o) => o.key)}
          value={fallbacks}
          labelOf={(key) => { const o = FALLBACK_OPTIONS.find((x) => x.key === key)!; return bn ? o.bn : o.en; }}
          onChange={toggleFallback}
        />
        {fallbacks.includes('auto') && !a11yOn ? (
          <Pill
            tone="gold"
            icon="cog-outline"
            label={bn ? 'ফোন নিজে পাঠানোর অনুমতি দিন' : 'Allow the phone to send by itself'}
            onPress={() => { if (!openAccessibilitySettings()) showSnackbar(bn ? 'পাতাটি খোলা যায়নি — ফোনের সেটিংস → “Accessibility” → “SUMONIX AI” চালু করুন' : 'Could not open it — go to Settings → Accessibility and turn on SUMONIX AI', 'danger'); }}
          />
        ) : null}
      </SheetRow>

      <SheetLabel>{bn ? 'আরও' : 'More'}</SheetLabel>
      <SheetRow icon="tag-outline" title={bn ? 'ট্যাগ' : 'Tags'}
        value={(c.tags ?? []).length ? (c.tags ?? []).map((t) => String(t)).join(', ') : (bn ? 'নেই' : 'None')} {...row('tags')}>
        <TagEditor tags={c.tags ?? []} onSave={(tags) => act(() => va.patchContact(c.id, { tags }))} />
      </SheetRow>
      <SheetRow icon="history" title={bn ? 'পুরোনো চ্যাট আনা ও শেখানো' : 'Old chats'}
        value={bn ? 'আগের চ্যাট আনুন, সহকারী তা থেকে শিখবে' : 'Bring in old chats to learn from'} {...row('history')}>
        <ChatTransfer contactId={c.id} isPrivate={isPrivateChat} onLearned={() => void detail.reload()} />
        <HistoryImport contactId={c.id} isPrivate={isPrivateChat} />
      </SheetRow>
    </>
  ) : null;

  // সহকারীর তৈরি উত্তর — লেখার ঘরের ঠিক উপরে সোনালি কার্ডে। পুরোনো খসড়ায় {owner}
  // থাকলেও দেখানো/শোনা/বদলানোর লেখায় আসল নামই থাকে।
  const draftCards = drafts.map((d) => {
    const isEditingThis = editingDraft?.id === d.id;
    const shownBody = fillOwner(d.body ?? '', ac?.owner_name, { assistant: ac?.assistant_name, replyBy: ac?.reply_by, bn });
    const whyOpen = draftWhyOpen === d.id;
    // Owner 2026-12-22: "একটা অলরেডি পাঠিয়ে দিয়েছে আর আরেকটি খসড়া" — when only the short "received" went out with this draft,
    // say so plainly: this is the REAL answer and it has not gone yet.
    const dAt = Date.parse(d.created_at ?? '');
    const ackWent = (detail.data?.messages ?? []).some((x) => x.reason === 'hold_ack' && ['sent', 'delivered', 'read'].includes(String(x.status))
      && Math.abs(Date.parse(x.created_at ?? '') - dAt) < 3 * 60e3);
    return (
      <Section key={d.id} tone="gold" icon="robot-outline" title={bn ? 'সহকারীর তৈরি উত্তর' : 'Reply the assistant prepared'} style={{ gap: 8, paddingVertical: 11 }}>
        {ackWent ? (
          <Text style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.semibold, color: k.pal.textSecondary }}>
            {bn ? "মানুষটিকে শুধু 'বার্তা পেয়েছি' জানানো হয়েছে। আসল উত্তর এটি — এখনো যায়নি; দেখে পাঠান বা বাদ দিন।"
              : "Only a short 'received' went out. This is the real answer — not sent yet; send it or drop it."}
          </Text>
        ) : null}
        {isEditingThis ? (
          <>
            <GlassInput value={editingDraft.text} onChangeText={(v) => setEditingDraft({ id: d.id, text: v })} multiline autoFocus />
            <Text style={{ fontSize: 11.5, lineHeight: 17, fontFamily: fonts.semibold, color: k.accent }}>{editedDraftTeachingNote(bn)}</Text>
          </>
        ) : (
          <ScrollView style={{ maxHeight: 132 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
            <Text style={{ fontSize: 14.5, lineHeight: 22, fontFamily: fonts.regular, color: k.pal.textPrimary }}>{shownBody}</Text>
          </ScrollView>
        )}
        {!isEditingThis ? (
          <View style={{ gap: 5 }}>
            <Text style={{ fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold, color: k.pal.textMuted }}>{bn ? 'অন্য সুরে আবার লিখুন' : 'Write again in another tone'}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Choices<DraftTone> scroll options={DRAFT_TONES.map((t) => t.key)} value={null} labelOf={(key) => { const t = DRAFT_TONES.find((x) => x.key === key)!; return bn ? t.bn : t.en; }} onChange={(t) => { if (!busy) writeDraft({ tone: t }); }} />
            </ScrollView>
          </View>
        ) : null}
        {d.note ? (
          <View style={{ gap: 4 }}>
            {d.note.startsWith('কেন অটো যায়নি:') ? (
              <View style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: k.soft, borderWidth: 1, borderColor: k.pal.glassBorder }}>
                <Text numberOfLines={whyOpen ? undefined : 2} style={{ fontSize: 12, lineHeight: 18, fontFamily: fonts.semibold, color: k.gold }}>
                  {d.note.split(' · ')[0]}
                </Text>
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: whyOpen }}
              onPress={() => setDraftWhyOpen(whyOpen ? null : d.id)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, alignSelf: 'flex-start', paddingRight: 8 }}
            >
              <Text style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold, color: k.pal.textSecondary }}>{bn ? 'বিস্তারিত কারণ' : 'Why this reply'}</Text>
              <AppIcon name={whyOpen ? 'chevron-up' : 'chevron-down'} size={16} color={k.pal.textSecondary} />
            </Pressable>
            {whyOpen ? <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textSecondary }}>{d.note}</Text> : null}
          </View>
        ) : null}
        {isEditingThis ? (
          <View style={{ flexDirection: 'row', gap: 7 }}>
            <Pill
              flex
              tone="primary"
              icon="send"
              label={bn ? 'বদলে পাঠান' : 'Save & send'}
              disabled={busy || !editingDraft.text.trim()}
              onPress={() => void act(async () => { await va.approve(d.id, editingDraft.text.trim()); setEditingDraft(null); }, editedDraftTeachingNote(bn))}
            />
            <Pill label={bn ? 'বাতিল' : 'Cancel'} disabled={busy} onPress={() => setEditingDraft(null)} />
          </View>
        ) : (
          <View style={{ gap: 7 }}>
            <Pill tone="primary" icon="send" label={bn ? 'ঠিক আছে, পাঠান' : 'Looks good, send'} disabled={busy} onPress={() => void act(() => va.approve(d.id), bn ? 'উত্তর পাঠানো হয়েছে' : 'Reply sent')} />
            <View style={{ flexDirection: 'row', gap: 7 }}>
              {shownBody.trim() ? <Pill flex icon="volume-high" label={bn ? 'শুনুন' : 'Listen'} disabled={busy} onPress={() => { void speakBriefing(shownBody.trim().slice(0, 600), false); }} /> : null}
              <Pill flex icon="pencil-outline" label={bn ? 'বদলান' : 'Edit'} disabled={busy} onPress={() => setEditingDraft({ id: d.id, text: shownBody })} />
              <Pill flex tone="danger" icon="close" label={bn ? 'ফেলুন' : 'Discard'} disabled={busy} onPress={() => setDiscardId(d.id)} />
            </View>
          </View>
        )}
      </Section>
    );
  });

  const goBack = () => { if (router.canGoBack()) router.back(); else router.replace('/' as never); };
  const helpers: { key: string; icon: IconName; label: string; active: boolean; onPress: () => void }[] = c ? [
    {
      key: 'tpl', icon: 'message-text-outline', label: bn ? 'তৈরি উত্তর' : 'Ready', active: toolsOpen && toolTab === 'tpl',
      onPress: () => { const next = !(toolsOpen && toolTab === 'tpl'); setToolTab('tpl'); setToolsOpen(next); },
    },
    ...(!c.is_family ? [{
      key: 'pro', icon: 'tag-outline' as IconName, label: bn ? 'দাম' : 'Price', active: toolsOpen && toolTab === 'pro',
      onPress: () => { const next = !(toolsOpen && toolTab === 'pro'); setToolTab('pro'); setToolsOpen(next); if (next && catalogItems.length === 0) void loadCatalog(''); },
    }] : []),
    {
      key: 'ai', icon: draftMeta ? 'refresh' : 'auto-fix', label: draftMeta ? (bn ? 'আরেকটি' : 'Another') : (bn ? 'লিখে দিক' : 'Write'), active: false,
      onPress: () => writeDraft(draftMeta ? { another: true } : undefined),
    },
    {
      key: 'voice', icon: 'volume-high', label: bn ? 'ভয়েস' : 'Voice', active: false,
      onPress: () => {
        if (isWhatsApp && text.trim()) sendVoiceNote();
        else if (text.trim()) void speakBriefing(text.trim().slice(0, 600), false);
        else router.push('/f0?voice=1' as never);
      },
    },
    { key: 'teach', icon: 'school-outline', label: bn ? 'শেখাও' : 'Teach', active: teachFormOpen, onPress: () => setTeachFormOpen((v) => !v) },
    { key: 'talk', icon: 'microphone-outline', label: bn ? 'কথা বলুন' : 'Talk', active: false, onPress: () => router.push('/f0?voice=1' as never) },
  ] : [];

  const composer = c ? (
    <View style={{ gap: 8 }}>
      {draftCards}

      {helpOpen ? (
        <Section style={{ gap: 10, paddingVertical: 11, paddingHorizontal: 10 }}>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {helpers.map((b) => (
              <ToolTile key={b.key} icon={b.icon} label={b.label} active={b.active} disabled={busy && b.key !== 'talk'} onPress={b.onPress} />
            ))}
          </View>
          <MediaRouteNote kind="voice" route={mediaRoute({ kind: 'voice', onDeviceReady, isPrivate: isPrivateChat, familyAiOn: familyAi, privateVoiceOn: privateVoice })} />
        </Section>
      ) : null}

      {teachFormOpen ? (
        <Section icon="school-outline" title={bn ? `${displayName(c)} সম্পর্কে শেখান` : `Teach about ${displayName(c)}`} hint={bn ? 'এক লাইনে লিখুন — যেমন: "ও সবসময় বাংলায় উত্তর চায়"।' : 'One line, e.g. "always wants Bangla replies".'}>
          <GlassInput value={teachText} onChangeText={setTeachText} multiline placeholder={bn ? 'যেমন: ওর দোকান সকাল ৯টায় খোলে…' : 'e.g. His shop opens at 9am…'} />
          <View style={{ flexDirection: 'row', gap: 7 }}>
            <Pill
              flex
              tone="primary"
              icon="school-outline"
              label={bn ? 'শেখান' : 'Teach'}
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
            <Pill flex label={bn ? 'বাতিল' : 'Cancel'} onPress={() => { setTeachFormOpen(false); setTeachText(''); }} />
          </View>
        </Section>
      ) : null}

      {toolsOpen ? (
        <Section style={{ gap: 10 }}>
          <Choices<ToolTab>
            options={(!c.is_family ? ['tpl', 'ai', 'pro'] : ['tpl', 'ai']) as ToolTab[]}
            value={toolTab}
            labelOf={(t) => (t === 'tpl' ? (bn ? 'তৈরি উত্তর' : 'Ready replies') : t === 'ai' ? (bn ? 'সহকারী লিখে দিক' : 'Assistant writes') : (bn ? 'পণ্যের দাম' : 'Prices'))}
            onChange={(t) => { setToolTab(t); if (t === 'pro' && catalogItems.length === 0) void loadCatalog(''); }}
          />
          {toolTab === 'tpl' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
              {(isPrivateChat ? PERSONAL_TEMPLATES : BUSINESS_TEMPLATES).map((qt) => (
                <Pill key={qt.label} label={qt.label} onPress={() => { setText(qt.text); setToolsOpen(false); }} />
              ))}
            </View>
          ) : null}
          {toolTab === 'ai' ? (
            <View style={{ gap: 7 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                {QUICK_AI_PROMPTS.map((qp) => (
                  <Pill key={qp.label} tone="soft" label={qp.label} disabled={busy} onPress={() => writeDraft({ customHint: qp.hint })} />
                ))}
              </View>
            </View>
          ) : null}
          {toolTab === 'pro' && !c.is_family ? (
            <View style={{ gap: 7 }}>
              <GlassInput value={catalogQ} onChangeText={(v) => void loadCatalog(v)} placeholder={bn ? 'পণ্যের নাম খুঁজুন (যেমন: চার্জার, ব্যানার)…' : 'Search product…'} />
              {catalogItems.length === 0 ? (
                <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No items found.'}</Text>
              ) : (
                catalogItems.slice(0, 5).map((it, idx) => (
                  <Pressable
                    key={`${it.name}-${idx}`}
                    accessibilityRole="button"
                    onPress={() => {
                      setText((prev) => (prev.trim() ? `${prev.trim()}\n${it.snippet}` : it.snippet));
                      setToolsOpen(false);
                      showSnackbar(bn ? `লেখার ঘরে বসানো হয়েছে: ${it.name}` : `Placed in the writing box: ${it.name}`, 'success');
                    }}
                    style={({ pressed }) => [{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.soft }, pressed && { opacity: 0.8 }]}
                  >
                    <Text style={{ fontSize: 13, lineHeight: 19, fontFamily: fonts.semibold, color: k.pal.textPrimary }}>{it.snippet}</Text>
                  </Pressable>
                ))
              )}
            </View>
          ) : null}
        </Section>
      ) : null}

      {draftMeta ? (
        <View style={{ gap: 5 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
            <AppBadge label={draftMeta.source === 'ai' ? (bn ? 'সহকারী লিখেছে' : 'Written by the assistant') : (bn ? 'আমার নিয়মে লেখা' : 'Written by my rules')} tone="primary" />
            {draftMeta.pattern ? <AppBadge label={bn ? `ধরন: ${draftMeta.pattern}` : draftMeta.pattern} tone="neutral" /> : null}
            <Choices<DraftTone> scroll options={DRAFT_TONES.map((t) => t.key)} value={draftMeta.tone} labelOf={(key) => { const t = DRAFT_TONES.find((x) => x.key === key)!; return bn ? t.bn : t.en; }} onChange={(t) => { if (!busy) writeDraft({ tone: t }); }} />
            {draftMeta.note ? (
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: metaWhyOpen }} onPress={() => setMetaWhyOpen((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 40, paddingHorizontal: 6 }}>
                <Text style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold, color: k.pal.textSecondary }}>{bn ? 'কেন এই উত্তর' : 'Why'}</Text>
                <AppIcon name={metaWhyOpen ? 'chevron-up' : 'chevron-down'} size={16} color={k.pal.textSecondary} />
              </Pressable>
            ) : null}
          </ScrollView>
          {draftMeta.note && metaWhyOpen ? <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textSecondary }}>{draftMeta.note}</Text> : null}
        </View>
      ) : null}

      {dictation.listening ? (
        <VoiceDictateBar
          bn={bn}
          level={dictation.level}
          elapsedSec={dictation.elapsedSec}
          onStop={dictation.stop}
          onCancel={dictation.cancel}
        />
      ) : null}

      {/* এক সারিতে: ✨ সাহায্য · লেখার ঘর + মাইক · পাঠান */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 7 }}>
        <RoundIcon icon={helpOpen ? 'close' : 'auto-fix'} tone={helpOpen ? 'primary' : 'soft'} size={48} accessibilityLabel={bn ? 'সহকারীর সাহায্য' : 'Assistant help'} onPress={() => setHelpOpen((v) => !v)} />
        <LinearGradient colors={k.inGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-end', borderRadius: 24, borderWidth: 1, borderColor: listening || text.trim() ? k.ctx.emerald.border : k.pal.glassBorder, paddingLeft: 15, paddingRight: 2 }}>
          <TextInput
            value={text}
            onChangeText={(v) => { setText(v); if (!v.trim()) { setDraftMeta(null); setDraftAvoid([]); setDraftVariant(0); } }}
            multiline
            placeholder={listening ? (bn ? 'বলুন, লেখা অটো উঠছে…' : 'Speak, words appear live…') : (bn ? 'বার্তা লিখুন…' : 'Write a message…')}
            placeholderTextColor={k.pal.textMuted}
            accessibilityLabel={bn ? 'বার্তা লিখুন' : 'Write a message'}
            scrollEnabled
            style={{ flex: 1, minWidth: 0, minHeight: 46, maxHeight: 138, paddingVertical: 11, color: k.pal.textPrimary, fontSize: 15.5, lineHeight: 22, fontFamily: fonts.regular, textAlignVertical: 'center' }}
          />
          <RoundIcon
            icon={listening ? 'stop' : 'microphone-outline'}
            tone={listening ? 'danger' : 'plain'}
            size={44}
            accessibilityLabel={listening ? (bn ? 'শোনা বন্ধ করুন' : 'Stop listening') : (bn ? 'মুখে বলে লিখুন' : 'Voice typing')}
            onPress={handleVoiceDictate}
          />
        </LinearGradient>
        <RoundIcon icon="send" tone="primary" size={48} accessibilityLabel={bn ? 'পাঠান' : 'Send'} disabled={!text.trim() || busy} onPress={() => { if (dictation.listening) dictation.stop(); sendSmart(); }} />
      </View>

      {text.trim() && fallbacks.length > 0 && ((fallbacks.includes('app') && chatPkg) || (fallbacks.includes('sms') && smsNumber) || (fallbacks.includes('auto') && chatPkg)) ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {fallbacks.includes('app') && chatPkg ? <Pill tone="soft" icon="open-in-new" label={bn ? 'অ্যাপে খুলে পাঠান' : 'Open in app'} disabled={busy} onPress={() => sendViaOpenApp(text, true)} /> : null}
          {fallbacks.includes('sms') && smsNumber ? <Pill icon="message-processing-outline" label={bn ? 'SMS পাঠান' : 'Send SMS'} disabled={busy} onPress={() => sendViaSms(text, true)} /> : null}
          {fallbacks.includes('auto') && chatPkg ? <Pill icon="robot-outline" label={bn ? 'ফোন নিজে পাঠাক' : 'Phone sends it'} disabled={busy} onPress={() => sendViaAutoClick(text, true)} /> : null}
        </ScrollView>
      ) : null}
    </View>
  ) : null;

  return (
    <Page
      title={c ? displayName(c) : (bn ? 'চ্যাট' : 'Chat')}
      subtitle={c ? [c.source_label || (bn ? CHANNEL[c.channel]?.bn : CHANNEL[c.channel]?.en) || c.channel, c.ago].filter(Boolean).join(' · ') : undefined}
      hideHeader
      scroll={false}
      // চ্যাটে নিচের ন্যাভ বার নেই — ৮px-ই যথেষ্ট।
      bottomPadding={8}
      onRefresh={detail.reload}
      refreshing={detail.loading && !!detail.data}
      footer={composer}
    >
      {/* উপরের অংশ: পেছনে · ছবি + নাম + অবস্থা (চাপলে তথ্য-পাতা) · কল · ⋮ */}
      <LinearGradient colors={k.inGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4, paddingVertical: 5, borderRadius: 20, borderWidth: 1, borderColor: k.pal.glassBorder }}>
        <RoundIcon icon="arrow-left" accessibilityLabel={bn ? 'পেছনে যান' : 'Back'} onPress={goBack} />
        {c ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? `${displayName(c)} — তথ্য দেখুন` : `${displayName(c)} — details`}
              onPress={() => setInfoOpen(true)}
              style={({ pressed }) => [{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 }, pressed && { opacity: 0.8 }]}
            >
              <View>
                <NocturneAvatar initials={initialOf(displayName(c))} size={42} />
                <View style={{ position: 'absolute', right: -3, bottom: -3, width: 19, height: 19, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: k.pal.bgCanvas1, backgroundColor: k.pal.bgCanvas1, overflow: 'hidden' }}>
                  <BrandLogo brand={brandFor(c.channel, c.phone)} size={14} />
                </View>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold, color: k.pal.textPrimary }}>{displayName(c)}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.state === 'owner' ? k.ctx.gold.base : c.mode === 'notify' ? k.ctx.ocean.base : k.ctx.emerald.base }} />
                  <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, lineHeight: 17, fontFamily: fonts.medium, color: k.pal.textMuted }}>
                    {c.state === 'owner' ? ownerStateText : (bn ? 'সহকারী নজরে রেখেছে' : 'Assistant is watching')}
                    {chatApp ? ` · ${chatApp}` : ''}{c.ago ? ` · ${c.ago}` : ''}
                  </Text>
                </View>
              </View>
            </Pressable>
            {/* শুধু আসল ফোন নম্বর থাকলেই কল — ই-মেইল বা পাতার নামের কোনো নম্বর নেই। */}
            {(c.channel === 'whatsapp' || c.channel === 'sms' || c.channel === 'notif') && /\d{6,}/.test((smsNumber || c.phone.split(':').slice(-1)[0] || '').replace(/[\s-]/g, '')) ? (
              <RoundIcon
                icon="phone-outline"
                accessibilityLabel={bn ? 'কল করুন' : 'Call'}
                onPress={() => {
                  const number = smsNumber || c.phone.split(':').slice(-1)[0] || c.phone;
                  const r = callDirect(number);
                  if (!r.ok) showSnackbar(bn ? 'কল করা যায়নি। নম্বরটি ঠিক আছে কি না দেখুন।' : 'Could not place the call. Please check the number.', 'danger');
                  else showSnackbar(bn ? 'কল হচ্ছে…' : 'Calling…', 'success');
                }}
              />
            ) : null}
            <ChatMenuButton
              contact={c}
              onChanged={() => void detail.reload()}
              size={23}
              onOpenInfo={() => setInfoOpen(true)}
              onOpenSearch={() => { setSearchOpen((v) => !v); if (searchOpen) setChatSearch(''); }}
              onOpenInApp={chatPkg ? () => {
                const res = openChat(chatPkg, chatName, '');
                if (res.how === 'none') showSnackbar(bn ? 'এই অ্যাপটি ফোনে খোলা যায়নি' : 'Could not open this app', 'danger');
              } : undefined}
            />
          </>
        ) : (
          <Text style={{ flex: 1, fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold, color: k.pal.textPrimary }}>{bn ? 'চ্যাট' : 'Chat'}</Text>
        )}
      </LinearGradient>

      <Status loading={detail.loading && !detail.data} error={detail.data ? null : detail.error} onRetry={detail.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />

      {/* #81: one clear line — who answers this person now; tap = this person's rules (relation, who answers, how to talk…) */}
      {c ? (() => {
        const st = replyStatus(c, bn);
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? `${st.text} — নিয়ম বদলাতে চাপুন` : `${st.text} — tap to change`}
            onPress={() => setInfoOpen(true)}
            style={({ pressed }) => [{ marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: k.pal.glassBorder }, pressed && { opacity: 0.8 }]}
          >
            <Text style={{ fontSize: 14, lineHeight: 20 }}>{st.dot}</Text>
            <Text numberOfLines={2} style={{ flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 19, fontFamily: fonts.semibold, color: k.pal.textPrimary }}>{st.text}</Text>
            <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.medium, color: k.accent }}>{bn ? 'নিয়ম ›' : 'Rules ›'}</Text>
          </Pressable>
        );
      })() : null}

      {/* সংক্ষেপে (owner 2026-12-22): মানুষটি কী চায় + তার বাকি কাজ + নোট — পুরো চ্যাট পড়ার আগেই। চাপলে সব খোলে। */}
      {c && (understood || openTasks.length > 0 || chatNotes.length > 0) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? `সহকারী যা বুঝেছে: ${understood}` : `Understood: ${understood}`}
          onPress={() => setSummaryOpen((v) => !v)}
          style={({ pressed }) => [{ marginTop: 8 }, pressed && { opacity: 0.85 }]}
        >
          <Section tone="emerald" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10 }}>
            <AppIcon name="lightbulb-on-outline" size={20} color={k.accent} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.bold, color: k.accent }}>{bn ? 'সংক্ষেপে' : 'In short'}</Text>
              {understood ? (
                <Text numberOfLines={summaryOpen ? undefined : 2} style={{ fontSize: 14.5, lineHeight: 21, fontFamily: fonts.medium, color: k.pal.textPrimary }}>{localizeMediaText(understood, bn)}</Text>
              ) : null}
              {!summaryOpen && (openTasks.length > 0 || chatNotes.length > 0) ? (
                <Text style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium, color: k.pal.textMuted }}>
                  {[openTasks.length > 0 ? (bn ? `বাকি কাজ ${num(openTasks.length, bn)}টি` : `${openTasks.length} open tasks`) : '',
                    chatNotes.length > 0 ? (bn ? `নোট ${num(chatNotes.length, bn)}টি` : `${chatNotes.length} notes`) : ''].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              {summaryOpen && openTasks.length > 0 ? (
                <View style={{ marginTop: 4, gap: 2 }}>
                  <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.bold, color: k.pal.textMuted }}>{bn ? 'বাকি কাজ' : 'Open tasks'}</Text>
                  {openTasks.slice(0, 5).map((t) => (
                    <Text key={t.id} style={{ fontSize: 13.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textPrimary }}>• {t.title}</Text>
                  ))}
                </View>
              ) : null}
              {summaryOpen && chatNotes.length > 0 ? (
                <View style={{ marginTop: 4, gap: 2 }}>
                  <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.bold, color: k.pal.textMuted }}>{bn ? 'নোট' : 'Notes'}</Text>
                  {chatNotes.slice(0, 3).map((x) => (
                    <Text key={x.id} style={{ fontSize: 13.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textPrimary }}>• {x.text}</Text>
                  ))}
                </View>
              ) : null}
            </View>
            <AppIcon name={summaryOpen ? 'chevron-up' : 'chevron-down'} size={20} color={k.accent} />
          </Section>
        </Pressable>
      ) : null}

      {c && pr ? (
        <View style={{ flex: 1, marginTop: 6 }}>
          <SamePersonBanner contactId={c.id} />
          <FlatList
            ref={listRef}
            data={displayMessages}
            keyExtractor={(m) => m.id}
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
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
                // rows have uneven heights, so the first jump can stop short: jump again after they have measured, then reveal
                settleTimerRef.current = setTimeout(() => {
                  listRef.current?.scrollToEnd({ animated: false });
                  settleTimerRef.current = setTimeout(() => {
                    listRef.current?.scrollToEnd({ animated: false });
                    nearBottomRef.current = true;
                    firstScrollRef.current = false;
                    setReadyCid(cid);
                  }, 90);
                }, 160);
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
                      <View style={{ paddingHorizontal: 13, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.pal.glassDeep }}>
                        <Text style={{ fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold, color: k.pal.textSecondary }}>{dayLabel}</Text>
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
                    onCallBack={canCallBack ? callBackNow : undefined}
                  />
                </View>
              );
            }}
            ListHeaderComponent={searchOpen ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 46, marginBottom: 4, borderRadius: 14, borderWidth: 1, borderColor: k.ctx.emerald.border, backgroundColor: k.pal.glassDeep }}>
                <AppIcon name="magnify" size={18} color={k.pal.textMuted} />
                <TextInput
                  value={chatSearch}
                  onChangeText={setChatSearch}
                  autoFocus
                  placeholder={bn ? 'এই চ্যাটে খুঁজুন…' : 'Search this chat…'}
                  placeholderTextColor={k.pal.textMuted}
                  style={{ flex: 1, minWidth: 0, fontSize: 14, fontFamily: fonts.medium, color: k.pal.textPrimary, paddingVertical: 8 }}
                />
                <RoundIcon icon="close" size={38} accessibilityLabel={bn ? 'খোঁজা বন্ধ' : 'Close search'} onPress={() => { setSearchOpen(false); setChatSearch(''); }} />
              </View>
            ) : null}
            ListEmptyComponent={(
              <View style={{ alignItems: 'center', paddingVertical: 28, paddingHorizontal: 24, gap: 8 }}>
                <View style={{ width: 54, height: 54, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: k.ctx.emerald.soft, borderWidth: 1, borderColor: k.ctx.emerald.border }}>
                  <AppIcon name="message-text-outline" size={26} color={k.accent} />
                </View>
                <Text style={{ textAlign: 'center', fontSize: 15, lineHeight: 22, fontFamily: fonts.bold, color: k.pal.textPrimary }}>
                  {chatSearch.trim() ? (bn ? 'এই শব্দে কোনো বার্তা মেলেনি' : 'No message matches that word') : (bn ? 'এখনো কোনো বার্তা নেই' : 'No messages yet')}
                </Text>
                <Text style={{ textAlign: 'center', fontSize: 13, lineHeight: 20, fontFamily: fonts.medium, color: k.pal.textMuted }}>
                  {chatSearch.trim() ? (bn ? 'অন্য শব্দ লিখে খুঁজে দেখুন।' : 'Try another word.') : (bn ? 'নিচে লিখে বা মুখে বলে প্রথম বার্তাটি পাঠান।' : 'Write below, or speak, to send the first message.')}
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
                colors={[k.ctx.emerald.base]}
                progressBackgroundColor={k.pal.bgCanvas2}
                tintColor={k.ctx.emerald.base}
              />
            )}
          />
          {/* নিচে যাওয়ার তীর — উপরে উঠে পুরোনো বার্তা পড়লেই দেখায়। */}
          {showScrollDown ? (
            <View style={{ position: 'absolute', right: 10, bottom: 12 }}>
              <RoundIcon icon="arrow-down" tone="soft" size={46} accessibilityLabel={bn ? 'সবশেষ বার্তায় যান' : 'Go to latest message'} onPress={() => { nearBottomRef.current = true; setShowScrollDown(false); listRef.current?.scrollToEnd({ animated: true }); }} />
            </View>
          ) : null}
          <AppConfirmDialog
            visible={!!discardId}
            danger
            icon="delete-outline"
            title={bn ? 'উত্তরটি ফেলে দেবেন?' : 'Discard this reply?'}
            description={bn ? 'সহকারীর তৈরি এই উত্তরটি মুছে যাবে। সহকারী শিখে নেবে, এমন উত্তর আর লিখবে না।' : 'This prepared reply will be removed.'}
            confirmLabel={bn ? 'হ্যাঁ, ফেলে দিন' : 'Discard'}
            cancelLabel={bn ? 'না' : 'No'}
            onCancel={() => setDiscardId(null)}
            onConfirm={() => {
              const mid = discardId;
              setDiscardId(null);
              if (mid) void act(() => va.discard(mid), bn ? 'উত্তরটি ফেলে দেওয়া হয়েছে' : 'Reply discarded');
            }}
          />
        </View>
      ) : null}
      {infoOpen && c && pr ? (
        <ChatInfoSheet contact={c} pr={pr} familyAi={familyAi} isPrivate={isPrivateChat} onClose={() => setInfoOpen(false)}>
          {infoBody}
        </ChatInfoSheet>
      ) : null}
    </Page>
  );
}

/**
 * তথ্য-পাতা — নিচ থেকে ওঠা কাচের পাতা। ওপরে মানুষটির ছবি, নাম, কোন মাধ্যম;
 * তারপর এক নজরে ব্যাজ (জরুরি, ভাগ, পরিবার…), গোপনীয়তার কথা, আর children-এর সব অংশ।
 * লেখা কখনো কাটে না — সব লেখা ভাঁজ হয়ে নামে।
 */
function ChatInfoSheet({ contact: c, pr, familyAi, isPrivate, onClose, children }: {
  contact: Contact;
  pr: PriorityMeta;
  familyAi: boolean;
  isPrivate: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { bn } = useKit();
  const k = useChatColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const cat = categoryMeta(c.category);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end' }} behavior="padding">
        <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(4, 8, 16, 0.62)' }} onPress={onClose} accessibilityRole="button" accessibilityLabel={bn ? 'বন্ধ' : 'Close'} />
        <View style={{ maxHeight: height * 0.88, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, borderBottomWidth: 0, borderColor: k.pal.glassBorder, backgroundColor: k.dark ? '#0B1421' : '#F7FBFC', paddingTop: 8 }}>
          <View style={{ width: 44, height: 4, borderRadius: 99, backgroundColor: k.pal.glassBorder, alignSelf: 'center', marginBottom: 8 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: k.pal.glassBorder }}>
            <NocturneAvatar initials={initialOf(displayName(c))} size={46} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={2} style={{ fontSize: 17, lineHeight: 23, fontFamily: fonts.displayBold, color: k.pal.textPrimary }}>{displayName(c)}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <BrandLogo brand={brandFor(c.channel, c.phone)} size={14} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, lineHeight: 17, fontFamily: fonts.medium, color: k.pal.textMuted }}>{[brandName(brandFor(c.channel, c.phone)), identLine(c)].filter(Boolean).join(' · ')}</Text>
              </View>
            </View>
            <RoundIcon icon="close" tone="soft" size={42} accessibilityLabel={bn ? 'বন্ধ' : 'Close'} onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={{ gap: 9, paddingHorizontal: 14, paddingTop: 14, paddingBottom: Math.max(24, insets.bottom + 16) }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <AppBadge label={bn ? pr.bn : pr.en} tone={pr.tone} />
                {cat ? <AppBadge label={bn ? cat.bn : cat.en} tone={cat.tone} /> : null}
                {c.is_vip ? <AppBadge label={bn ? 'গুরুত্বপূর্ণ' : 'Important'} tone="warning" /> : null}
                {c.is_family && c.category !== 'family' ? <AppBadge label={bn ? 'পরিবার' : 'Family'} tone="success" /> : null}
                {c.is_blocked ? <AppBadge label={bn ? 'ব্লক করা' : 'Blocked'} tone="danger" /> : null}
                {c.category === 'spam' ? <AppBadge label={bn ? 'অদরকারি' : 'Spam'} tone="warning" /> : null}
              </View>
              {/* one status card: who is answering now (the main fact) and how urgent this person is */}
              <View style={{ gap: 8, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.soft }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9 }}>
                  <Text style={{ fontSize: 14, lineHeight: 20 }}>{replyStatus(c, bn).dot}</Text>
                  <Text style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, fontFamily: fonts.bold, color: k.pal.textPrimary }}>{replyStatus(c, bn).text}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9 }}>
                  <AppIcon name="alert-circle-outline" size={16} color={k.pal.textMuted} />
                  <Text style={{ flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium, color: k.pal.textSecondary }}>
                    {bn ? `কতটা জরুরি: ${pr.explainBn}` : `Urgency: ${pr.explainEn}`}
                  </Text>
                </View>
              </View>
              {isPrivate ? (
                <Section tone="ocean" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9, paddingVertical: 10 }}>
                  <AppIcon name="shield-lock-outline" size={17} color={k.dark ? k.ctx.ocean.hi : '#0369A1'} />
                  <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 20, fontFamily: fonts.semibold, color: k.pal.textPrimary }}>
                    {c.is_family && familyAi
                      ? (bn ? 'পরিবারের চ্যাটেও সহকারী উত্তর দিতে পারবে, কারণ নিয়মে তা চালু আছে।' : 'The assistant may reply in this family chat, as allowed in Rules.')
                      : (bn ? 'এটি ব্যক্তিগত চ্যাট। সহকারী নিজে উত্তর দেবে না, শুধু আপনি চাইলে উত্তর লিখে রাখবে।' : 'This is a private chat. The assistant will not reply by itself; it only prepares replies when you ask.')}
                  </Text>
                </Section>
              ) : null}
              {children}
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
