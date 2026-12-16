import { useCallback, useEffect, useState } from 'react';
import { DecisionCard } from '../src/va/DecisionCard';
import { decisionList } from '../src/va/homeDecisions';
import { Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton, AppSectionHeader, AppBadge } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, EmptyNote, MoreBox, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { AppBottomSheet } from '../src/ui/AppBottomSheet';
import { useAppPreferences } from '../src/app/AppPreferences';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { va, clearApiCache, type Contact, errTone } from '../src/va/api';
import { activeRoleNames } from '../src/va/roles';
import { useLoad } from '../src/va/hooks';
import { useShell } from '../src/va/shell';
import { snapshotAgeLabel, stalenessLevel } from '../src/va/staleness';
import { Page, Status } from '../src/va/Page';
import { ContactRow } from '../src/va/ContactRow';
import { StatTile, TileGrid } from '../src/va/StatTile';
import { MODULES } from '../src/va/modules';
import { PERMISSIONS } from '../src/va/permissions';
import { HELD_P45_BN, HELD_P45_EN, PRESENCE, assistantPower } from '../src/va/labels';
import { getStatus, testAlert } from '../modules/va-bridge';
import { VoiceConversationModal } from '../src/va/VoiceConversation';

/** One stable row handler for every list on this screen (see ContactRow). */
const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);

const FOR = [
  { k: '', bn: 'পরের সময়সূচি পর্যন্ত', en: 'Until the schedule changes', min: 0 },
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

/** "আরও দেখুন" → ব্যবসার খোঁজ: orders, bookings, new buyers and applications, then the latest
 *  work enquiries. Mounted only when the fold is open, so Home never fetches it unseen. */
function HomeBusiness() {
  const { bn, accents, language } = useKit();
  const n = (v: number) => formatBangladeshNumber(v, language);
  // People the assistant marked as business (the server's "work" list is only "normal priority").
  const work = useLoad(() => va.contacts('business'), 'contacts:business-home', 60000);
  const biz = useLoad(() => va.business(), 'business');
  const go = (href: string, params?: Record<string, string>) => router.push((params ? { pathname: href, params } : href) as never);
  const items = work.data?.items ?? [];
  return (
    <View style={{ gap: 10 }}>
      <AppSectionHeader title={bn ? 'ব্যবসার খোঁজ' : 'Business'} actionLabel={bn ? 'সব দেখুন' : 'See all'} onAction={() => go('/inbox', { view: 'business' })} />
      {biz.data?.available ? (
        <TileGrid>
          <StatTile icon="cart-outline" label={bn ? 'বাকি অর্ডার' : 'Orders'} value={n(biz.data.pending_orders ?? 0)} tone={biz.data.pending_orders ? accents.orange : undefined} onPress={() => go('/coex')} />
          <StatTile icon="briefcase-outline" label={bn ? 'বাকি বুকিং' : 'Bookings'} value={n(biz.data.pending_bookings ?? 0)} tone={biz.data.pending_bookings ? accents.orange : undefined} onPress={() => go('/coex')} />
          <StatTile icon="account-star-outline" label={bn ? 'নতুন খদ্দের' : 'New leads'} value={n(biz.data.new_leads ?? 0)} tone={biz.data.new_leads ? accents.green : undefined} onPress={() => go('/inbox', { view: 'business' })} />
          <StatTile icon="file-account-outline" label={bn ? 'আবেদন' : 'Applications'} value={n(biz.data.new_applications ?? 0)} onPress={() => go('/inbox', { view: 'business' })} />
        </TileGrid>
      ) : null}
      {items.length === 0 ? (
        <EmptyNote icon={work.loading && !work.data ? 'timer-sand' : 'briefcase-check-outline'} text={work.loading && !work.data ? (bn ? 'দেখে নিচ্ছি…' : 'Checking…') : (bn ? 'নতুন কাজের খোঁজ নেই' : 'No new work enquiries')} />
      ) : (
        <View style={{ gap: 8 }}>
          {items.slice(0, 5).map((x: Contact) => (
            <ContactRow key={x.id} contact={x} onPress={openContact} onChanged={work.reload} />
          ))}
        </View>
      )}
    </View>
  );
}

export default function DashboardScreen() {
  const { bn, language, colors } = useKit();
  const { themeMode, design } = useAppPreferences();
  const { showSnackbar } = useAppFeedback();
  const [statusOpen, setStatusOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  // One overview poll carries every count (30 s). The three lists behind "আপনার সিদ্ধান্ত লাগবে"
  // poll every 60 s and also refresh at once on onInboxChanged (hooks.ts) and pull-to-refresh.
  // The business lists live in <HomeBusiness/> and load only when "আরও দেখুন" is opened.
  const overview = useLoad(() => va.overview(), 'overview', 30000);
  const family = useLoad(() => va.contacts('family'), 'family', 60000);
  const urgent = useLoad(() => va.contacts('urgent'), 'urgent', 60000);
  const drafts = useLoad(() => va.contacts('drafts'), 'drafts-home', 60000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);
  const aiHub = useLoad(() => va.aiHub(), 'ai-hub', 60000);
  const [busy, setBusy] = useState(false);
  const [forKey, setForKey] = useState('');
  const bridge = getStatus();
  const n = (v: number) => formatBangladeshNumber(v, language);
  const o = overview.data;
  const c = cfg.data?.config;
  const power = assistantPower(o);
  const auto = power === 'auto';
  const setupNeeded = PERMISSIONS.filter((p) => p.grade === 'must').some((p) => !p.ok(bridge));
  // Owner 2026-12-16: one status everywhere — the one in force now (hand-picked, or the time schedule), same as the header.
  const nowKey = o?.status_now?.key ?? cfg.data?.status_now?.key ?? c?.status.key ?? 'free';
  const status = c?.statuses.find((s) => s.key === nowKey);
  const nowLabel = o?.status_now?.label || status?.label;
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
        // Only the parts that exist — never "০টি জরুরি বার্তা ও ৮টি খসড়া".
        ? (bn
          ? [o.urgent > 0 ? `${n(o.urgent)}টি জরুরি বার্তা` : '', o.drafts > 0 ? `${n(o.drafts)}টি তৈরি উত্তর` : ''].filter(Boolean).join(' ও ') + ' আপনার অপেক্ষায়'
          : [o.urgent > 0 ? `${o.urgent} urgent` : '', o.drafts > 0 ? `${o.drafts} ready replies` : ''].filter(Boolean).join(' & ') + ' waiting for you')
        : o.waiting > 0
          ? (bn ? `${n(o.waiting)}টি বার্তার উত্তর বাকি আছে` : `${o.waiting} messages need a reply`)
          : (bn ? 'এখন সব শান্ত। কারও উত্তর বাকি নেই ✓' : 'All quiet. Nobody is waiting ✓');
  // "আপনার সিদ্ধান্ত লাগবে": urgent people first, then everyone with a ready reply — one card per person.
  const decisions = decisionList(family.data?.items ?? [], urgent.data?.items ?? [], drafts.data?.items ?? []);
  const go = (href: string, params?: Record<string, string>) => router.push((params ? { pathname: href, params } : href) as never);

  // Pull-to-refresh / a card changed: reload what is on screen. Each reload is a stable
  // callback from useLoad, so memoised cards keep their handler.
  const { reload: reloadOverview } = overview;
  const { reload: reloadCfg } = cfg;
  const { reload: reloadAiHub } = aiHub;
  const { reload: reloadFamily } = family;
  const { reload: reloadUrgent } = urgent;
  const { reload: reloadDrafts } = drafts;
  const reloadAll = useCallback(() => {
    void reloadOverview();
    void reloadCfg();
    void reloadAiHub();
    void reloadFamily(); void reloadUrgent(); void reloadDrafts();
  }, [reloadOverview, reloadCfg, reloadAiHub, reloadFamily, reloadUrgent, reloadDrafts]);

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
      refreshing={!!o && (overview.loading || family.loading || urgent.loading || drafts.loading)}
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
            {/* UX 2026-12-16: one plain line says whether the assistant is working; tap = status & switches.
                Hidden while loading: the summary line above already says "দেখে নিচ্ছি…". */}
            {o ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'সহকারীর অবস্থা ও চালু/বন্ধ' : 'Assistant state and switches'}
              onPress={() => (power === 'stopped' ? go('/master-plan') : setStatusOpen(true))}
              style={({ pressed }) => [{ alignSelf: 'flex-start', marginTop: 12, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: power === 'stopped' || power === 'off' ? '#FDE68A' : '#C8F169', flexDirection: 'row', alignItems: 'center', gap: 8 }, pressed && { opacity: 0.8 }]}
            >
              <Text style={{ color: '#073B2E', fontSize: 15, fontWeight: '800' }}>
                {power === 'stopped'
                  ? (bn ? '⏸ সহকারী থামানো আছে — আবার চালাতে চাপুন' : '⏸ Assistant is stopped — tap to resume')
                  : power === 'off'
                    ? (bn ? '⏸ সহকারী বন্ধ — চালু করতে চাপুন' : '⏸ Assistant off — tap to turn on')
                    : auto
                      ? (bn ? '✅ সহকারী চালু · নিজে উত্তর দিচ্ছে' : '✅ Assistant on · replying')
                      : (bn ? '✅ সহকারী চালু · আপনার অনুমতিতে উত্তর' : '✅ Assistant on · asks before replying')}
              </Text>
            </Pressable>
            ) : null}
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
              {nowLabel ?? (bn ? 'ফ্রি আছি' : 'Free')} ▾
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
            <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.textSecondary }}>
              {(o?.status_now?.source ?? cfg.data?.status_now?.source) === 'schedule'
                ? (bn ? '⏱ এখনকার অবস্থা সময়সূচি থেকে — সময় হলে নিজে বদলাবে।' : '⏱ From your schedule — it changes by itself.')
                : (bn ? 'নিজে বেছে নিলে পরের সময়সূচি পর্যন্ত থাকবে, তারপর নিজে বদলাবে।' : 'A status you pick lasts until the next scheduled change.')}
              {'  '}
              <Text accessibilityRole="link" onPress={() => { setStatusOpen(false); router.push('/routine' as never); }} style={{ color: colors.primary, fontWeight: '800' }}>
                {bn ? 'সময় সাজান ›' : 'Set times ›'}
              </Text>
            </Text>
          ) : null}
          {c ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {c.statuses.map((s) => {
                const active = nowKey === s.key;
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
              {power === 'stopped' ? (
                <AppButton icon="play" label={bn ? 'সহকারী থামানো আছে — আবার চালান' : 'Assistant stopped — resume'} onPress={() => { setStatusOpen(false); go('/master-plan'); }} />
              ) : (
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
              )}
            </View>
          ) : null}
        </AppBottomSheet>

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

      {/* UX 2026-12-16 (approved demo): 1) what needs YOU, 2) four big doors, 3) what the assistant did. */}
      <AppSectionHeader
        title={bn ? `আপনার সিদ্ধান্ত লাগবে${decisions.length ? ` (${n(decisions.length)})` : ''}` : `Needs your decision${decisions.length ? ` (${decisions.length})` : ''}`}
        actionLabel={bn ? 'সব দেখুন' : 'See all'}
        onAction={() => go('/inbox', { view: 'waiting' })}
      />
      {decisions.length === 0 ? (
        (family.loading || urgent.loading || drafts.loading) && !family.data && !urgent.data && !drafts.data
          ? <EmptyNote icon="timer-sand" text={bn ? 'দেখে নিচ্ছি…' : 'Checking…'} />
          : <EmptyNote icon="check-circle-outline" text={bn ? 'এখন আপনার কিছু করার নেই — সহকারী সামলাচ্ছে ✓' : 'Nothing needs you right now ✓'} />
      ) : (
        <View style={{ gap: 12 }}>
          {decisions.slice(0, 3).map((x) => (
            <DecisionCard key={x.id} contact={x} onOpen={openContact} onChanged={reloadAll} />
          ))}
          {decisions.length > 3 ? (
            <AppButton variant="secondary" label={bn ? `আরও ${n(decisions.length - 3)} জন অপেক্ষায় — দেখুন` : `${decisions.length - 3} more waiting`} onPress={() => go('/inbox', { view: 'waiting' })} />
          ) : null}
        </View>
      )}

      <AppSectionHeader title={bn ? 'এক চাপে' : 'One tap'} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {[
          { icon: 'message-text-outline' as const, t: bn ? 'বার্তা' : 'Messages', sub: o ? (o.waiting > 0 ? (bn ? `${n(o.waiting)} জনের উত্তর বাকি` : `${o.waiting} waiting`) : (bn ? 'কারও উত্তর বাকি নেই' : 'Nobody waiting')) : '…', red: false, onPress: () => go('/inbox') },
          { icon: 'bell-alert-outline' as const, t: bn ? 'জরুরি' : 'Urgent', sub: o ? (urgentTotal > 0 ? (bn ? `${n(urgentTotal)}টি এখনই দেখুন` : `${urgentTotal} to see now`) : (bn ? 'জরুরি কিছু নেই' : 'Nothing urgent')) : '…', red: urgentTotal > 0, onPress: () => go('/inbox', { view: 'urgent' }) },
          { icon: 'checkbox-marked-circle-outline' as const, t: bn ? 'কাজ' : 'Tasks', sub: o ? (o.tasks_open > 0 ? (bn ? `${n(o.tasks_open)}টি বাকি${o.tasks_late > 0 ? `, ${n(o.tasks_late)}টি দেরি` : ''}` : `${o.tasks_open}${o.tasks_late > 0 ? `, ${o.tasks_late} late` : ''}`) : (bn ? 'কোনো কাজ বাকি নেই' : 'No tasks')) : '…', red: (o?.tasks_late ?? 0) > 0, onPress: () => go('/tasks') },
          { icon: 'microphone' as const, t: bn ? 'কথা বলুন' : 'Talk', sub: bn ? 'মুখে বলুন, সহকারী করবে' : 'Say it, the assistant does it', red: false, onPress: () => setVoiceOpen(true) },
        ].map((tile) => (
          <Pressable
            key={tile.t}
            accessibilityRole="button"
            accessibilityLabel={`${tile.t}, ${tile.sub}`}
            onPress={tile.onPress}
            style={({ pressed }) => [{ flexBasis: '47%', flexGrow: 1, minHeight: 108, borderRadius: 22, padding: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: tile.red ? colors.danger : design.cardBorder, justifyContent: 'space-between', gap: 8 }, pressed && { opacity: 0.8 }]}
          >
            <AppIcon name={tile.icon} size={28} color={tile.red ? colors.danger : colors.primary} />
            <View>
              <Text style={{ fontSize: 17, fontWeight: '800', color: colors.textPrimary }}>{tile.t}</Text>
              <Text numberOfLines={2} style={{ fontSize: 14, lineHeight: 20, color: tile.red ? colors.danger : colors.textSecondary, fontWeight: tile.red ? '800' : '500' }}>{tile.sub}</Text>
            </View>
          </Pressable>
        ))}
      </View>

      {o ? (
        <Card icon="robot-happy-outline" title={bn ? 'আজ সহকারী যা করেছে' : 'What the assistant did today'} onPress={() => go('/digest')}>
          <View style={{ gap: 8 }}>
            {[
              typeof o.sent_today === 'number' ? { i: '💬', t: bn ? `আজ ${n(o.sent_today)}টি উত্তর পাঠিয়েছে` : `Sent ${o.sent_today} replies today` } : null,
              { i: '✏️', t: o.drafts > 0 ? (bn ? `${n(o.drafts)}টি উত্তর লিখে আপনার অনুমতির অপেক্ষায়` : `${o.drafts} replies waiting for your OK`) : (bn ? 'অনুমতির অপেক্ষায় কোনো উত্তর নেই' : 'No replies waiting for you') },
              held > 0 ? { i: '🔕', t: bn ? `${n(held)}টি জরুরি জানান চুপ রাখা ছিল${heldReason ? ` (${heldReason})` : ''}` : `${held} urgent alerts were held` } : null,
              o.failed_24h > 0 ? { i: '⚠️', t: bn ? `${n(o.failed_24h)}টি বার্তা যায়নি — চাপুন, দেখুন` : `${o.failed_24h} messages failed` } : null,
            ].filter((x): x is { i: string; t: string } => !!x).map((row) => (
              <View key={row.t} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                <Text style={{ fontSize: 16 }}>{row.i}</Text>
                <Text style={{ flex: 1, fontSize: 15, lineHeight: 22, color: colors.textPrimary }}>{row.t}</Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      <MoreBox title={bn ? 'আরও দেখুন' : 'More'} hint={bn ? 'সহকারীর অবস্থা, যুক্ত অ্যাপ, ব্যবসা ও দ্রুত সেটিং' : 'Assistant state, apps, business & shortcuts'}>
      <Card icon="compass-outline" title={bn ? 'সহকারী এখন কী করছে?' : 'What the assistant is doing'}>
        {[
          {
            icon: 'power' as const,
            label: bn ? 'সব চালু/বন্ধ সুইচ (নিজে উত্তর)' : 'All on/off switch',
            value: !o
              ? (bn ? 'দেখা হচ্ছে…' : 'Checking…')
              : power === 'stopped'
                ? (bn ? 'থামানো আছে — বার্তা শুধু জমা হচ্ছে। চাপুন: আবার চালান' : 'Stopped — messages are only collected')
              : !o.enabled
                ? (bn ? 'বন্ধ — বার্তা শুধু জমা হচ্ছে। চাপুন: কোথায় নিরাপদে চালু করা যায় দেখুন' : 'Off — messages collected safely')
                : auto
                  ? (bn ? 'চালু — নিজে উত্তর ও খসড়া দিচ্ছে' : 'On — replying automatically')
                  : (bn ? 'শুধু খসড়া — আপনার অনুমোদনে উত্তর যাবে' : 'Drafts only — needs approval'),
            badge: !o ? (bn ? 'অপেক্ষা' : 'Wait') : power === 'stopped' ? (bn ? 'থামানো' : 'Stopped') : !o.enabled ? (bn ? 'বন্ধ' : 'Off') : auto ? (bn ? 'চালু ✓' : 'On ✓') : (bn ? 'খসড়া' : 'Drafts'),
            tone: (!o ? 'neutral' : power === 'stopped' || !o.enabled ? 'warning' : auto ? 'success' : 'primary') as 'success' | 'warning' | 'primary' | 'neutral',
            ok: power === 'auto' || power === 'drafts',
            href: power === 'stopped' ? '/master-plan' : auto ? '/rules' : '/trust',  // off: go to the trust ladder (safe, step-by-step switch-on)
          },
          {
            icon: 'whatsapp' as const,
            label: 'WhatsApp Business (Co Existence)',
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

      <HomeBusiness />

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
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'কথা বলুন — সহকারীর সঙ্গে ভয়েসে' : 'Talk by voice'} onPress={() => setVoiceOpen(true)}
              style={({ pressed }) => [{ width: 52, height: 52, borderRadius: 999, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
              <AppIcon name="microphone-outline" size={20} color={colors.primary} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'ভয়েস, ছবি, রসিদ বা ভিডিও দিন — সহকারী বুঝে বলবে' : 'Share voice, photo or video'} onPress={() => go('/f0', { pick: 'any' })}
              style={({ pressed }) => [{ width: 52, height: 52, borderRadius: 999, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
              <AppIcon name="paperclip" size={20} color={colors.primary} />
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

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[
            { icon: 'plus-circle-outline' as const, t: bn ? 'নতুন কাজ যোগ করুন' : 'Add a task', onPress: () => go('/tasks') },
            { icon: 'brain' as const, t: bn ? 'সহকারীর বুদ্ধি' : 'Assistant brain', onPress: () => go('/ai') },
            { icon: 'bell-ring-outline' as const, t: bn ? 'অ্যালার্ম বাজিয়ে দেখুন' : 'Test the alarm', onPress: () => { testAlert(); showSnackbar(bn ? 'অ্যালার্ম বাজানো হয়েছে' : 'Alarm sent', 'info'); } },
            { icon: 'storefront-outline' as const, t: bn ? 'দোকান ও পেমেন্ট' : 'Shop & Pay', onPress: () => go('/coex') },
          ].map((a) => (
            <Pressable
              key={a.t}
              accessibilityRole="button"
              onPress={a.onPress}
              style={({ pressed }) => [{ flexBasis: '47%', flexGrow: 1, minHeight: 60, borderRadius: 18, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: design.cardBorder }, pressed && { opacity: 0.8 }]}
            >
              <AppIcon name={a.icon} size={22} color={colors.primary} />
              <Text numberOfLines={2} style={{ flex: 1, fontSize: 14.5, fontWeight: '700', color: colors.textPrimary }}>{a.t}</Text>
            </Pressable>
          ))}
        </View>
        <AppButton
          variant="secondary"
          icon="whatsapp"
          disabled={busy}
          label={bn ? 'আজকের রিপোর্ট আমার WhatsApp-এ পাঠান' : 'Send today\'s report to my WhatsApp'}
          onPress={() => void run(() => va.sendOwnerReport(), bn ? '✓ রিপোর্ট WhatsApp-এ পাঠানোর জন্য দেওয়া হয়েছে — WhatsApp-এ না গেলে তবেই SMS যাবে' : '✓ Report queued for WhatsApp (SMS only if WhatsApp fails)')}
        />
      </MoreBox>
      <VoiceConversationModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
    </Page>
  );
}
