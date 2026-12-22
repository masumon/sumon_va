import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon, type IconName } from '../src/ui/AppIcon';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshNumber, formatBangladeshTime } from '../src/i18n/date-time';
import { fonts } from '../src/theme';
import { localizeMediaText } from '../src/va/mediaText';
import {
  ContextBadge, GlassCard, GlowDivider, HeroBento, NocturneButton, NocturneSheet, NocturneStrip, PulseRail,
  SquareActionCard, SquareIconBox, useNocturnePalette, type PulseRailNode,
} from '../src/ui/nocturne/NocturnePrimitives';
import { SvgCircleRing, SvgMultiDonut } from '../src/ui/nocturne/NocturneCharts';
import { va, clearApiCache, type Contact, errTone } from '../src/va/api';
import { activeRoleNames } from '../src/va/roles';
import { useLoad } from '../src/va/hooks';
import { num } from '../src/va/bd';
import { useShell } from '../src/va/shell';
import { snapshotAgeLabel, stalenessLevel } from '../src/va/staleness';
import { Page, Status } from '../src/va/Page';
import { DecisionCard } from '../src/va/DecisionCard';
import { decisionList } from '../src/va/homeDecisions';
import { KEPT_MODULES } from '../src/va/modules';
import { PERMISSIONS } from '../src/va/permissions';
import { HELD_P45_BN, HELD_P45_EN, PRESENCE, assistantPower, displayName } from '../src/va/labels';
import { getStatus, testAlert } from '../modules/va-bridge';
import { VoiceConversationModal } from '../src/va/VoiceConversation';
import { HelperLinks } from '../src/va/ui/HelperLinks';

/**
 * SUMONIX AI — হোম / ওনার কমান্ড (1:1 with renderHome() in docs/new impliment/sumonix-ai-app-final.html):
 * status strip → pulse rail → P1 card → hero bento + ring → asymmetric bento → context donut →
 * owner approval queue → glow divider + square action cards. Every number is real server data;
 * everything the old home could do is kept under "আরও দেখুন".
 */

const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);
const go = (href: string, params?: Record<string, string>) => router.push((params ? { pathname: href, params } : href) as never);

const FOR = [
  { k: '', bn: 'পরের সময়সূচি পর্যন্ত', en: 'Until the schedule changes', min: 0 },
  { k: '30', bn: '৩০ মিনিট', en: '30 min', min: 30 },
  { k: '60', bn: '১ ঘণ্টা', en: '1 hour', min: 60 },
  { k: '120', bn: '২ ঘণ্টা', en: '2 hours', min: 120 },
];

function greeting(bn: boolean): string {
  const h = new Date().getHours();
  return bn
    ? (h >= 20 || h < 5 ? 'শুভ রাত্রি' : h < 12 ? 'আসসালামু আলাইকুম, শুভ সকাল' : h < 16 ? 'আসসালামু আলাইকুম' : h < 18 ? 'শুভ বিকাল' : 'শুভ সন্ধ্যা')
    : (h >= 20 || h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');
}

/** A phone number with the middle hidden ("01842308832" → "01842••••832"). */
function maskPhone(p: string): string {
  const d = p.replace(/\D/g, '');
  if (d.length < 8) return p;
  return `${d.slice(0, 5)}••••${d.slice(-3)}`;
}

/** Small pill used in the status sheet (Nocturne chip look). */
function Pill({ label, on, onPress, disabled }: { label: string; on: boolean; onPress: () => void; disabled?: boolean }) {
  const { pal, ctx } = useNocturnePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.pill, { borderColor: on ? ctx.emerald.border : pal.glassBorder, backgroundColor: on ? ctx.emerald.soft : pal.glass }, pressed && { opacity: 0.75 }]}
    >
      <Text style={[s.pillText, { color: on ? ctx.emerald.hi : pal.textPrimary }]}>{on ? '✓ ' : ''}{label}</Text>
    </Pressable>
  );
}

function SectionTitle({ title, right }: { title: string; right?: ReactNode }) {
  const { pal } = useNocturnePalette();
  return (
    <View style={s.secRow}>
      <Text style={[s.secTitle, { color: pal.textPrimary }]}>{title}</Text>
      {right}
    </View>
  );
}

/** One plain row (icon box · label/value · badge ›) used for the assistant state list. */
function StateRow({ icon, label, value, badge, ok, onPress, first }: { icon: Parameters<typeof AppIcon>[0]['name']; label: string; value: string; badge: string; ok: boolean; onPress: () => void; first: boolean }) {
  const { pal, ctx } = useNocturnePalette();
  const tone = ok ? ctx.emerald : ctx.gold;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.stateRow, !first && { borderTopWidth: 1, borderTopColor: pal.glassBorder }, pressed && { opacity: 0.75 }]}>
      <View style={[s.stateIc, { backgroundColor: tone.soft, borderColor: tone.border }]}>
        <AppIcon name={icon} size={18} color={tone.hi} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.stateLabel, { color: pal.textPrimary }]}>{label}</Text>
        <Text style={[s.stateValue, { color: pal.textSecondary }]}>{value}</Text>
      </View>
      <ContextBadge tone={ok ? 'emerald' : 'gold'} label={badge} />
    </Pressable>
  );
}

/** "আরও দেখুন" → business: orders, bookings, new buyers, applications + latest work enquiries. Mounted only when open. */
function HomeBusiness() {
  const { bn, pal, ctx } = useNocturnePalette();
  const n = (v: number) => formatBangladeshNumber(v, bn ? 'bn' : 'en');
  const work = useLoad(() => va.contacts('business'), 'contacts:business-home', 60000);
  const biz = useLoad(() => va.business(), 'business');
  const items = work.data?.items ?? [];
  const tiles = biz.data?.available ? [
    { t: bn ? 'বাকি অর্ডার' : 'Orders', v: biz.data.pending_orders ?? 0, href: '/coex' },
    { t: bn ? 'বাকি বুকিং' : 'Bookings', v: biz.data.pending_bookings ?? 0, href: '/coex' },
    { t: bn ? 'নতুন খদ্দের' : 'New leads', v: biz.data.new_leads ?? 0, href: '/inbox' },
    { t: bn ? 'আবেদন' : 'Applications', v: biz.data.new_applications ?? 0, href: '/inbox' },
  ] : [];
  return (
    <GlassCard tone="gold" style={{ gap: 9 }}>
      <SectionTitle
        title={bn ? 'ব্যবসার খোঁজ' : 'Business'}
        right={<NocturneButton size="sm" variant="secondary" label={bn ? 'সব দেখুন' : 'See all'} onPress={() => go('/inbox', { view: 'business' })} />}
      />
      {tiles.length ? (
        <View style={s.tileGrid}>
          {tiles.map((x) => (
            <Pressable key={x.t} accessibilityRole="button" onPress={() => go(x.href, x.href === '/inbox' ? { view: 'business' } : undefined)}
              style={({ pressed }) => [s.tile, { borderColor: ctx.gold.border, backgroundColor: pal.glass }, pressed && { opacity: 0.8 }]}>
              <Text style={[s.tileVal, { color: x.v ? ctx.gold.hi : pal.textPrimary }]}>{n(x.v)}</Text>
              <Text style={[s.tileLbl, { color: pal.textSecondary }]}>{x.t}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {items.length === 0 ? (
        <Text style={[s.muted, { color: pal.textMuted }]}>
          {work.loading && !work.data ? (bn ? 'দেখে নিচ্ছি…' : 'Checking…') : (bn ? 'নতুন কাজের খোঁজ নেই' : 'No new work enquiries')}
        </Text>
      ) : items.slice(0, 5).map((x: Contact) => (
        <Pressable key={x.id} accessibilityRole="button" onPress={() => openContact(x)} style={({ pressed }) => [s.bizRow, { borderTopColor: pal.glassBorder }, pressed && { opacity: 0.75 }]}>
          <Text numberOfLines={1} style={[s.stateLabel, { color: pal.textPrimary }]}>{displayName(x)}</Text>
          <Text numberOfLines={1} style={[s.stateValue, { color: pal.textSecondary }]}>{/* #46: phone/WhatsApp placeholders in plain Bangla */ localizeMediaText(x.need || x.summary || x.preview, true).replace(/\.(zip|rar|apk|exe|msi|pdf|docx?|xlsx?)$/iu, (e) => ` (${e.slice(1).toUpperCase()} ফাইল)`)}</Text>
        </Pressable>
      ))}
    </GlassCard>
  );
}

/** Isolated 30s clock for "last updated" age so the whole HomeScreen never re-renders on every tick. */
function FreshnessNote({ updatedAt, fails, bn, n }: { updatedAt: number | null; fails: number; bn: boolean; n: (v: number) => string }) {
  const { pal, ctx } = useNocturnePalette();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  const age = snapshotAgeLabel(updatedAt, nowMs, bn, n);
  const stale = fails > 0 || stalenessLevel(updatedAt, nowMs) === 'old';
  return (
    <Text accessibilityLiveRegion="polite" style={[s.meta, { color: stale ? ctx.gold.hi : pal.textMuted }]}>
      {fails > 0
        ? (bn ? `⚠ সহকারীর সাথে যোগাযোগ হচ্ছে না — শেষ হালনাগাদ ${age}` : `⚠ Cannot reach the assistant — last updated ${age}`)
        : (bn ? `শেষ হালনাগাদ: ${age}` : `Last updated: ${age}`)}
    </Text>
  );
}

/** One expandable row in the dashboard "ভাই, কে কী জানালেন" feed (clear hierarchy, never hides long messages). */
function DashboardFeedRow({ contact, first, bn, onOpen }: { contact: Contact; first: boolean; bn: boolean; onOpen: (c: Contact) => void }) {
  const { pal, ctx } = useNocturnePalette();
  const [expanded, setExpanded] = useState(false);
  const who = displayName(contact);
  const msgText = (contact.need || contact.summary || contact.preview || '').trim();
  const fullText = bn
    ? (msgText ? `ভাই, ${who} জানিয়েছেন: ${msgText}` : `ভাই, ${who} নতুন বার্তা পাঠিয়েছেন — খুলে দেখুন।`)
    : `${who}: ${msgText || 'Sent a new message — tap to open.'}`;
  const isLong = fullText.length > 105;
  const isFam = contact.is_family || contact.category === 'family';
  const isUrg = (contact.priority ?? 5) <= 2;
  const badgeTone = isUrg ? 'danger' : isFam ? 'ocean' : 'gold';
  const badgeLabel = isUrg ? (bn ? 'জরুরি' : 'Urgent') : isFam ? (bn ? 'পরিবার' : 'Family') : (bn ? 'অপেক্ষমাণ' : 'Waiting');
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onOpen(contact)}
      style={({ pressed }) => [
        { gap: 5, paddingTop: first ? 2 : 10, borderTopWidth: first ? 0 : 1, borderTopColor: pal.glassBorder },
        pressed && { opacity: 0.78 },
      ]}
    >
      <View style={s.secRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
          <ContextBadge tone={badgeTone} label={badgeLabel} />
          <Text numberOfLines={1} style={[s.feedTitle, { color: pal.textPrimary, flex: 1 }]}>{who}</Text>
        </View>
        {contact.ago ? <Text style={[s.meta, { color: pal.textMuted, flexShrink: 0 }]}>{contact.ago}</Text> : null}
      </View>
      <Text numberOfLines={expanded ? undefined : 2} style={[s.feedBody, { color: pal.textSecondary }]}>{fullText}</Text>
      {isLong ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={8}
          onPress={() => setExpanded((v) => !v)}
          style={{ alignSelf: 'flex-start', paddingVertical: 2 }}
        >
          <Text style={[s.link, { color: ctx.emerald.hi }]}>
            {expanded ? (bn ? 'ছোট করে দেখুন ▴' : 'Show less ▴') : (bn ? 'পুরোটা পড়ুন ▾' : 'Read more ▾')}
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

export default function HomeScreen() {
  const { bn, pal, ctx } = useNocturnePalette();
  const language = bn ? 'bn' : 'en';
  const { showSnackbar } = useAppFeedback();
  const openGuide = useShell((st) => st.openGuide);
  const [statusOpen, setStatusOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mountMs] = useState(() => Date.now());
  // Wave 1 (above-the-fold critical): overview, status config, urgent, family, drafts
  const overview = useLoad(() => va.overview(), 'overview', 30000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);
  const family = useLoad(() => va.contacts('family'), 'family', 60000);
  const urgent = useLoad(() => va.contacts('urgent'), 'urgent', 60000);
  const drafts = useLoad(() => va.contacts('drafts'), 'drafts-home', 60000);
  // #54: the tasks the assistant proposed also wait for the owner's OK — counted here as on the follow-up page
  const followUp = useLoad(() => va.followUp(), 'follow-up', 60000);
  const proposedN = followUp.data?.proposed ?? 0;
  // Owner wish 2026-12-22 ("আজকের কাজ"): today's and late tasks by name, on Home. Dhaka day by a fixed +6 h (no Intl time zones needed).
  const dhakaDay = (ms: number) => new Date(ms + 6 * 3600e3).toISOString().slice(0, 10);
  const todayTasks = (followUp.data?.next ?? []).filter((t) => t.late || (t.due_at && dhakaDay(Date.parse(t.due_at)) === dhakaDay(mountMs))).slice(0, 3);
  // Wave 2 (below-the-fold charts & summary): starts right after overview arrives so DB pool isn't saturated on cold open
  const wave2 = Boolean(overview.data);
  const business = useLoad(() => va.contacts('business'), 'contacts:business-home', 60000, { enabled: wave2 });
  const bizHome = useLoad(() => va.business(), 'business', undefined, { enabled: wave2 });
  const spamHome = useLoad(() => va.contacts('spam'), 'contacts:spam-home', 60000, { enabled: wave2 });
  const everyone = useLoad(() => va.contacts('all'), 'contacts:all-home', 120000, { enabled: wave2 });
  const aiHub = useLoad(() => va.aiHub(), 'ai-hub', 60000, { enabled: wave2 });
  const [busy, setBusy] = useState(false);
  const [forKey, setForKey] = useState('');
  const bridge = getStatus();
  const n = (v: number) => formatBangladeshNumber(v, language);
  const o = overview.data;
  const c = cfg.data?.config;
  const power = assistantPower(o);
  const auto = power === 'auto';
  const oAi = o?.ai_status || o?.ai || null;
  const offReasons: string[] = !o ? [] : [
    ...(!o.enabled ? [bn ? 'সহকারীর মূল সুইচ বন্ধ — কোনো বার্তা পড়া হচ্ছে না' : 'Main switch is off — no message is read'] : []),
    ...(o.enabled && o.mode !== 'auto' ? [bn ? 'শুধু খসড়া মোড — কাউকে নিজে উত্তর যাচ্ছে না' : 'Drafts only — nobody gets a reply'] : []),
    ...(oAi && oAi.enabled === false ? [bn ? 'AI বন্ধ — বার্তা ও ভয়েস ঠিকমতো বোঝা যাচ্ছে না' : 'AI is off — messages and voice are not understood'] : []),
    ...(oAi && oAi.enabled !== false && oAi.family_ai === false ? [bn ? 'পরিবারের বার্তায় AI বন্ধ — মা, ভাই-বোনকে নিজে উত্তর যাবে না' : 'AI is off for family chats'] : []),
    ...(o.urgent_only_role ? [bn ? '"শুধু জরুরি" ভূমিকা চালু — সাধারণ বার্তার উত্তর আপনার কাছে আটকে থাকছে' : '"Urgent only" role is on — normal replies are held for you'] : []),
  ];
  const setupNeeded = PERMISSIONS.filter((p) => p.grade === 'must').some((p) => !p.ok(bridge));
  const nowKey = o?.status_now?.key ?? cfg.data?.status_now?.key ?? c?.status.key ?? 'free';
  const status = c?.statuses.find((x) => x.key === nowKey);
  const nowLabel = o?.status_now?.label || status?.label;
  const rawName = (c?.owner_name || bridge.accountName || '').trim();
  const first = /^admin$/i.test(rawName) ? '' : rawName.split(' ')[0];
  const held = o?.alerts_held?.count ?? 0;
  const urgentTotal = o?.urgent_total ?? (o?.urgent ?? 0) + held;
  const heldReason = o?.alerts_held?.reason?.trim()
    || [...new Set((o?.alerts_held?.items ?? []).map((i) => i.why?.trim()).filter((w): w is string => !!w))].join(' · ');
  const aiStatus = o?.ai_status ?? o?.ai ?? null;
  const hubConns = Array.isArray(aiHub.data?.connections) ? aiHub.data.connections : null;
  const aiOkCount = hubConns
    ? hubConns.filter((x) => x.enabled && x.status === 'ok').length
    : (typeof aiHub.data?.working === 'number' ? aiHub.data.working : (aiStatus?.working ?? null));
  const aiLimitCount = hubConns ? hubConns.filter((x) => x.enabled && x.status === 'limit').length : 0;
  const waWatched = bridge.notificationAccess && bridge.packages.some((p) => p.includes('whatsapp'));
  const lastKnown = !o ? overview.countsSnapshot : null;
  const decisions = decisionList(family.data?.items ?? [], urgent.data?.items ?? [], drafts.data?.items ?? []);

  // Honest "handled by itself" ring: replies sent today ÷ (sent + still waiting on the owner).
  const sent = o?.sent_today ?? 0;
  const handledPct = o ? Math.round((sent / Math.max(1, sent + (o.drafts ?? 0) + (o.waiting ?? 0))) * 100) : 0;

  // Context split from real contact counts (no invented percentages).
  const famN = family.data?.total ?? 0;
  const bizN = business.data?.total ?? 0;
  const allN = everyone.data?.total ?? 0;
  const spamN = spamHome.data?.total ?? 0;
  const personalN = Math.max(0, allN - famN - bizN - spamN);
  const splitTotal = famN + bizN + spamN + personalN;
  const pct = (v: number) => (splitTotal ? Math.round((v / splitTotal) * 100) : 0);
  const split = [
    { lbl: bn ? 'ABO বিজনেস' : 'ABO business', v: bizN, color: '#F59E0B', dot: ctx.gold.base, view: 'business' },
    { lbl: bn ? 'ব্যক্তিগত ও বন্ধু' : 'Personal & friends', v: personalN, color: '#10B981', dot: ctx.emerald.base, view: 'personal' },
    { lbl: bn ? 'পরিবার ও প্রাইভেট' : 'Family & private', v: famN, color: '#38BDF8', dot: ctx.ocean.base, view: 'family' },
    { lbl: bn ? 'ব্লকড / স্প্যাম' : 'Blocked / spam', v: spamN, color: '#F87171', dot: ctx.danger.base, view: 'spam' },
  ];

  const powerLabel = !o
    ? (bn ? 'দেখে নিচ্ছি…' : 'Checking…')
    : power === 'stopped' ? (bn ? 'সহকারী থামানো আছে' : 'Assistant stopped')
      : power === 'off' ? (bn ? 'সহকারী বন্ধ' : 'Assistant off')
        : auto ? (bn ? 'সহকারী চালু • নিজে উত্তর দিচ্ছে' : 'Assistant on • Replying by itself')
          : (bn ? 'সহকারী চালু • আপনার অনুমতিতে উত্তর' : 'Assistant on • Replies after your OK');

  const summary = !o
    ? (bn ? 'আপনার বার্তাগুলো দেখে নিচ্ছি…' : 'Checking your messages…')
    : bn
      ? `আসসালামু আলাইকুম ${first ? `${first} ` : ''}ভাই! আজ WhatsApp-এ সহকারী ${n(sent)}টি উত্তর পাঠিয়েছে — ${n(decisions.length + proposedN)}টি অনুমোদন বাকি, ${n(o.waiting)}টি বার্তার উত্তর বাকি এবং ${bizHome.data?.available ? `ABO-তে ${n(bizHome.data.pending_orders ?? 0)}টি অর্ডার চলমান।` : `${n(Math.max(0, o.tasks_open - proposedN))}টি কাজ চলমান।`}`
      : `${first ? `${first}, ` : ''}today the assistant sent ${sent} replies — ${decisions.length + proposedN} approvals pending, ${o.waiting} waiting, ${Math.max(0, o.tasks_open - proposedN)} open tasks.`;

  const { reload: reloadOverview } = overview;
  const { reload: reloadCfg } = cfg;
  const { reload: reloadAiHub } = aiHub;
  const { reload: reloadFamily } = family;
  const { reload: reloadUrgent } = urgent;
  const { reload: reloadDrafts } = drafts;
  const { reload: reloadBusiness } = business;
  const { reload: reloadEveryone } = everyone;
  const reloadAll = useCallback(() => {
    void reloadOverview(); void reloadCfg(); void reloadAiHub();
    void reloadFamily(); void reloadUrgent(); void reloadDrafts(); void reloadBusiness(); void reloadEveryone();
  }, [reloadOverview, reloadCfg, reloadAiHub, reloadFamily, reloadUrgent, reloadDrafts, reloadBusiness, reloadEveryone]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      clearApiCache();
      useShell.getState().refresh();
      await Promise.all([overview.reload(), cfg.reload(), drafts.reload(), family.reload(), urgent.reload()]);
      if (ok) showSnackbar(ok, 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  const setStatus = (key: string) => {
    const mins = FOR.find((f) => f.k === forKey)?.min ?? 0;
    setStatusOpen(false);
    void run(async () => {
      const until = key === 'free' || !mins ? null : new Date(Date.now() + mins * 60_000).toISOString();
      await va.saveAssistantConfig({ status: { key, until, custom: '' } });
    }, bn ? 'আপনার অবস্থা বদলানো হয়েছে' : 'Status updated');
  };

  const rail: PulseRailNode[] = [
    { id: 'voice', label: bn ? 'কথা বলুন' : 'Talk', icon: 'mic', grad: ['#10B981', '#F59E0B'], fg: ctx.emerald.hi, onPress: () => setVoiceOpen(true) },
    { id: 'inbox', label: bn ? 'ইনবক্স' : 'Inbox', icon: 'whatsapp', grad: ['#10B981', '#34D399'], fg: ctx.emerald.hi, pip: o?.waiting, onPress: () => go('/inbox') },
    { id: 'abo', label: bn ? 'দোকান' : 'Shop', icon: 'store', grad: ['#F59E0B', '#D97706'], fg: ctx.gold.hi, onPress: () => go('/shop') },
    { id: 'alerts', label: bn ? 'জরুরি' : 'Urgent', icon: 'bell', grad: ['#F87171', '#F59E0B'], fg: ctx.danger.hi, pip: urgentTotal, onPress: () => go('/alerts') },
    { id: 'contacts', label: bn ? 'সম্পর্ক' : 'Relations', icon: 'users', grad: ['#0E7490', '#38BDF8'], fg: ctx.ocean.hi, onPress: () => go('/profile') },
    { id: 'tasks', label: bn ? 'কাজ' : 'Tasks', icon: 'shield', grad: ['#0E7490', '#10B981'], fg: ctx.emerald.hi, pip: o?.tasks_late, onPress: () => go('/tasks') },
    { id: 'brain', label: bn ? 'বুদ্ধি' : 'Brain', icon: 'cpu', grad: ['#10B981', '#0E7490'], fg: ctx.emerald.hi, onPress: () => go('/ai-audit') },
    { id: 'settings', label: bn ? 'সেটিংস' : 'Settings', icon: 'settings', grad: ['#38BDF8', '#10B981'], fg: ctx.ocean.hi, onPress: () => go('/settings') },
  ];

  const p1First = o?.alerts_held?.items?.[0] ?? null;
  const urgentFirst = urgent.data?.items?.[0] ?? null;

  return (
    <Page
      title={bn ? 'হোম' : 'Home'}
      hideHeader
      onRefresh={reloadAll}
      refreshing={!!o && (overview.loading || family.loading || urgent.loading || drafts.loading)}
    >
      <Status loading={overview.loading && !o} error={o ? null : overview.error} onRetry={overview.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />

      {/* Owner 2026-12-22: when anything keeps the assistant from answering by itself, say so loudly — with a one-tap fix. */}
      {o && power !== 'stopped' && offReasons.length ? (
        <GlassCard tone="danger" style={{ gap: 8 }}>
          <ContextBadge tone="danger" label={bn ? 'সহকারী এখন নিজে উত্তর দিচ্ছে না' : 'Assistant is not answering by itself'} />
          {offReasons.map((r) => (
            <Text key={r} style={{ color: pal.textPrimary }}>{`• ${r}`}</Text>
          ))}
          <NocturneButton variant="danger" disabled={busy} label={bn ? 'সম্পূর্ণ নিজে চালান' : 'Run fully by itself'}
            onPress={() => void run(() => va.fullAuto(), bn ? 'সহকারী এখন পুরোপুরি নিজে চলছে' : 'Assistant now runs fully by itself')} />
        </GlassCard>
      ) : null}

      {/* Nocturne status strip: one honest line + "handled by itself" bar. Tap = status & switches. */}
      <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'সহকারীর অবস্থা ও চালু/বন্ধ' : 'Assistant state and switches'}
        onPress={() => (power === 'stopped' ? go('/master-plan') : setStatusOpen(true))}>
        <NocturneStrip label={`${powerLabel}${nowLabel ? ` • ${nowLabel}` : ''}`} dotTone={power === 'stopped' || power === 'off' ? 'gold' : 'emerald'} progressPct={handledPct} />
      </Pressable>

      <PulseRail nodes={rail} />

      {urgentTotal > 0 ? (
        <GlassCard tone="danger" onPress={() => go('/alerts')} style={{ gap: 4 }}>
          <View style={s.secRow}>
            <ContextBadge tone="danger" label={bn ? `জরুরি খবর (${n(urgentTotal)})` : `Urgent (${urgentTotal})`} />
            <NocturneButton size="sm" variant="danger" label={bn ? 'সব দেখুন' : 'See all'} onPress={() => go('/alerts')} />
          </View>
          <Text numberOfLines={1} style={[s.cardTitle, { color: pal.textPrimary }]}>
            {p1First?.who || (urgentFirst ? displayName(urgentFirst) : (bn ? 'জরুরি বার্তা অপেক্ষায়' : 'Urgent message waiting'))}
          </Text>
          <Text numberOfLines={2} style={[s.body, { color: pal.textSecondary }]}>
            {held > 0
              ? (bn ? `${n(held)}টি জরুরি জানান আটকে ছিল${heldReason ? ` — কারণ: ${heldReason}` : ''}। ${HELD_P45_BN}` : `${held} urgent alerts were held${heldReason ? ` — ${heldReason}` : ''}. ${HELD_P45_EN}`)
              : (urgentFirst?.need || urgentFirst?.summary || urgentFirst?.preview || '')}
          </Text>
        </GlassCard>
      ) : null}

      {/* Hero bento: daily briefing + ring */}
      <HeroBento style={{ gap: 11 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <ContextBadge tone="emerald" label={bn ? 'আজকের সারাংশ' : 'Today at a glance'} />
              <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'অবস্থা বদলান' : 'Change status'} onPress={() => setStatusOpen(true)}>
                <ContextBadge tone="gold" label={`${nowLabel ?? (bn ? 'ফ্রি আছি' : 'Free')} ▾`} />
              </Pressable>
            </View>
            <Text style={[s.hello, { color: pal.textPrimary }]}>{greeting(bn)}</Text>
            <Text style={[s.body, { color: pal.textSecondary }]}>{summary}</Text>
            {o && (overview.updatedAt || overview.fails > 0) ? (
              <FreshnessNote updatedAt={overview.updatedAt} fails={overview.fails} bn={bn} n={n} />
            ) : null}
          </View>
          {/* #17: the ring is today's answered share — labelled, so it is never read as "all tasks done" */}
          <View style={{ alignItems: 'center', gap: 2 }} accessibilityLabel={bn ? `আজকের বার্তার ${n(handledPct)}% উত্তর হয়েছে` : `${handledPct}% of today's messages answered`}>
            <SvgCircleRing pct={handledPct} color={ctx.emerald.hi} size={68} />
            <Text style={[s.meta, { color: pal.textMuted, textAlign: 'center' }]}>{bn ? 'আজ উত্তর হয়েছে' : 'Answered today'}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <NocturneButton size="sm" variant="primary" icon="mic" style={{ flex: 1 }} label={bn ? 'কথা বলুন' : 'Talk to assistant'} onPress={() => setVoiceOpen(true)} />
          <NocturneButton size="sm" variant="gold" style={{ flex: 1 }} label={bn ? 'সব কাজ দেখুন' : 'See tasks'} onPress={() => go('/tasks')} />
        </View>
      </HeroBento>

      {lastKnown ? (
        <GlassCard tone="gold" onPress={() => go('/health')}>
          <Text style={[s.body, { color: pal.textSecondary }]}>
            {bn
              ? `নতুন হিসাব এখনো আসেনি। ${snapshotAgeLabel(lastKnown.savedAt, mountMs, bn, n)} হিসাব ছিল: জরুরি ${n(lastKnown.counts.urgent + lastKnown.counts.held)} · উত্তর বাকি ${n(lastKnown.counts.waiting)} · খসড়া ${n(lastKnown.counts.drafts)} · বাকি কাজ ${n(lastKnown.counts.tasks_open)}। এখন বদলে যেতে পারে।`
              : `No fresh counts yet. ${snapshotAgeLabel(lastKnown.savedAt, mountMs, bn, n)}: urgent ${lastKnown.counts.urgent + lastKnown.counts.held}, waiting ${lastKnown.counts.waiting}, drafts ${lastKnown.counts.drafts}, tasks ${lastKnown.counts.tasks_open}.`}
          </Text>
        </GlassCard>
      ) : null}

      {/* Direct readable dashboard feed: "ভাই, কে কী জানালেন" */}
      {decisions.length > 0 ? (
        <GlassCard style={{ gap: 9 }}>
          <SectionTitle
            title={bn ? 'ভাই, কে কী জানালেন' : 'Latest messages for you'}
            right={<NocturneButton size="sm" variant="secondary" label={bn ? 'সব দেখুন' : 'See all'} onPress={() => go('/inbox')} />}
          />
          {decisions.slice(0, 4).map((x, idx) => (
            <DashboardFeedRow key={`brief-${x.id}`} contact={x} first={idx === 0} bn={bn} onOpen={openContact} />
          ))}
        </GlassCard>
      ) : null}

      {/* Asymmetric spatial bento */}
      <View style={s.bento}>
        <GlassCard tone="emerald" onPress={() => go('/inbox')} style={s.bentoTall}>
          <View style={s.secRow}>
            <SquareIconBox icon="whatsapp" tone="emerald" size={34} />
            <ContextBadge tone="emerald" label={bn ? 'ব্যবসার নম্বর' : 'Business number'} />
          </View>
          <View style={{ marginVertical: 10 }}>
            <Text style={[s.bigNum, { color: pal.textPrimary }]}>{o ? n(o.waiting) : '…'}</Text>
            <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? 'উত্তর বাকি' : 'Waiting for reply'}</Text>
            <Text style={[s.meta, { color: pal.textSecondary }]}>{waWatched ? (bn ? 'WhatsApp Business • চালু' : 'WhatsApp Business • on') : (bn ? 'চালু করা বাকি' : 'Not set up yet')}</Text>
          </View>
          <Text style={[s.link, { color: ctx.emerald.hi }]}>{bn ? 'ইনবক্স খুলুন →' : 'Open inbox →'}</Text>
        </GlassCard>
        <View style={s.bentoCol}>
          <GlassCard tone="gold" onPress={() => go('/inbox', { view: 'waiting' })} style={s.bentoMini}>
            <View style={{ flex: 1 }}>
              <Text style={[s.miniEye, { color: ctx.gold.hi }]}>{bn ? 'অনুমোদন বাকি' : 'Awaiting Approval'}</Text>
              {/* owner check 2026-12-22: the same total as the greeting above (it said 36, this said 1) */}
              <Text style={[s.miniNum, { color: pal.textPrimary }]}>{n(decisions.length + proposedN)}</Text>
              <Text numberOfLines={2} style={[s.miniSub, { color: pal.textMuted }]}>
                {proposedN > 0 ? (bn ? `সিদ্ধান্ত ${n(decisions.length)} • প্রস্তাবিত কাজ ${n(proposedN)}` : `${decisions.length} decisions • ${proposedN} proposed tasks`)
                  : (bn ? 'আপনার সিদ্ধান্ত লাগবে' : 'Needs your decision')}
              </Text>
            </View>
            <SquareIconBox icon="shield" tone="gold" size={34} />
          </GlassCard>
          <GlassCard tone="ocean" onPress={() => go('/tasks')} style={s.bentoMini}>
            <View style={{ flex: 1 }}>
              <Text style={[s.miniEye, { color: ctx.ocean.hi }]}>{bn ? 'বাকি কাজ' : 'Open tasks'}</Text>
              <Text style={[s.miniNum, { color: pal.textPrimary }]}>{o ? n(Math.max(0, o.tasks_open - proposedN)) : '…'}</Text>
              <Text style={[s.miniSub, { color: (o?.tasks_late ?? 0) > 0 ? ctx.danger.hi : pal.textMuted }]}>
                {(o?.tasks_late ?? 0) > 0 ? (bn ? `${n(o!.tasks_late)}টি দেরি` : `${o!.tasks_late} late`) : (bn ? 'সময়মতো চলছে' : 'On time')}
              </Text>
            </View>
            <SquareIconBox icon="check" tone="ocean" size={34} />
          </GlassCard>
        </View>
      </View>

      {/* Context split donut — real contact counts */}
      <GlassCard style={{ gap: 8 }}>
        <SectionTitle
          title={bn ? 'কারা কথা বলছেন' : 'Who is talking'}
          right={<NocturneButton size="sm" variant="secondary" label={bn ? 'দোকান →' : 'Shop →'} onPress={() => go('/shop')} />}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <SvgMultiDonut
            segments={splitTotal ? split.map((x) => ({ val: x.v, color: x.color })) : [{ val: 1, color: 'rgba(148,163,184,0.3)' }]}
            centerTop={n(splitTotal)}
            centerSub={bn ? 'জন' : 'people'}
          />
          <View style={{ flex: 1, gap: 6 }}>
            {split.map((x) => (
              <Pressable key={x.lbl} accessibilityRole="button" onPress={() => go('/inbox', { view: x.view })} style={({ pressed }) => [s.secRow, pressed && { opacity: 0.7 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  <View style={[s.dot, { backgroundColor: x.dot }]} />
                  <Text numberOfLines={1} style={[s.legend, { color: pal.textSecondary }]}>{x.lbl}</Text>
                </View>
                <Text style={[s.legendVal, { color: pal.textPrimary }]}>{n(pct(x.v))}% ›</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </GlassCard>

      {/* Today's AI & Brain 1-line summary card (tappable -> /ai-audit) */}
      {o ? (
        <GlassCard tone="ocean" onPress={() => go('/ai-audit')} style={{ paddingVertical: 11 }}>
          <View style={s.secRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
              <SquareIconBox icon="cpu" tone="ocean" size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[s.stateLabel, { color: pal.textPrimary }]}>
                  {bn ? 'আজ সহকারী কতবার ভেবেছে' : "Today's AI & brain summary"}
                </Text>
                <Text numberOfLines={1} style={[s.meta, { color: pal.textSecondary }]}>
                  {bn
                    ? `আজ ${n(o.sent_today ?? 0)}টি উত্তর · ${n(o.drafts)}টি খসড়া · বিস্তারিত দেখুন`
                    : `${o.sent_today ?? 0} replies today · ${o.drafts} drafts · tap for model details`}
                </Text>
              </View>
            </View>
            <Text style={[s.link, { color: ctx.ocean.hi }]}>→</Text>
          </View>
        </GlassCard>
      ) : null}

      {/* আজকের কাজ — আজ যেগুলোর সময় বা দেরি হয়েছে; কিছু না থাকলে কার্ডই নেই */}
      {todayTasks.length > 0 ? (
        <GlassCard tone="ocean" style={{ gap: 8 }} onPress={() => go('/tasks')}>
          <SectionTitle title={bn ? 'আজকের কাজ' : "Today's tasks"} right={<ContextBadge tone="gold" label={bn ? 'সব দেখুন ›' : 'See all ›'} />} />
          {todayTasks.map((t) => {
            const at = t.due_at ? new Date(Date.parse(t.due_at) + 6 * 3600e3) : null;
            const hm = at && (at.getUTCHours() || at.getUTCMinutes()) ? `${at.getUTCHours() % 12 || 12}:${String(at.getUTCMinutes()).padStart(2, '0')}` : '';
            return (
              <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AppIcon name={t.late ? 'alert-circle-outline' : 'clock-outline'} size={17} color={t.late ? ctx.danger.hi : ctx.ocean.hi} />
                <Text numberOfLines={2} style={[s.body, { color: pal.textPrimary, flex: 1 }]}>{t.title}</Text>
                <Text style={[s.miniSub, { color: t.late ? ctx.danger.hi : pal.textMuted }]}>
                  {t.late ? (bn ? 'দেরি' : 'late') : hm ? (bn ? num(hm, bn) : hm) : ''}
                </Text>
              </View>
            );
          })}
        </GlassCard>
      ) : null}

      {/* Owner approval queue */}
      <GlassCard style={{ gap: 8 }}>
        <SectionTitle
          title={bn ? 'আপনার অনুমতির অপেক্ষায়' : 'Waiting for your OK'}
          right={<ContextBadge tone="gold" label={bn ? `${n(decisions.length + proposedN)} বাকি` : `${decisions.length + proposedN} Pending`} />}
        />
        {proposedN > 0 ? (
          <Pressable accessibilityRole="button" onPress={() => go('/followup')} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8 }, pressed && { opacity: 0.7 }]}>
            <AppIcon name="clipboard-check-outline" size={17} color={ctx.gold.hi} />
            <Text style={[s.body, { color: pal.textPrimary, flex: 1 }]}>{bn ? `সহকারীর প্রস্তাবিত ${n(proposedN)}টি কাজ — দেখে নিশ্চিত করুন` : `${proposedN} proposed tasks — check and confirm`}</Text>
          </Pressable>
        ) : null}
        {decisions.length === 0 && proposedN > 0 ? null : decisions.length === 0 ? (
          <Text style={[s.empty, { color: (family.loading || urgent.loading || drafts.loading) && !drafts.data ? pal.textMuted : ctx.emerald.hi }]}>
            {(family.loading || urgent.loading || drafts.loading) && !family.data && !urgent.data && !drafts.data
              ? (bn ? 'দেখে নিচ্ছি…' : 'Checking…')
              : (bn ? 'কোনো অনুমোদন বাকি নেই।' : 'Nothing waiting for approval.')}
          </Text>
        ) : (
          <View style={{ gap: 8 }}>
            {decisions.slice(0, 3).map((x) => (
              <DecisionCard key={x.id} contact={x} onOpen={openContact} onChanged={reloadAll} />
            ))}
            {decisions.length > 3 ? (
              <NocturneButton size="sm" variant="secondary" label={bn ? `আরও ${n(decisions.length - 3)} জন অপেক্ষায় — দেখুন` : `${decisions.length - 3} more waiting`} onPress={() => go('/inbox', { view: 'waiting' })} />
            ) : null}
          </View>
        )}
      </GlassCard>

      {/* #45/#50 (owner 2026-12-22): what the assistant itself sent today — one row per person, the latest reply; tap = that chat */}
      {o?.recent_auto && o.recent_auto.length > 0 ? (
        <GlassCard style={{ gap: 8 }}>
          <SectionTitle
            title={bn ? 'সহকারী নিজে যা উত্তর পাঠিয়েছে' : 'Replies the assistant sent'}
            right={<NocturneButton size="sm" variant="secondary" label={bn ? 'সব' : 'All'} onPress={() => go('/sent-audit')} />}
          />
          {o.recent_auto.map((r, i) => (
            <Pressable key={`${r.contact_id}-${r.at ?? i}`} accessibilityRole="button" onPress={() => go('/contact', { id: r.contact_id })}
              style={({ pressed }) => [{ gap: 2, paddingVertical: 4 }, pressed && { opacity: 0.7 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <AppIcon name={r.voice ? 'microphone-outline' : 'message-reply-text-outline'} size={15} color={ctx.emerald.hi} />
                <Text numberOfLines={1} style={[s.body, { color: pal.textPrimary, flex: 1, fontFamily: fonts.bold }]}>
                  {r.name}{(r.count ?? 1) > 1 ? <Text style={[s.meta, { color: pal.textMuted }]}>{bn ? `  · আজ ${formatBangladeshNumber(r.count ?? 1, 'bn')}টি` : `  · ${r.count} today`}</Text> : null}
                </Text>
                {r.at ? <Text style={[s.meta, { color: pal.textMuted }]}>{formatBangladeshTime(r.at, bn ? 'bn' : 'en')}</Text> : null}
              </View>
              {r.text ? <Text numberOfLines={2} style={[s.meta, { color: pal.textSecondary }]}>{r.voice ? (bn ? '🎤 ভয়েসে: ' : '🎤 Voice: ') : ''}{r.text}</Text> : null}
            </Pressable>
          ))}
        </GlassCard>
      ) : null}

      <GlowDivider />
      <View style={{ gap: 9 }}>
        <SquareActionCard tone="gold" icon="bookmark" eyebrow={bn ? 'ভুলে না যেতে' : 'Quick log • never forget'} title={bn ? 'নতুন কাজ বা মনে করিয়ে দেওয়া যোগ করুন' : 'Save a new task or reminder'} onPress={() => go('/tasks')} />
        <SquareActionCard tone="emerald" icon="share" eyebrow={bn ? 'নিজে শিখুন • সিলেটিতেও' : 'Self-guide • Sylheti helper'} title={bn ? 'অ্যাপ ও ABO ওয়েবসাইট কীভাবে চালাবেন দেখুন' : 'App & ABO website guide'} onPress={openGuide} />
      </View>

      {/* Everything the old home could do — kept, in the new look */}
      <NocturneButton
        variant="ghost"
        label={moreOpen ? (bn ? 'কম দেখুন ▴' : 'Show less ▴') : (bn ? 'আরও দেখুন ▾' : 'More ▾')}
        onPress={() => setMoreOpen((v) => !v)}
      />
      {moreOpen ? (
        <View style={{ gap: 11 }}>
          {o ? (
            <GlassCard onPress={() => go('/digest')} style={{ gap: 7 }}>
              <SectionTitle title={bn ? 'আজ সহকারী যা করেছে' : 'What the assistant did today'} />
              {([
                typeof o.sent_today === 'number' ? { icon: 'message-reply-text-outline', tone: ctx.emerald.base, t: bn ? `আজ ${n(o.sent_today)}টি উত্তর পাঠিয়েছে` : `Sent ${o.sent_today} replies today` } : null,
                { icon: 'pencil-outline', tone: ctx.gold.base, t: o.drafts > 0 ? (bn ? `${n(o.drafts)}টি উত্তর আপনার অনুমতির অপেক্ষায়` : `${o.drafts} replies waiting for your OK`) : (bn ? 'অনুমতির অপেক্ষায় কোনো উত্তর নেই' : 'No reply is waiting for your OK') },
                held > 0 ? { icon: 'bell-off-outline', tone: pal.textMuted, t: bn ? `${n(held)}টি জরুরি খবর চুপ রাখা ছিল${heldReason ? ` (${heldReason})` : ''}` : `${held} urgent alerts were held` } : null,
                o.failed_24h > 0 ? { icon: 'alert-circle-outline', tone: ctx.danger.base, t: bn ? `${n(o.failed_24h)}টি বার্তা যায়নি — চাপুন, দেখুন` : `${o.failed_24h} messages failed` } : null,
              ] as ({ icon: IconName; tone: string; t: string } | null)[]).filter((x): x is { icon: IconName; tone: string; t: string } => !!x).map((x) => (
                <View key={x.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <AppIcon name={x.icon} size={17} color={x.tone} />
                  <Text style={[s.body, { color: pal.textPrimary, flex: 1 }]}>{x.t}</Text>
                </View>
              ))}
            </GlassCard>
          ) : null}

          <GlassCard style={{ gap: 2 }}>
            <SectionTitle title={bn ? 'সহকারী এখন কী করছে?' : 'What the assistant is doing'} />
            {[
              {
                icon: 'power' as const,
                label: bn ? 'সব চালু/বন্ধ সুইচ (নিজে উত্তর)' : 'All on/off switch',
                value: !o ? (bn ? 'দেখা হচ্ছে…' : 'Checking…')
                  : power === 'stopped' ? (bn ? 'থামানো আছে — বার্তা শুধু জমা হচ্ছে' : 'Stopped — only collecting')
                    : !o.enabled ? (bn ? 'বন্ধ — বার্তা শুধু জমা হচ্ছে' : 'Off — collecting safely')
                      : auto ? (bn ? 'চালু — নিজে উত্তর ও খসড়া দিচ্ছে' : 'On — replying') : (bn ? 'শুধু খসড়া — আপনার অনুমোদনে উত্তর যাবে' : 'Drafts only'),
                badge: !o ? (bn ? 'অপেক্ষা' : 'Wait') : power === 'stopped' ? (bn ? 'থামানো' : 'Stopped') : !o.enabled ? (bn ? 'বন্ধ' : 'Off') : auto ? (bn ? 'চালু' : 'On') : (bn ? 'খসড়া' : 'Drafts'),
                ok: power === 'auto' || power === 'drafts',
                href: power === 'stopped' ? '/master-plan' : auto ? '/rules' : '/trust',
              },
              {
                icon: 'whatsapp' as const,
                label: 'WhatsApp Business',
                value: waWatched ? (bn ? 'যুক্ত ও বার্তা শুনছে' : 'Connected & listening') : (bn ? 'অনুমতি বা সুইচ চালু বাকি' : 'Needs setup'),
                badge: waWatched ? (bn ? 'সচল' : 'Live') : (bn ? 'বাকি' : 'Setup'),
                ok: waWatched,
                href: '/m/whatsapp-business',
              },
              {
                icon: 'brain' as const,
                label: bn ? 'সহকারীর বুদ্ধি' : 'AI brain',
                value: aiOkCount !== null
                  ? (bn ? `${n(aiOkCount)}টি চলছে${aiLimitCount > 0 ? ` · ${n(aiLimitCount)}টি বিশ্রামে` : ''}` : `${aiOkCount} working${aiLimitCount > 0 ? ` · ${aiLimitCount} resting` : ''}`)
                  : (o?.ai?.connected ? (bn ? 'যুক্ত আছে' : 'Connected') : (bn ? 'দেখা হচ্ছে…' : 'Checking…')),
                badge: aiOkCount !== null ? (aiOkCount > 0 ? (bn ? `${n(aiOkCount)}টি সচল` : `${aiOkCount} ok`) : (bn ? 'বন্ধ' : 'Down')) : (bn ? 'অপেক্ষা' : 'Wait'),
                ok: (aiOkCount ?? 0) > 0,
                href: '/ai',
              },
              {
                icon: 'cellphone-check' as const,
                label: bn ? 'ফোনে পেছনে চলা সেবা' : 'Keeps running on phone',
                value: !setupNeeded && bridge.serviceAlive ? (bn ? 'চলছে — অ্যাপ না খুললেও সচল থাকবে' : 'Running in background') : (bn ? 'অনুমতি বা ব্যাটারি সেটিং ঠিক করুন' : 'Check permissions'),
                badge: !setupNeeded && bridge.serviceAlive ? (bn ? 'চলছে' : 'Live') : (bn ? 'ঠিক করুন' : 'Fix'),
                ok: !setupNeeded && bridge.serviceAlive,
                href: '/setup',
              },
            ].map((row, idx) => (
              <StateRow key={row.label} icon={row.icon} label={row.label} value={row.value} badge={row.badge} ok={row.ok} first={idx === 0} onPress={() => go(row.href)} />
            ))}
            {aiStatus?.note ? <Text style={[s.meta, { color: pal.textMuted }]}>{aiStatus.note}</Text> : null}
          </GlassCard>

          <GlassCard style={{ gap: 8 }}>
            <SectionTitle
              title={bn ? 'যুক্ত অ্যাপ' : 'Connected apps'}
              right={<NocturneButton size="sm" variant="secondary" label={bn ? 'সংযোগ' : 'Connection'} onPress={() => go('/channels')} />}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {/* #48: owner uses only WhatsApp — the Telegram bot stays on the connection page, not on Home */ KEPT_MODULES.filter((m) => m.key !== 'telegram').map((m) => (
                <Pressable key={m.key} accessibilityRole="button" onPress={() => go('/m/[key]', { key: m.key })}
                  style={({ pressed }) => [s.appTile, { borderColor: pal.glassBorder, backgroundColor: pal.glass }, pressed && { opacity: 0.78 }]}>
                  <AppIcon name={m.icon} size={20} color={ctx.emerald.hi} />
                  <Text numberOfLines={1} style={[s.appLbl, { color: pal.textPrimary }]}>{bn ? m.bn : m.en}</Text>
                </Pressable>
              ))}
            </View>
          </GlassCard>

          <HomeBusiness />

          {/* Tell the assistant */}
          <GlassCard tone="emerald" style={{ gap: 9 }}>
            <SectionTitle title={bn ? 'সহকারীকে বলুন' : 'Tell the assistant'} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'সহকারীকে বলুন বা প্রশ্ন করুন' : 'Ask the assistant'} onPress={() => go('/f0')}
                style={({ pressed }) => [s.omni, { borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }, pressed && { opacity: 0.7 }]}>
                <TextInput editable={false} pointerEvents="none" placeholder={bn ? 'লিখুন, অথবা ভয়েস, ছবি বা ভিডিও দিন…' : 'Write, or share voice, photo or video…'} placeholderTextColor={pal.textMuted} style={[s.omniText, { color: pal.textPrimary }]} />
              </Pressable>
              <NocturneButton size="sm" variant="secondary" icon="mic" label="" onPress={() => setVoiceOpen(true)} />
              <NocturneButton size="sm" variant="secondary" icon="plus" label="" onPress={() => go('/f0', { pick: 'any' })} />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {[
                { bn: 'যোগাযোগ কেন্দ্র', en: 'Channels', cmd: '', href: '/communication' },
                { bn: 'মিসড কল', en: 'Missed calls', cmd: 'মিসড কল', href: '' },
                { bn: 'কার উত্তর বাকি', en: 'Who is waiting', cmd: 'কার উত্তর বাকি', href: '' },
                { bn: 'আমার কাজ', en: 'My tasks', cmd: 'আমার কাজ', href: '' },
                { bn: 'দোকান ও পেমেন্ট', en: 'Shop & Pay', cmd: '', href: '/coex' },
                { bn: 'জরুরি', en: 'Urgent', cmd: 'জরুরি', href: '' },
              ].map((q) => (
                <Pill key={q.bn} label={bn ? q.bn : q.en} on={false} onPress={() => (q.href ? go(q.href) : go('/f0', { cmd: q.cmd }))} />
              ))}
            </View>
          </GlassCard>

          <GlassCard onPress={() => go('/rules')} style={{ gap: 3 }}>
            <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? 'আমার অবস্থা ও নিয়ম ›' : 'My status & rules ›'}</Text>
            <Text style={[s.meta, { color: pal.textSecondary }]}>
              {bn ? `ফোন হাতে থাকলে খসড়া: ${(c?.presence_draft_when_active ?? true) ? 'চালু' : 'বন্ধ'} · কল উত্তর: ${(c?.call_tactical_reply ?? true) ? 'চালু' : 'বন্ধ'}` : `Draft when holding phone: ${(c?.presence_draft_when_active ?? true) ? 'On' : 'Off'} · Call reply: ${(c?.call_tactical_reply ?? true) ? 'On' : 'Off'}`}
              {o?.presence && o.presence.state !== 'unknown' ? ` · ${bn ? PRESENCE[o.presence.state].bn : PRESENCE[o.presence.state].en}` : ''}
            </Text>
            <Text style={[s.link, { color: ctx.emerald.hi }]}>
              {c?.owner_whatsapp ? `WhatsApp রিপোর্ট: ${maskPhone(c.owner_whatsapp)}` : (bn ? 'WhatsApp রিপোর্ট সেট করুন ›' : 'Set WhatsApp report ›')}
            </Text>
            {activeRoleNames(c) ? <Text style={[s.meta, { color: pal.textMuted }]}>{activeRoleNames(c)}</Text> : null}
          </GlassCard>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <NocturneButton size="sm" variant="secondary" icon="plus" style={s.half} label={bn ? 'নতুন কাজ যোগ করুন' : 'Add a task'} onPress={() => go('/tasks')} />
            <NocturneButton size="sm" variant="secondary" icon="cpu" style={s.half} label={bn ? 'সহকারীর বুদ্ধি' : 'Assistant brain'} onPress={() => go('/ai')} />
            <NocturneButton size="sm" variant="secondary" icon="bell" style={s.half} label={bn ? 'অ্যালার্ম বাজিয়ে দেখুন' : 'Test the alarm'} onPress={() => { testAlert(); showSnackbar(bn ? 'অ্যালার্ম বাজানো হয়েছে' : 'Alarm sent', 'info'); }} />
            <NocturneButton size="sm" variant="gold" icon="store" style={s.half} label={bn ? 'দোকান ও পেমেন্ট' : 'Shop & Pay'} onPress={() => go('/coex')} />
          </View>
          <NocturneButton
            variant="primary"
            icon="whatsapp"
            disabled={busy}
            label={bn ? 'আজকের রিপোর্ট আমার WhatsApp-এ পাঠান' : "Send today's report to my WhatsApp"}
            onPress={() => void run(() => va.sendOwnerReport(), bn ? 'রিপোর্ট WhatsApp-এ পাঠানোর জন্য দেওয়া হয়েছে — না গেলে তবেই SMS যাবে' : 'Report queued for WhatsApp (SMS only if it fails)')}
          />
        </View>
      ) : null}

      {/* Status & master controls sheet */}
      <NocturneSheet
        visible={statusOpen}
        onClose={() => setStatusOpen(false)}
        title={bn ? 'আপনার বর্তমান অবস্থা ও নিয়ন্ত্রণ' : 'Status & controls'}
        subtitle={bn ? '১ ট্যাপে অবস্থা বদলান — সহকারী সবাইকে এটাই বলবে' : 'Tap to update — the assistant tells everyone this'}
      >
        <View style={{ gap: 12, paddingBottom: 18 }}>
          {c ? (
            <Text style={[s.meta, { color: pal.textSecondary }]}>
              {(o?.status_now?.source ?? cfg.data?.status_now?.source) === 'schedule'
                ? (bn ? '⏱ এখনকার অবস্থা সময়সূচি থেকে — সময় হলে নিজে বদলাবে।  ' : '⏱ From your schedule — it changes by itself.  ')
                : (bn ? 'নিজে বেছে নিলে পরের সময়সূচি পর্যন্ত থাকবে।  ' : 'A status you pick lasts until the next scheduled change.  ')}
              <Text accessibilityRole="link" onPress={() => { setStatusOpen(false); go('/routine'); }} style={{ color: ctx.emerald.hi, fontFamily: fonts.bold }}>
                {bn ? 'সময় সাজান ›' : 'Set times ›'}
              </Text>
            </Text>
          ) : null}
          {c ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
              {c.statuses.map((x) => <Pill key={x.key} label={x.label} on={nowKey === x.key} disabled={busy} onPress={() => setStatus(x.key)} />)}
            </View>
          ) : null}
          <Text style={[s.legend, { color: pal.textMuted }]}>{bn ? 'কতক্ষণ এই অবস্থায় থাকবেন?' : 'Duration'}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {FOR.map((f) => <Pill key={f.k} label={bn ? f.bn : f.en} on={forKey === f.k} onPress={() => setForKey(f.k)} />)}
          </View>
          {o ? (
            <View style={{ gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: pal.glassBorder }}>
              <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? 'সব চালু/বন্ধ' : 'All controls'}</Text>
              {power === 'stopped' ? (
                <NocturneButton variant="primary" label={bn ? 'সহকারী থামানো আছে — আবার চালান' : 'Assistant stopped — resume'} onPress={() => { setStatusOpen(false); go('/master-plan'); }} />
              ) : (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <NocturneButton
                    style={{ flex: 1 }}
                    variant={o.enabled ? 'primary' : 'danger'}
                    disabled={busy}
                    label={o.enabled ? (bn ? 'সহকারী চালু' : 'On') : (bn ? 'বন্ধ' : 'Off')}
                    onPress={() => void run(() => va.saveAssistantConfig({ enabled: !o.enabled }), !o.enabled ? (bn ? 'সহকারী চালু হয়েছে' : 'Assistant on') : (bn ? 'সহকারী বন্ধ করা হয়েছে' : 'Assistant off'))}
                  />
                  <NocturneButton
                    style={{ flex: 1 }}
                    variant={auto ? 'gold' : 'secondary'}
                    disabled={busy}
                    label={auto ? (bn ? 'নিজে উত্তর' : 'Auto') : (bn ? 'শুধু খসড়া' : 'Drafts')}
                    onPress={() => void run(async () => {
                      if (!auto && !o.enabled) await va.saveAssistantConfig({ enabled: true });
                      await va.killSwitch(auto);
                    }, !auto ? (bn ? 'নিজে উত্তর চালু' : 'Auto reply on') : (bn ? 'শুধু খসড়া চালু' : 'Drafts only'))}
                  />
                </View>
              )}
            </View>
          ) : null}
        </View>
      </NocturneSheet>

      <HelperLinks group="home" here="/" />

      <VoiceConversationModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
    </Page>
  );
}

const s = StyleSheet.create({
  secRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  secTitle: { fontSize: 14.5, lineHeight: 20, fontFamily: fonts.displayBold, flexShrink: 1 },
  cardTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold },
  hello: { fontSize: 17, lineHeight: 24, fontFamily: fonts.displayBold },
  body: { fontSize: 12.6, lineHeight: 19.6, fontFamily: fonts.medium },
  meta: { fontSize: 11.2, lineHeight: 16, fontFamily: fonts.semibold },
  link: { fontSize: 11.2, lineHeight: 16, fontFamily: fonts.bold },
  muted: { fontSize: 12, fontFamily: fonts.medium },
  empty: { fontSize: 12.5, textAlign: 'center', paddingVertical: 10, fontFamily: fonts.semibold },
  bento: { flexDirection: 'row', gap: 10 },
  bentoTall: { flex: 1, justifyContent: 'space-between', minHeight: 196 },
  bentoCol: { flex: 1, gap: 10 },
  bentoMini: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 93 },
  bigNum: { fontSize: 28, lineHeight: 32, fontFamily: fonts.bold },
  miniEye: { fontSize: 10.8, lineHeight: 14, fontFamily: fonts.bold },
  miniNum: { fontSize: 20, lineHeight: 25, fontFamily: fonts.bold },
  miniSub: { fontSize: 10.5, lineHeight: 14, fontFamily: fonts.medium },
  dot: { width: 8, height: 8, borderRadius: 4 },
  legend: { fontSize: 11.8, lineHeight: 16, fontFamily: fonts.medium, flexShrink: 1 },
  legendVal: { fontSize: 11.8, fontFamily: fonts.bold },
  pill: { paddingHorizontal: 12, paddingVertical: 7, minHeight: 36, borderRadius: 999, borderWidth: 1, justifyContent: 'center' },
  pillText: { fontSize: 12, fontFamily: fonts.bold },
  stateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingVertical: 8 },
  stateIc: { width: 34, height: 34, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stateLabel: { fontSize: 13, lineHeight: 18, fontFamily: fonts.bold },
  stateValue: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium },
  feedTitle: { fontSize: 13.8, lineHeight: 19, fontFamily: fonts.displayBold },
  feedBody: { fontSize: 12.6, lineHeight: 19.5, fontFamily: fonts.medium },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexBasis: '47%', flexGrow: 1, borderRadius: 14, borderWidth: 1, padding: 10 },
  tileVal: { fontSize: 20, lineHeight: 25, fontFamily: fonts.bold },
  tileLbl: { fontSize: 11, fontFamily: fonts.semibold },
  bizRow: { borderTopWidth: 1, paddingVertical: 8 },
  appTile: { flex: 1, minHeight: 66, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4 },
  appLbl: { fontSize: 11, fontFamily: fonts.bold },
  omni: { flex: 1, minHeight: 46, borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, justifyContent: 'center' },
  omniText: { fontSize: 12.5, fontFamily: fonts.medium, paddingVertical: 0 },
  half: { flexBasis: '47%', flexGrow: 1 },
});
