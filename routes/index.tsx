import { useCallback, useEffect, useState } from 'react';
import { NowTop3 } from '../src/va/NowTop3';
import { Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton, AppSectionHeader, AppBadge } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, ChipGroup, EmptyNote, MoreBox, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { AppBottomSheet } from '../src/ui/AppBottomSheet';
import { useAppPreferences } from '../src/app/AppPreferences';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { va, clearApiCache, type Contact, type Task, errTone } from '../src/va/api';
import { activeRoleNames } from '../src/va/roles';
import { useLoad } from '../src/va/hooks';
import { useShell } from '../src/va/shell';
import { snapshotAgeLabel, stalenessLevel } from '../src/va/staleness';
import { Page, Status } from '../src/va/Page';
import { ContactRow } from '../src/va/ContactRow';
import { StatTile, TileGrid } from '../src/va/StatTile';
import { MODULES } from '../src/va/modules';
import { PERMISSIONS } from '../src/va/permissions';
import { HELD_P45_BN, HELD_P45_EN, PRESENCE } from '../src/va/labels';
import { getStatus, testAlert } from '../modules/va-bridge';
import { VoiceConversationModal } from '../src/va/VoiceConversation';

/** One stable row handler for every list on this screen (see ContactRow). */
const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);

type Lens = 'personal' | 'business';
type HomeTab = 'urgent' | 'drafts' | 'tasks';
const FOR = [
  { k: '', bn: 'যতক্ষণ না বদলাই', en: 'Until changed', min: 0 },
  { k: '30', bn: '৩০ মিনিট', en: '30 min', min: 30 },
  { k: '60', bn: '১ ঘণ্টা', en: '1 hour', min: 60 },
  { k: '120', bn: '২ ঘণ্টা', en: '2 hours', min: 120 },
];

function greeting(bn: boolean): string {
  const h = new Date().getHours();
  return bn
    ? (h >= 20 || h < 5 ? 'শুভ রাত্রি' : h < 12 ? 'শুভ সকাল' : h < 16 ? 'শুভ দুপুর' : h < 18 ? 'শুভ বিকাল' : 'শুভ সন্ধ্যা')
    : (h >= 20 || h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');
}

/** Executive Home Cockpit: 1-tap status & master switch in hero, 4 non-duplicate counters, AI omnibox, and 3 segmented action tabs. */
/** A phone number with the middle hidden ("01842308832" → "01842••••832") — never the full number on screen. */
function maskPhone(p: string): string {
  const d = p.replace(/\D/g, '');
  if (d.length < 8) return p;
  return `${d.slice(0, 5)}••••${d.slice(-3)}`;
}

export default function DashboardScreen() {
  const { bn, accents, language, colors } = useKit();
  const { themeMode, design } = useAppPreferences();
  const { showSnackbar } = useAppFeedback();
  const [lens, setLens] = useState<Lens>('personal');
  const [homeTab, setHomeTab] = useState<HomeTab>('urgent');
  const [statusOpen, setStatusOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  // P1-15/R5: one overview poll carries all the counts (30s); each contact list only
  // polls while its own tab is showing (60s), and every list still refreshes instantly
  // on onInboxChanged (see hooks.ts) and on pull-to-refresh — so nothing goes stale.
  // A hidden tab/lens does not even fetch its first load (enabled): opening Home used
  // to fire nine requests at once, six of them for lists nobody was looking at. The
  // tab badges read their counts from overview, so nothing shown goes missing; a tab
  // fetches (from cache instantly, then quietly) the moment it is opened.
  const overview = useLoad(() => va.overview(), 'overview', 30000);
  const family = useLoad(() => va.contacts('family'), 'family', 60000, { enabled: homeTab === 'urgent' && lens === 'personal' });
  const urgent = useLoad(() => va.contacts('urgent'), 'urgent', 60000, { enabled: homeTab === 'urgent' && lens === 'personal' });
  const drafts = useLoad(() => va.contacts('drafts'), 'drafts-home', 60000, { enabled: homeTab === 'drafts' });
  const work = useLoad(() => va.contacts('work'), 'work', 60000, { enabled: homeTab === 'urgent' && lens === 'business' });
  const biz = useLoad(() => va.business(), 'business', undefined, { enabled: homeTab === 'urgent' && lens === 'business' });
  const tasks = useLoad(() => va.tasks('open'), 'tasks-open', 60000, { enabled: homeTab === 'tasks' });
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);
  const aiHub = useLoad(() => va.aiHub(), 'ai-hub', 60000);
  const [busy, setBusy] = useState(false);
  const [forKey, setForKey] = useState('');
  const bridge = getStatus();
  const n = (v: number) => formatBangladeshNumber(v, language);
  const o = overview.data;
  const c = cfg.data?.config;
  const auto = o ? o.mode === 'auto' && o.enabled : false;
  const setupNeeded = PERMISSIONS.filter((p) => p.grade === 'must').some((p) => !p.ok(bridge));
  const status = c?.statuses.find((s) => s.key === c.status.key);
  const rawName = (c?.owner_name || bridge.accountName || '').trim();
  const first = /^admin$/i.test(rawName) ? '' : rawName.split(' ')[0];
  const welcome = bn ? `${greeting(true)}${first ? `, ${first} ভাই` : ''}` : `${greeting(false)}${first ? `, ${first}` : ''}`;
  // P0-3: held urgent alerts ARE urgent — count them everywhere the hero counts urgent,
  // so "০ জরুরি" can never sit above "৩০টি জরুরি অ্যালার্ট আটকে আছে" again.
  const held = o?.alerts_held?.count ?? 0;
  // Server sends the distinct-people total (urgent-priority OR held); older
  // servers don't, so fall back to the sum — never count one person twice
  // when the server already de-duplicated.
  const urgentTotal = o?.urgent_total ?? (o?.urgent ?? 0) + held;
  // Held reason: prefer the server's top-level reason, else the per-item reasons
  // it already sends — never assume quiet hours when the server said otherwise.
  const heldReason = o?.alerts_held?.reason?.trim()
    || [...new Set((o?.alerts_held?.items ?? []).map((i) => i.why?.trim()).filter((w): w is string => !!w))].join(' · ');
  // Optional overview fields (older servers send none): shown only when present, never guessed.
  const aiStatus = o?.ai_status ?? o?.ai ?? null;
  const hubConns = Array.isArray(aiHub.data?.connections) ? aiHub.data.connections : null;
  const aiOkCount = hubConns
    ? hubConns.filter((x) => x.enabled && x.status === 'ok').length
    : (typeof aiHub.data?.working === 'number' ? aiHub.data.working : (aiStatus?.working ?? null));
  const aiLimitCount = hubConns ? hubConns.filter((x) => x.enabled && x.status === 'limit').length : 0;
  const aiTotalCount = hubConns ? hubConns.length : (aiStatus?.total ?? null);
  const showAi = aiOkCount !== null || (!!aiStatus && (aiStatus.working != null || aiStatus.enabled != null || !!aiStatus.note));
  const waWatched = bridge.notificationAccess && bridge.packages.some((p) => p.includes('whatsapp'));
  const overviewAge = snapshotAgeLabel(overview.updatedAt, nowMs, bn, n);
  const overviewStale = overview.fails > 0 || stalenessLevel(overview.updatedAt, nowMs) === 'old';
  const lastKnown = !o ? overview.countsSnapshot : null;
  const summary = !o
    ? (bn ? 'আপনার বার্তাগুলো দেখে নিচ্ছি…' : 'Checking your messages…')
    : held > 0
      ? (bn ? `${n(held)}টি জরুরি জানান আটকে আছে${heldReason ? ` (${heldReason})` : ''}${o.drafts > 0 ? ` · ${n(o.drafts)}টি খসড়া অপেক্ষায়` : ''}` : `${held} urgent messages waiting${heldReason ? ` (${heldReason})` : ''}`)
      : o.urgent > 0 || o.drafts > 0
        ? (bn ? `${n(o.urgent)}টি জরুরি বার্তা ও ${n(o.drafts)}টি খসড়া অপেক্ষায়` : `${o.urgent} urgent & ${o.drafts} drafts waiting`)
        : o.waiting > 0
          ? (bn ? `${n(o.waiting)}টি বার্তার উত্তর বাকি আছে` : `${o.waiting} messages need a reply`)
          : (bn ? 'এখন সব শান্ত। কারও উত্তর বাকি নেই ✓' : 'All quiet. Nobody is waiting ✓');
  const familyWaiting = (family.data?.items ?? []).filter((x) => x.unread > 0);
  const urgentCombined = [...familyWaiting, ...(urgent.data?.items ?? []).filter((x) => !x.is_family)];
  const draftItems = drafts.data?.items ?? [];
  const openTasks = tasks.data ?? [];
  const go = (href: string, params?: Record<string, string>) => router.push((params ? { pathname: href, params } : href) as never);

  // Pull-to-refresh / a row changed: reload what is on screen, not all nine lists.
  // (Each reload is a stable callback from useLoad, so this identity only moves
  // when the visible tab/lens does — memoised rows keep their handler.)
  const { reload: reloadOverview } = overview;
  const { reload: reloadCfg } = cfg;
  const { reload: reloadAiHub } = aiHub;
  const { reload: reloadFamily } = family;
  const { reload: reloadUrgent } = urgent;
  const { reload: reloadWork } = work;
  const { reload: reloadBiz } = biz;
  const { reload: reloadDrafts } = drafts;
  const { reload: reloadTasks } = tasks;
  const reloadAll = useCallback(() => {
    void reloadOverview();
    void reloadCfg();
    void reloadAiHub();
    if (homeTab === 'urgent' && lens === 'personal') { void reloadFamily(); void reloadUrgent(); }
    if (homeTab === 'urgent' && lens === 'business') { void reloadWork(); void reloadBiz(); }
    if (homeTab === 'drafts') void reloadDrafts();
    if (homeTab === 'tasks') void reloadTasks();
  }, [homeTab, lens, reloadOverview, reloadCfg, reloadAiHub, reloadFamily, reloadUrgent, reloadWork, reloadBiz, reloadDrafts, reloadTasks]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      clearApiCache();
      useShell.getState().refresh();
      await Promise.all([overview.reload(), cfg.reload(), drafts.reload(), tasks.reload(), urgent.reload()]);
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
    }, bn ? '✓ আপনার অবস্থা বদলানো হয়েছে' : '✓ Status updated');
  };

  const heroGrad = design.heroGrad;
  const heroInk = themeMode === 'dim' ? colors.textPrimary : '#FFFFFF';
  const heroSoft = themeMode === 'dim' ? colors.textSecondary : 'rgba(255,255,255,0.92)';

  return (
    <Page
      title={bn ? 'হোম' : 'Home'}
      hideHeader
      onRefresh={reloadAll}
      refreshing={!!o && (overview.loading || (homeTab === 'urgent' && lens === 'personal' && (family.loading || urgent.loading)) || (homeTab === 'drafts' && drafts.loading) || (homeTab === 'tasks' && tasks.loading))}
    >
      <Status loading={overview.loading && !o} error={o ? null : overview.error} onRetry={overview.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />

      {/* 1. All-in-One Executive Hero Cockpit */}
      <LinearGradient colors={heroGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[{ borderRadius: 30, padding: 18, gap: 14 }, design.heroShadow ?? undefined]}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: heroSoft, fontSize: 11.5, fontWeight: '700', letterSpacing: 0.3 }}>
              {activeRoleNames(c) || (bn ? 'ব্যক্তিগত সহকারী' : 'Personal Assistant')}
            </Text>
            <Text style={{ color: heroInk, fontSize: 24, fontWeight: '800', marginTop: 2, lineHeight: 32 }}>{welcome}</Text>
            <Text style={{ color: heroInk, fontSize: 16, fontWeight: '800', marginTop: 6 }}>{bn ? 'এখন কী করবেন?' : 'What to do now?'}</Text>
            <Text style={{ color: heroSoft, fontSize: 14, lineHeight: 21, marginTop: 2 }}>{summary}</Text>
            {o && (overview.updatedAt || overview.fails > 0) ? (
              <Text accessibilityLiveRegion="polite" style={{ color: overviewStale ? '#FDE68A' : heroSoft, fontSize: 12, fontWeight: '700', marginTop: 4 }}>
                {overview.fails > 0
                  ? (bn ? `⚠ সহকারীর সাথে যোগাযোগ হচ্ছে না — শেষ হালনাগাদ ${overviewAge}; হিসাব পুরোনো হতে পারে` : `⚠ Cannot reach the assistant system — last updated ${overviewAge}; counts may be old`)
                  : (bn ? `শেষ হালনাগাদ: ${overviewAge}` : `Last updated: ${overviewAge}`)}
              </Text>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              {/* P2-5: both hero pills share one style (solid white) — no more white-vs-dark mismatch. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'কথা বলুন — সহকারীর সঙ্গে ভয়েসে কথা বলুন' : 'Talk — voice conversation with the assistant'}
                onPress={() => setVoiceOpen(true)}
                style={({ pressed }) => [{ flex: 1.4, minHeight: 56, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 999, backgroundColor: '#C8F169', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }, pressed && { opacity: 0.8 }]}
              >
                <AppIcon name="microphone" size={22} color="#073B2E" />
                <Text style={{ color: '#073B2E', fontSize: 17, fontWeight: '800' }}>{bn ? 'কথা বলুন' : 'Talk'}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void run(() => va.sendOwnerReport(), bn ? '✓ রিপোর্ট WhatsApp-এ পাঠানোর জন্য দেওয়া হয়েছে — WhatsApp-এ না গেলে তবেই SMS যাবে' : '✓ Report queued for WhatsApp (SMS only if WhatsApp fails)')}
                style={({ pressed }) => [{ flex: 1, minHeight: 56, paddingVertical: 12, paddingHorizontal: 10, borderRadius: 999, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1 }, pressed && !busy && { opacity: 0.75 }]}
              >
                <Text numberOfLines={1} adjustsFontSizeToFit style={{ flexShrink: 1, color: '#073B2E', fontSize: 13, fontWeight: '800' }}>{bn ? 'WhatsApp রিপোর্ট' : 'WhatsApp Report'}</Text>
              </Pressable>
            </View>
          </View>
          {/* 1-Tap Live Status Dropdown Pill right in the Hero */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'অবস্থা ও সুইচ বদলান' : 'Change status and switches'}
            onPress={() => setStatusOpen(true)}
            style={({ pressed }) => [{
              paddingHorizontal: 13,
              paddingVertical: 9,
              minHeight: 48,
              borderRadius: 999,
              backgroundColor: 'rgba(0,0,0,0.28)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.25)',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            }, pressed && { opacity: 0.75 }]}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
              {status?.label ?? (bn ? 'ফ্রি আছি' : 'Free')} ▾
            </Text>
          </Pressable>
        </View>

        {/* 50% Modal Bottom Sheet for Status & Master Controls */}
        <AppBottomSheet
          visible={statusOpen}
          onClose={() => setStatusOpen(false)}
          title={bn ? 'আপনার বর্তমান অবস্থা ও নিয়ন্ত্রণ' : 'Status & All controls'}
          subtitle={bn ? '১ ট্যাপে অবস্থা বদলান — সহকারী সবাইকে এটাই বলবে' : 'Tap to update status & all controls'}
        >
          {c ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {c.statuses.map((s) => {
                const active = c.status.key === s.key;
                return (
                  <Pressable
                    key={s.key}
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => setStatus(s.key)}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: active ? colors.primary : colors.border,
                      backgroundColor: active ? colors.primary : colors.surfaceMuted,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '800', color: active ? colors.onPrimary : colors.textPrimary }}>
                      {active ? '✓ ' : ''}{s.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textSecondary }}>
              {bn ? 'কতক্ষণ এই অবস্থায় থাকবেন?' : 'Duration'}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {FOR.map((f) => {
                const on = forKey === f.k;
                return (
                  <Pressable
                    key={f.k}
                    accessibilityRole="button"
                    onPress={() => setForKey(f.k)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: on ? colors.primary : colors.border,
                      backgroundColor: on ? colors.primaryTint : colors.surface,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: on ? colors.primary : colors.textPrimary }}>
                      {bn ? f.bn : f.en}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {o ? (
            <View style={{ paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 8 }}>
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textPrimary }}>
                {bn ? 'সব চালু/বন্ধ' : 'All controls'}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: o.enabled }}
                  disabled={busy}
                  onPress={() => void run(() => va.saveAssistantConfig({ enabled: !o.enabled }), !o.enabled ? (bn ? '✓ সহকারী চালু হয়েছে' : '✓ Assistant on') : (bn ? 'সহকারী বন্ধ করা হয়েছে' : 'Assistant off'))}
                  style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, alignItems: 'center', backgroundColor: o.enabled ? '#10B981' : '#F43F5E' }}
                >
                  <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' }}>
                    {o.enabled ? (bn ? '● সহকারী চালু' : '● On') : (bn ? '○ বন্ধ' : '○ Off')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: auto }}
                  disabled={busy}
                  onPress={() => void run(async () => {
                    if (!auto && !o.enabled) await va.saveAssistantConfig({ enabled: true });
                    await va.killSwitch(auto);
                  }, !auto ? (bn ? '✓ নিজে উত্তর চালু' : '✓ Replies by itself: on') : (bn ? 'শুধু খসড়া চালু' : 'Drafts only'))}
                  style={{
                    flex: 1,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    borderRadius: 12,
                    alignItems: 'center',
                    borderWidth: 1,
                    borderColor: auto ? colors.primary : colors.border,
                    backgroundColor: auto ? colors.primary : colors.surfaceMuted,
                  }}
                >
                  <Text style={{ color: auto ? colors.onPrimary : colors.textPrimary, fontSize: 12.5, fontWeight: '800' }}>
                    {auto ? (bn ? 'নিজে উত্তর' : 'Auto') : (bn ? 'শুধু খসড়া' : 'Drafts')}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </AppBottomSheet>

        {/* 4 Non-Duplicate Actionable Counter Boxes — 2×2 grid so Bangla labels never clip at larger font sizes */}
        {o ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${bn ? 'জরুরি' : 'Urgent'}: ${n(urgentTotal)}${held > 0 ? (bn ? `, এর মধ্যে ${n(held)}টি আটকে আছে` : `, ${held} held`) : ''}`}
              onPress={() => go('/inbox', { view: 'urgent' })}
              style={({ pressed }) => [{ flexBasis: '48%', flexGrow: 1, minHeight: 68, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 6, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.25)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', alignItems: 'center' }, pressed && { opacity: 0.75 }]}
            >
              <Text style={{ color: '#FDA4AF', fontSize: 22, fontWeight: '800' }}>{n(urgentTotal)}</Text>
              <Text numberOfLines={1} style={{ color: heroSoft, fontSize: 11.5, fontWeight: '600', textAlign: 'center' }}>{bn ? 'জরুরি' : 'Urgent'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${bn ? 'উত্তর বাকি' : 'Waiting'}: ${n(o.waiting)}`}
              onPress={() => go('/inbox', { view: 'waiting' })}
              style={({ pressed }) => [{ flexBasis: '48%', flexGrow: 1, minHeight: 68, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 6, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.25)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', alignItems: 'center' }, pressed && { opacity: 0.75 }]}
            >
              <Text style={{ color: heroInk, fontSize: 22, fontWeight: '800' }}>{n(o.waiting)}</Text>
              <Text style={{ color: heroSoft, fontSize: 11.5, fontWeight: '600' }}>{bn ? 'উত্তর বাকি' : 'Waiting'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${bn ? 'খসড়া রেডি' : 'Drafts'}: ${n(o.drafts)}`}
              onPress={() => setHomeTab('drafts')}
              style={({ pressed }) => [{ flexBasis: '48%', flexGrow: 1, minHeight: 68, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 6, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.25)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', alignItems: 'center' }, pressed && { opacity: 0.75 }]}
            >
              <Text style={{ color: '#FDE68A', fontSize: 22, fontWeight: '800' }}>{n(o.drafts)}</Text>
              <Text style={{ color: heroSoft, fontSize: 11.5, fontWeight: '600' }}>{bn ? 'খসড়া' : 'Drafts'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${bn ? 'বাকি কাজ' : 'Tasks'}: ${n(o.tasks_open)}`}
              onPress={() => setHomeTab('tasks')}
              style={({ pressed }) => [{ flexBasis: '48%', flexGrow: 1, minHeight: 68, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 6, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.25)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', alignItems: 'center' }, pressed && { opacity: 0.75 }]}
            >
              <Text style={{ color: '#A7F3D0', fontSize: 22, fontWeight: '800' }}>{n(o.tasks_open)}</Text>
              <Text style={{ color: heroSoft, fontSize: 11.5, fontWeight: '600' }}>{bn ? 'বাকি কাজ' : 'Tasks'}</Text>
            </Pressable>
          </View>
        ) : null}
      </LinearGradient>

      {lastKnown ? (
        <Card icon="history" title={bn ? 'শেষ জানা হিসাব' : 'Last known counts'} onPress={() => go('/health')}>
          <Text style={{ lineHeight: 21 }}>
            {bn
              ? `সহকারীর কাছ থেকে নতুন হিসাব এখনো আসেনি। ${snapshotAgeLabel(lastKnown.savedAt, nowMs, bn, n)} হিসাব ছিল: জরুরি ${n(lastKnown.counts.urgent + lastKnown.counts.held)}${lastKnown.counts.held > 0 ? ` (আটকে ${n(lastKnown.counts.held)})` : ''} · উত্তর বাকি ${n(lastKnown.counts.waiting)} · খসড়া ${n(lastKnown.counts.drafts)} · বাকি কাজ ${n(lastKnown.counts.tasks_open)}${lastKnown.counts.sent_today != null ? ` · আজ পাঠানো ${n(lastKnown.counts.sent_today)}` : ''}। এটা আগের হিসাব — এখন বদলে যেতে পারে।`
              : `No fresh counts from the assistant system yet. ${snapshotAgeLabel(lastKnown.savedAt, nowMs, bn, n)}: urgent ${lastKnown.counts.urgent + lastKnown.counts.held}, waiting ${lastKnown.counts.waiting}, drafts ${lastKnown.counts.drafts}, open tasks ${lastKnown.counts.tasks_open}. This may have changed since.`}
          </Text>
        </Card>
      ) : null}

      {setupNeeded ? (
        <Card icon="shield-alert-outline" title={bn ? 'অনুমতি বাকি আছে' : 'Permissions needed'}>
          <Text style={{ marginBottom: 8 }}>{bn ? 'ফোনের কিছু অনুমতি দেওয়া হয়নি, তাই সব বার্তা বা কল আসছে না।' : 'Some phone permissions are missing.'}</Text>
          <AppButton label={bn ? 'এখনই ঠিক করুন' : 'Fix permissions'} icon="shield-check-outline" onPress={() => go('/setup')} />
        </Card>
      ) : null}

      {/* 2. Calm 1-glance status explainer + Quick Actions */}
      <NowTop3 />
      <Card icon="compass-outline" title={bn ? 'সহকারী এখন কী করছে?' : 'What the assistant is doing'}>
        {[
          {
            icon: 'power' as const,
            label: bn ? 'সব চালু/বন্ধ সুইচ (নিজে উত্তর)' : 'All on/off switch',
            value: !o
              ? (bn ? 'দেখা হচ্ছে…' : 'Checking…')
              : !o.enabled
                ? (bn ? 'বন্ধ — বার্তা শুধু জমা হচ্ছে। চাপুন: কোথায় নিরাপদে চালু করা যায় দেখুন' : 'Off — messages collected safely')
                : auto
                  ? (bn ? 'চালু — নিজে উত্তর ও খসড়া দিচ্ছে' : 'On — replying automatically')
                  : (bn ? 'শুধু খসড়া — আপনার অনুমোদনে উত্তর যাবে' : 'Drafts only — needs approval'),
            badge: !o ? (bn ? 'অপেক্ষা' : 'Wait') : !o.enabled ? (bn ? 'বন্ধ' : 'Off') : auto ? (bn ? 'চালু ✓' : 'On ✓') : (bn ? 'খসড়া' : 'Drafts'),
            tone: (!o ? 'neutral' : !o.enabled ? 'warning' : auto ? 'success' : 'primary') as 'success' | 'warning' | 'primary' | 'neutral',
            ok: Boolean(o?.enabled),
            href: o && o.enabled && auto ? '/rules' : '/trust',  // off: go to the trust ladder (safe, step-by-step switch-on)
          },
          {
            icon: 'whatsapp' as const,
            label: bn ? 'WhatsApp Business (মূল পথ)' : 'WhatsApp Business',
            value: waWatched
              ? (bn ? 'যুক্ত ও বার্তা শুনছে' : 'Connected & listening')
              : (bn ? 'অনুমতি বা সুইচ চালু বাকি' : 'Needs setup'),
            badge: waWatched ? (bn ? 'সচল ✓' : 'Live ✓') : (bn ? 'বাকি' : 'Setup'),
            tone: (waWatched ? 'success' : 'warning') as 'success' | 'warning' | 'primary' | 'neutral',
            ok: waWatched,
            href: '/m/whatsapp-business',
          },
          {
            icon: 'brain' as const,
            label: bn ? 'সহকারীর বুদ্ধি' : 'AI brain',
            value: aiOkCount !== null
              ? (bn
                ? `${n(aiOkCount)}টি চলছে${aiLimitCount > 0 ? ` · ${n(aiLimitCount)}টি বিশ্রামে` : ''}`
                : `${aiOkCount} working${aiLimitCount > 0 ? ` · ${aiLimitCount} resting` : ''}`)
              : (o?.ai?.connected ? (bn ? 'যুক্ত আছে' : 'Connected') : (bn ? 'দেখা হচ্ছে…' : 'Checking…')),
            badge: aiOkCount !== null ? (aiOkCount > 0 ? (bn ? `${n(aiOkCount)}টি সচল` : `${aiOkCount} ok`) : (bn ? 'বন্ধ' : 'Down')) : (bn ? 'অপেক্ষা' : 'Wait'),
            tone: ((aiOkCount ?? 0) > 0 ? 'success' : 'warning') as 'success' | 'warning' | 'primary' | 'neutral',
            ok: (aiOkCount ?? 0) > 0,
            href: '/ai',
          },
          {
            icon: 'cellphone-check' as const,
            label: bn ? 'ফোনে পেছনে চলা সেবা' : 'Keeps running on phone',
            value: !setupNeeded && bridge.serviceAlive
              ? (bn ? 'চলছে — অ্যাপ না খুললেও সচল থাকবে' : 'Running in background')
              : (bn ? 'অনুমতি বা ব্যাটারি সেটিং ঠিক করুন' : 'Check permissions'),
            badge: !setupNeeded && bridge.serviceAlive ? (bn ? 'চলছে ✓' : 'Live ✓') : (bn ? 'ঠিক করুন' : 'Fix'),
            tone: (!setupNeeded && bridge.serviceAlive ? 'success' : 'warning') as 'success' | 'warning' | 'primary' | 'neutral',
            ok: !setupNeeded && bridge.serviceAlive,
            href: '/setup',
          },
        ].map((row, idx) => (
          <Pressable
            key={row.label}
            accessibilityRole="button"
            onPress={() => go(row.href)}
            style={({ pressed }) => [{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              minHeight: 54,
              paddingVertical: 8,
              borderTopWidth: idx === 0 ? 0 : 1,
              borderTopColor: colors.border,
              opacity: pressed ? 0.75 : 1,
            }]}
          >
            <View style={{ width: 34, height: 34, borderRadius: 11, backgroundColor: row.ok ? colors.primaryTint : colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={row.icon} size={18} color={row.ok ? colors.primary : colors.warning} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: colors.textPrimary }}>{row.label}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: colors.textSecondary }}>{row.value}</Text>
            </View>
            <AppBadge tone={row.tone} label={row.badge} />
            <AppIcon name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>
        ))}
      </Card>

      <AppSectionHeader title={bn ? 'দ্রুত কাজ' : 'Quick actions'} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[
          { icon: 'microphone' as const, bn: 'কথা বলুন', en: 'Talk', onPress: () => setVoiceOpen(true) },
          { icon: 'inbox-outline' as const, bn: 'বার্তা', en: 'Messages', onPress: () => go('/inbox') },
          { icon: 'checkbox-marked-circle-outline' as const, bn: 'কাজ', en: 'Tasks', onPress: () => go('/tasks') },
          { icon: 'weather-sunny' as const, bn: 'সারাংশ', en: 'Digest', onPress: () => go('/digest') },
        ].map((item) => (
          <Pressable
            key={item.bn}
            accessibilityRole="button"
            onPress={item.onPress}
            style={({ pressed }) => [{ flex: 1, minHeight: 74, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: design.cardBorder, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 4 }, pressed && { opacity: 0.78 }]}
          >
            <AppIcon name={item.icon} size={22} color={colors.primary} />
            <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '800', color: colors.textPrimary }}>{bn ? item.bn : item.en}</Text>
          </Pressable>
        ))}
      </View>

      <AppSectionHeader title={bn ? 'এখনকার অবস্থা' : 'Current status'} />
      <TileGrid>
        <StatTile icon="message-text-outline" label={bn ? 'বার্তা বাকি' : 'Waiting'} value={n(o?.waiting ?? 0)} tone={accents.green} onPress={() => go('/inbox', { view: 'waiting' })} />
        <StatTile icon="alert-circle-outline" label={bn ? 'জরুরি' : 'Urgent'} value={n(urgentTotal)} tone={urgentTotal > 0 ? accents.orange : accents.green} onPress={() => go('/inbox', { view: 'urgent' })} />
        <StatTile icon="checkbox-marked-outline" label={bn ? 'বাকি কাজ' : 'Open tasks'} value={n(o?.tasks_open ?? openTasks.length)} tone={accents.blue} onPress={() => go('/tasks')} />
        <StatTile icon="storefront-outline" label={bn ? 'দোকান ও পেমেন্ট' : 'Shop & Pay'} value={bn ? 'দেখুন' : 'Open'} tone={accents.purple} onPress={() => go('/coex')} />
        {typeof o?.sent_today === 'number' ? (
          <StatTile icon="send-check-outline" label={bn ? 'আজ পাঠানো হয়েছে' : 'Sent today'} value={n(o.sent_today)} tone={accents.green} onPress={() => go('/sent-audit')} />
        ) : null}
        {showAi ? (
          <StatTile
            icon="brain"
            label={bn ? `বুদ্ধি চলছে${aiTotalCount != null ? ` (মোট ${n(aiTotalCount)}টি সংযোগ)` : ''}` : `AI working${aiTotalCount != null ? ` (of ${aiTotalCount})` : ''}`}
            value={aiOkCount != null ? n(aiOkCount) : aiStatus?.enabled === false ? (bn ? 'বন্ধ' : 'Off') : (bn ? 'দেখা হচ্ছে…' : 'Checking…')}
            tone={aiStatus?.enabled === false || aiOkCount === 0 ? accents.orange : accents.green}
            onPress={() => go('/ai')}
          />
        ) : null}
      </TileGrid>
      {showAi && aiStatus?.note ? (
        <Text style={{ fontSize: 12.5, lineHeight: 19, color: colors.textSecondary }}>{aiStatus.note}</Text>
      ) : null}

      <AppSectionHeader title={bn ? 'যুক্ত অ্যাপ' : 'Connected apps'} actionLabel={bn ? 'সব অ্যাপ' : 'All apps'} onAction={() => go('/channels')} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {MODULES.slice(0, 4).map((m) => (
          <Pressable
            key={m.key}
            accessibilityRole="button"
            onPress={() => go('/m/[key]', { key: m.key })}
            style={({ pressed }) => [{ flex: 1, minHeight: 68, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: design.cardBorder, alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4 }, pressed && { opacity: 0.78 }]}
          >
            <AppIcon name={m.icon} size={20} color={colors.primary} />
            <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '700', color: colors.textPrimary }}>{bn ? m.bn : m.en}</Text>
          </Pressable>
        ))}
      </View>

      {o?.alerts_held && o.alerts_held.count > 0 ? (
        <Card icon="bell-sleep-outline" title={bn ? 'আটকে থাকা জরুরি জানান' : 'Waiting urgent messages'} onPress={() => go('/inbox', { view: 'held' })}>
          <Text>{bn
            ? `${n(o.alerts_held.count)}টি জরুরি জানান আটকে ছিল${heldReason ? ` — কারণ: ${heldReason}` : ''}। ${HELD_P45_BN}`
            : `${o.alerts_held.count} urgent message(s) were waiting${heldReason ? ` — reason: ${heldReason}` : ''}. ${HELD_P45_EN}`}</Text>
          {o.alerts_held.items.length > 0 ? (
            <Text style={{ opacity: 0.7, fontSize: 12, marginTop: 4 }}>{[...new Set(o.alerts_held.items.map((i) => i.who))].join(', ')}</Text>
          ) : null}
          <View style={{ marginTop: 8 }}><AppButton variant="secondary" label={bn ? 'জরুরিগুলো দেখুন' : 'See urgent'} onPress={() => go('/inbox', { view: 'held' })} /></View>
        </Card>
      ) : null}

      {/* 3. Segmented 3-Tab Home Action Feed */}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[
          { k: 'urgent' as HomeTab, bn: `জরুরি (${n(o ? urgentTotal : urgentCombined.length)})`, en: `Urgent (${o ? urgentTotal : urgentCombined.length})` },
          { k: 'drafts' as HomeTab, bn: `খসড়া (${n(o?.drafts ?? draftItems.length)})`, en: `Drafts (${o?.drafts ?? draftItems.length})` },
          { k: 'tasks' as HomeTab, bn: `কাজ (${n(o?.tasks_open ?? openTasks.length)})`, en: `Tasks (${o?.tasks_open ?? openTasks.length})` },
        ].map((t) => {
          const active = homeTab === t.k;
          return (
            <Pressable
              key={t.k}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setHomeTab(t.k)}
              style={({ pressed }) => [{
                flex: 1,
                minHeight: 48,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? colors.primary : colors.surface,
                borderWidth: 1,
                borderColor: active ? colors.primary : colors.border,
              }, pressed && { opacity: 0.75 }]}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: active ? colors.onPrimary : colors.textPrimary }}>
                {bn ? t.bn : t.en}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Tab 1: Urgent & Family (+ Personal/Business lens) */}
      {homeTab === 'urgent' ? (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <ChipGroup<Lens>
              options={['personal', 'business']}
              value={lens}
              labelOf={(l) => (l === 'personal' ? (bn ? 'পরিবার ও জরুরি' : 'Family & Urgent') : (bn ? 'ব্যবসায়িক খোঁজ' : 'Business'))}
              onChange={(l) => { if (l) setLens(l); }}
            />
            <Pressable accessibilityRole="button" onPress={() => go('/inbox', { view: lens === 'personal' ? 'urgent' : 'work' })}>
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>{bn ? 'সব দেখুন ›' : 'See all ›'}</Text>
            </Pressable>
          </View>
          {lens === 'personal' ? (
            <>
              {urgentCombined.length === 0 ? (
                (family.loading || urgent.loading) && !family.data && !urgent.data
                  ? <EmptyNote icon="timer-sand" text={bn ? 'দেখে নিচ্ছি…' : 'Checking…'} />
                  : <EmptyNote icon="check-circle-outline" text={bn ? 'পরিবারের বা জরুরি কোনো বার্তা বাকি নেই ✓' : 'No family or urgent messages waiting ✓'} />
              ) : (
                <View style={{ gap: 8 }}>
                  {urgentCombined.slice(0, 5).map((x: Contact) => (
                    <ContactRow key={x.id} contact={x} onPress={openContact} onChanged={reloadAll} />
                  ))}
                </View>
              )}
            </>
          ) : (
            <>
              {biz.data?.available ? (
                <TileGrid>
                  <StatTile icon="cart-outline" label={bn ? 'বাকি অর্ডার' : 'Orders'} value={n(biz.data?.pending_orders ?? 0)} tone={biz.data?.pending_orders ? accents.orange : undefined} onPress={() => go('/coex')} />
                  <StatTile icon="briefcase-outline" label={bn ? 'বাকি বুকিং' : 'Bookings'} value={n(biz.data?.pending_bookings ?? 0)} tone={biz.data?.pending_bookings ? accents.orange : undefined} onPress={() => go('/coex')} />
                  <StatTile icon="account-star-outline" label={bn ? 'নতুন খদ্দের' : 'New leads'} value={n(biz.data?.new_leads ?? 0)} tone={biz.data?.new_leads ? accents.green : undefined} onPress={() => go('/inbox', { view: 'work' })} />
                  <StatTile icon="file-account-outline" label={bn ? 'আবেদন' : 'Applications'} value={n(biz.data?.new_applications ?? 0)} onPress={() => go('/inbox', { view: 'business' })} />
                </TileGrid>
              ) : null}
              {(work.data?.items ?? []).length === 0 ? (
                work.loading && !work.data
                  ? <EmptyNote icon="timer-sand" text={bn ? 'দেখে নিচ্ছি…' : 'Checking…'} />
                  : <EmptyNote icon="briefcase-check-outline" text={bn ? 'নতুন কাজের খোঁজ নেই' : 'No new work enquiries'} />
              ) : (
                <View style={{ gap: 8 }}>
                  {(work.data?.items ?? []).slice(0, 5).map((x: Contact) => (
                    <ContactRow key={x.id} contact={x} onPress={openContact} onChanged={reloadAll} />
                  ))}
                </View>
              )}
            </>
          )}
        </View>
      ) : null}

      {/* Tab 2: 1-Tap Draft Approval directly from Home */}
      {homeTab === 'drafts' ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: colors.textPrimary }}>
              {bn ? 'সাম্প্রতিক গুরুত্বপূর্ণ — খসড়া' : 'Recent important — drafts'}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => go('/inbox', { view: 'drafts' })}>
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>{bn ? 'বার্তার বাক্সে খুলুন ›' : 'Open in messages ›'}</Text>
            </Pressable>
          </View>
          {draftItems.length === 0 ? (
            drafts.loading && !drafts.data
              ? <EmptyNote icon="timer-sand" text={bn ? 'দেখে নিচ্ছি…' : 'Checking…'} />
              : <EmptyNote icon="check-circle-outline" text={bn ? 'কোনো খসড়া অপেক্ষায় নেই ✓' : 'No drafts waiting ✓'} />
          ) : (
            draftItems.slice(0, 6).map((x: Contact) => (
              <ContactRow key={x.id} contact={x} onPress={openContact} onChanged={reloadAll} />
            ))
          )}
        </View>
      ) : null}

      {/* Tab 3: Open & Proposed Tasks + Connected Apps */}
      {homeTab === 'tasks' ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: colors.textPrimary }}>
              {bn ? 'আজ আগে যা করবেন' : 'Do first today'}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => go('/tasks')}>
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>{bn ? 'সব কাজ ›' : 'All tasks ›'}</Text>
            </Pressable>
          </View>
          {openTasks.length === 0 ? (
            tasks.loading && !tasks.data
              ? <EmptyNote icon="timer-sand" text={bn ? 'দেখে নিচ্ছি…' : 'Checking…'} />
              : <EmptyNote icon="check-all" text={bn ? 'কোনো কাজ বাকি নেই ✓' : 'No open tasks ✓'} />
          ) : (
            openTasks.slice(0, 6).map((t: Task) => (
              <View
                key={t.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                  minHeight: 64,
                  borderRadius: 24,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                }}
              >
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                    <View style={{ paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 6, backgroundColor: t.proposed ? 'rgba(245,158,11,0.18)' : 'rgba(16,185,129,0.18)' }}>
                      <Text style={{ fontSize: 11, fontWeight: '800', color: t.proposed ? colors.warning : colors.success }}>
                        {t.proposed ? (bn ? 'প্রস্তাবিত' : 'Proposed') : (bn ? 'নিশ্চিত' : 'Confirmed')}
                      </Text>
                    </View>
                    {t.contact_name || t.contact_phone ? (
                      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, color: colors.textSecondary }}>{t.contact_name || t.contact_phone}</Text>
                    ) : null}
                  </View>
                  <Text style={{ fontWeight: '700', fontSize: 13.5, color: colors.textPrimary }}>{t.title}</Text>
                </View>
                {t.proposed ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void run(() => va.confirmTask(t.id), bn ? '✓ কাজটি নিশ্চিত করা হয়েছে' : '✓ Task confirmed')}
                    style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.primary }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: colors.onPrimary }}>{bn ? '✓ নিশ্চিত' : '✓ Confirm'}</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void run(() => va.toggleTask(t.id), bn ? '✓ কাজটি সম্পন্ন হয়েছে' : '✓ Task done')}
                    style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surfaceMuted }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: colors.textPrimary }}>{bn ? '✓ শেষ' : '✓ Done'}</Text>
                  </Pressable>
                )}
              </View>
            ))
          )}
        </View>
      ) : null}

      <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (সহকারীকে বলুন, অবস্থা ও দ্রুত সেটিং)' : 'Show more details (assistant box, status & shortcuts)'}>
        {/* Home AI Secretary Omnibox — kept intact inside fold */}
        <View style={{ padding: 14, borderRadius: 26, borderWidth: 1, borderColor: design.cardBorder, backgroundColor: colors.surface, gap: 10 }}>
          <Text style={{ fontSize: 15, fontWeight: '800', color: colors.textPrimary }}>{bn ? 'সহকারীকে বলুন' : 'Tell the assistant'}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'সহকারীকে বলুন বা প্রশ্ন করুন' : 'Ask the assistant'}
              onPress={() => go('/f0')}
              style={({ pressed }) => [{ flex: 1, minHeight: 52, paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.surfaceMuted, flexDirection: 'row', alignItems: 'center', gap: 8 }, pressed && { opacity: 0.7 }]}
            >
              <AppIcon name="auto-fix" size={18} color={colors.primary} />
              <Text numberOfLines={2} style={{ flex: 1, fontSize: 13.5, lineHeight: 19, color: colors.textSecondary }}>
                {bn ? 'লিখুন, অথবা ভয়েস, ছবি বা ভিডিও দিন…' : 'Write, or share voice, photo or video…'}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'ভয়েস বিশ্লেষণ' : 'Voice analysis'} onPress={() => go('/f0', { pick: 'audio' })}
              style={({ pressed }) => [{ width: 52, height: 52, borderRadius: 999, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
              <AppIcon name="microphone-outline" size={20} color={colors.primary} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'ছবি বা রসিদ বিশ্লেষণ' : 'Photo analysis'} onPress={() => go('/f0', { pick: 'image' })}
              style={({ pressed }) => [{ width: 52, height: 52, borderRadius: 999, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
              <AppIcon name="image-outline" size={20} color={colors.primary} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'ভিডিও বিশ্লেষণ' : 'Video analysis'} onPress={() => go('/f0', { pick: 'video' })}
              style={({ pressed }) => [{ width: 52, height: 52, borderRadius: 999, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
              <AppIcon name="video-outline" size={20} color={colors.primary} />
            </Pressable>
          </View>
          <View style={{ position: 'relative' }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, alignItems: 'center', paddingRight: 28 }}>
              {[
                { bn: 'যোগাযোগ কেন্দ্র', en: 'Channels', cmd: '', href: '/communication' },
                { bn: 'মিসড কল', en: 'Missed calls', cmd: 'মিসড কল', href: '' },
                { bn: 'কার উত্তর বাকি', en: 'Who is waiting', cmd: 'কার উত্তর বাকি', href: '' },
                { bn: 'আমার কাজ', en: 'My tasks', cmd: 'আমার কাজ', href: '' },
                { bn: 'দোকান ও পেমেন্ট', en: 'Shop & Pay', cmd: '', href: '/coex' },
                { bn: 'জরুরি', en: 'Urgent', cmd: 'জরুরি', href: '' },
              ].map((q) => (
                <Pressable
                  key={q.bn}
                  accessibilityRole="button"
                  onPress={() => (q.href ? go(q.href) : go('/f0', { cmd: q.cmd }))}
                  style={({ pressed }) => [{ paddingHorizontal: 14, paddingVertical: 10, minHeight: 48, justifyContent: 'center', borderRadius: 999, backgroundColor: colors.surfaceMuted }, pressed && { opacity: 0.7 }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>{bn ? q.bn : q.en}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <LinearGradient colors={['transparent', colors.surface]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 28 }} pointerEvents="none" />
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => go('/rules')}
          style={({ pressed }) => [{
            paddingHorizontal: 16,
            paddingVertical: 14,
            minHeight: 64,
            borderRadius: 24,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            gap: 2,
          }, pressed && { opacity: 0.75 }]}
        >
          <Text style={{ fontSize: 15, fontWeight: '800', color: colors.textPrimary }}>{bn ? 'আমার অবস্থা ও নিয়ম ›' : 'My status & rules ›'}</Text>
          <Text numberOfLines={2} style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary }}>
            {bn ? `ফোন হাতে থাকলে খসড়া: ${(c?.presence_draft_when_active ?? true) ? 'চালু ✓' : 'বন্ধ'} · কল উত্তর: ${(c?.call_tactical_reply ?? true) ? 'চালু ✓' : 'বন্ধ'}` : `Draft when holding phone: ${(c?.presence_draft_when_active ?? true) ? 'On ✓' : 'Off'} · Call reply: ${(c?.call_tactical_reply ?? true) ? 'On ✓' : 'Off'}`}
            {o?.presence && o.presence.state !== 'unknown' ? ` · ${bn ? PRESENCE[o.presence.state].bn : PRESENCE[o.presence.state].en}` : ''}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '800', color: colors.primary }}>
            {c?.owner_whatsapp ? `WhatsApp রিপোর্ট: ${maskPhone(c.owner_whatsapp)}` : (bn ? 'WhatsApp রিপোর্ট সেট করুন ›' : 'Set WhatsApp report ›')}
          </Text>
        </Pressable>

        <TileGrid>
          <StatTile icon="plus-circle-outline" label={bn ? 'যোগ করুন' : 'Add'} value={bn ? 'নতুন কাজ' : 'New task'} onPress={() => go('/tasks')} />
          <StatTile icon="brain" label={bn ? 'খুলুন' : 'Open'} value={bn ? 'সহকারীর বুদ্ধি' : 'AI setup'} onPress={() => go('/ai')} />
          <StatTile icon="bell-ring-outline" label={bn ? 'বাজিয়ে দেখুন' : 'Try it'} value={bn ? 'অ্যালার্ম' : 'Alarm'} onPress={() => { testAlert(); showSnackbar(bn ? 'অ্যালার্ম বাজানো হয়েছে' : 'Alarm sent', 'info'); }} />
          <StatTile icon="robot-outline" label={bn ? 'দেখুন' : 'View'} value={bn ? 'নিয়ম' : 'Rules'} onPress={() => go('/rules')} />
        </TileGrid>
      </MoreBox>
      <VoiceConversationModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
    </Page>
  );
}
