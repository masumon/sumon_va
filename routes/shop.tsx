/**
 * SUMONIX AI — ABO ENTERPRISE Business Unit (1:1 with renderABO() in docs/new impliment/sumonix-ai-app-final.html).
 * Five tabs: অর্ডার ও খবর · চার্ট · পণ্য ও স্টক · ১৪ ইন্টেন্ট · ওয়েবসাইট ও সংযোগ.
 * Everything is real data from the existing ABO connection (events, business counts, catalog cache, link,
 * automation switch, keys, audit). Nothing from the old page was dropped — only the look is new.
 * Owner rules kept: the website is checked once when the page opens (never polled); keys are never shown back.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import {
  ContextBadge, GlassCard, NocturneButton, NocturneSwitch, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import { SvgBarChart, SvgMultiDonut } from '../src/ui/nocturne/NocturneCharts';
import { ABO_14_INTENTS } from '../src/theme/nocturne';
import { va, errTone, type AboApproval, type AboEvent, type QuickCatalogItem } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { bd } from '../src/va/bd';
import { HelperLinks } from '../src/va/ui/HelperLinks';

type Tab = 'orders' | 'charts' | 'catalog' | 'intents' | 'website';
const TONE: Record<string, 'danger' | 'gold' | 'emerald'> = { red: 'danger', yellow: 'gold', green: 'emerald' };
const DOT: Record<string, string> = { red: 'এখনই দেখুন', yellow: 'সময় পেলে দেখুন', green: 'ভালো খবর' };
const DAYS = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'];

function ago(iso: string | null | undefined): string {
  if (!iso) return 'এখনো হয়নি';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'এইমাত্র';
  if (m < 60) return `${bd(m)} মিনিট আগে`;
  const h = Math.round(m / 60);
  if (h < 24) return `${bd(h)} ঘণ্টা আগে`;
  return `${bd(Math.round(h / 24))} দিন আগে`;
}

const WHAT_BN: Record<string, string> = {
  customer_otp: 'ক্রেতার কোড', payment_sms: 'টাকার SMS', payment_sms_retry: 'টাকার SMS (আবার)', kill_switch: 'সুইচ',
};
const RESULT_BN: Record<string, string> = {
  sent: 'গেছে', failed: 'যায়নি', stopped: 'বন্ধ ছিল', running: 'চালু', matched: 'মিলেছে', unmatched: 'মেলেনি',
  duplicate: 'আগেই গেছে', rejected: 'নেয়নি', disabled: 'ওয়েবসাইটে বন্ধ', unauthorized: 'চাবি মেলেনি', queued: 'অপেক্ষায়',
  no_token: 'চাবি নেই', accepted: 'নিয়েছে', ok: 'হয়েছে', not_yet: 'এখনো চালু হয়নি', refused: 'নেয়নি', not_ready: 'WhatsApp প্রস্তুত নয়',
};

/** Which bucket an ABO event belongs to (for the donut): order-type good news, waiting on money/stock, returns/problems. */
function bucket(x: AboEvent): 'good' | 'wait' | 'bad' {
  const k = `${x.kind} ${x.title}`.toLowerCase();
  if (/return|refund|ফেরত|রিফান্ড/.test(k) || x.color === 'red') return 'bad';
  if (x.color === 'green') return 'good';
  return 'wait';
}

export default function AboScreen() {
  const { pal, ctx } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [tab, setTab] = useState<Tab>('orders');
  const ev = useLoad(() => va.aboEvents(), 'abo-events');
  const appr = useLoad(() => va.aboApprovals(), 'abo-approvals');
  // one look at the website when the page opens (no timer — owner rule: never poll ABO)
  const link = useLoad(() => va.aboLink(true), 'abo-link');
  const biz = useLoad(() => va.business(), 'business');
  const cache = useLoad(() => va.aboCache(), 'abo-cache', undefined, { enabled: tab === 'catalog' });
  const [q, setQ] = useState('');
  const [now] = useState(() => Date.now()); // the week the charts show starts when the page opens
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  const cat = useLoad<QuickCatalogItem[]>(() => va.catalogQuick(term, 30), `catalog-quick:${term}`, undefined, { enabled: tab === 'catalog' });
  const [busy, setBusy] = useState(false);
  const [sms, setSms] = useState('');
  const [act, setAct] = useState('');
  const [filter, setFilter] = useState<'all' | 'red' | 'yellow' | 'green'>('all');
  const L = link.data;
  const all = useMemo(() => ev.data?.items ?? [], [ev.data]);
  const items = all.filter((x) => filter === 'all' || x.color === filter);
  const count = (c: string) => all.filter((x) => x.color === c && !x.read).length;

  // Charts: real events per weekday over the last 7 days, and split by outcome.
  const week = useMemo(() => {
    const out = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now - (6 - i) * 86400000);
      return { key: d.toDateString(), lbl: DAYS[d.getDay()]!, val: 0 };
    });
    for (const x of all) {
      if (!x.at) continue;
      const k = new Date(x.at).toDateString();
      const slot = out.find((o) => o.key === k);
      if (slot) slot.val += Math.max(1, x.repeats || 1);
    }
    return out.map((o, i) => ({ lbl: o.lbl, val: o.val, color: i === 6 ? '#34D399' : i % 3 === 2 ? '#38BDF8' : '#10B981' }));
  }, [all, now]);
  const split = useMemo(() => {
    const s = { good: 0, wait: 0, bad: 0 };
    for (const x of all) s[bucket(x)] += 1;
    return s;
  }, [all]);
  const intentCounts = useMemo(() => ABO_14_INTENTS.map((it) => ({
    ...it,
    n: it.keywords.length === 0 ? 0 : all.filter((x) => {
      const t = `${x.title} ${x.body}`.toLowerCase();
      return it.keywords.some((k) => t.includes(k.toLowerCase()));
    }).length,
  })), [all]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      showSnackbar(ok, 'success');
      await Promise.all([link.reload(), ev.reload(), appr.reload()]);
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : 'হলো না — আবার চেষ্টা করুন', errTone(e));
    } finally {
      setBusy(false);
    }
  };
  const decideApproval = async (item: AboApproval, decision: 'approve' | 'reject') => {
    setBusy(true);
    try {
      const res = await va.decideAboApproval(item.id, decision);
      showSnackbar(res.message || (decision === 'approve' ? 'অনুমোদিত হয়েছে' : 'বাতিল করা হয়েছে'), res.ok ? 'success' : 'info');
      await Promise.all([appr.reload(), link.reload()]);
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : 'হলো না — আবার চেষ্টা করুন', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  const b = biz.data;

  return (
    <Page title="ABO ENTERPRISE" hideHeader
      onRefresh={() => { void ev.reload(); void link.reload(); void biz.reload(); }} refreshing={ev.loading && !!ev.data}>
      <GlassCard tone="gold" style={{ gap: 3 }}>
        <View style={s.row}>
          <Text style={[s.unitTitle, { color: ctx.gold.hi }]}>ABO ENTERPRISE</Text>
          <ContextBadge tone="gold" label="ব্যক্তিগত থেকে আলাদা" />
        </View>
        <Text style={[s.body, { color: pal.textSecondary }]}>
          অর্ডার, টাকা যাচাই (ছবি মানেই টাকা পাওয়া নয়), হিসাবের ছবি, ফেরত ও ওয়েবসাইট।
        </Text>
      </GlassCard>

      {/* ডান-বাম স্ক্রল ছাড়াই ৫টি ফিট ট্যাব */}
      <View style={[s.tabsBar, { borderBottomColor: pal.glassBorder }]}>
        {([
          { key: 'orders' as const, label: 'অর্ডার' },
          { key: 'charts' as const, label: 'হিসাব' },
          { key: 'catalog' as const, label: 'পণ্য' },
          { key: 'intents' as const, label: 'গ্রাহক' },
          { key: 'website' as const, label: 'সাইট' },
        ]).map((it) => {
          const active = tab === it.key;
          return (
            <Pressable
              key={it.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setTab(it.key)}
              style={[s.tabItem, active && { borderBottomColor: ctx.gold.hi }]}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[s.tabText, { color: active ? ctx.gold.hi : pal.textSecondary }]}>
                {it.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {tab === 'orders' ? (
        <View style={{ gap: 10 }}>
          <Status loading={ev.loading && !ev.data} error={ev.data ? null : ev.error} onRetry={ev.reload} retryLabel="আবার চেষ্টা করুন" />
          {b?.available ? (
            <View style={s.grid}>
              {[
                { t: 'বাকি অর্ডার', v: b.pending_orders ?? 0, tone: 'gold' as const },
                { t: 'বাকি বুকিং', v: b.pending_bookings ?? 0, tone: 'gold' as const },
                { t: 'নতুন খদ্দের', v: b.new_leads ?? 0, tone: 'emerald' as const },
                { t: 'আবেদন', v: b.new_applications ?? 0, tone: 'ocean' as const },
              ].map((x) => (
                <GlassCard key={x.t} tone={x.tone} onPress={() => router.push('/coex' as never)} style={s.tile}>
                  <Text style={[s.tileVal, { color: pal.textPrimary }]}>{bd(x.v)}</Text>
                  <Text style={[s.tileLbl, { color: pal.textSecondary }]}>{x.t}</Text>
                </GlassCard>
              ))}
            </View>
          ) : null}
          {(appr.data?.items?.length ?? 0) > 0 ? (
            <View style={{ gap: 8 }}>
              <Text style={[s.cardTitle, { color: pal.textPrimary }]}>মালিকের অনুমোদন ও সাপোর্ট কেস ({bd(appr.data?.items?.length ?? 0)})</Text>
              {(appr.data?.items ?? []).slice(0, 8).map((ap) => {
                const pending = ap.state === 'pending_owner_approval';
                const tone = ap.state === 'completed' ? 'emerald' : ap.state === 'failed' || ap.state === 'rejected' ? 'danger' : pending ? 'gold' : 'ocean';
                return (
                  <GlassCard key={ap.id} tone={tone} style={{ gap: 6 }}>
                    <View style={s.row}>
                      <ContextBadge tone={tone} label={`${ap.kind_label} · ${ap.state_label}`} />
                      <Text style={[s.meta, { color: pal.textMuted }]}>{ago(ap.updated_at)}</Text>
                    </View>
                    <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{ap.customer_name}</Text>
                    <Text style={[s.body, { color: pal.textSecondary }]}>{ap.summary}</Text>
                    {ap.abo_text ? <Text style={[s.meta, { color: pal.textMuted }]}>ABO অবস্থা: {ap.abo_text}</Text> : null}
                    {pending ? (
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                        <NocturneButton style={{ flex: 1 }} size="sm" variant="primary" label="✓ অনুমোদন দিন" disabled={busy}
                          onPress={() => void decideApproval(ap, 'approve')} />
                        <NocturneButton style={{ flex: 1 }} size="sm" variant="secondary" label="✕ বাতিল" disabled={busy}
                          onPress={() => void decideApproval(ap, 'reject')} />
                      </View>
                    ) : null}
                  </GlassCard>
                );
              })}
            </View>
          ) : null}
          {/* ডান-বাম স্ক্রল ছাড়াই ৪টি ফিট ফিল্টার */}
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {([
              { key: 'all' as const, label: `সব (${bd(all.length)})` },
              { key: 'red' as const, label: `জরুরি (${bd(count('red'))})` },
              { key: 'yellow' as const, label: `পরে (${bd(count('yellow'))})` },
              { key: 'green' as const, label: `ভালো (${bd(count('green'))})` },
            ]).map((f) => {
              const active = filter === f.key;
              return (
                <Pressable
                  key={f.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setFilter(f.key)}
                  style={({ pressed }) => [
                    s.filterBtn,
                    {
                      borderColor: active ? ctx.emerald.border : pal.glassBorder,
                      backgroundColor: active ? ctx.emerald.base : pal.glass,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} style={[s.filterText, { color: active ? '#FFFFFF' : pal.textSecondary }]}>
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {items.length === 0 ? (
            <GlassCard>
              <Text style={[s.body, { color: pal.textSecondary }]}>এখনো কোনো খবর আসেনি। ওয়েবসাইটে নতুন অর্ডার, বুকিং বা টাকার সমস্যা হলে এখানে দেখাবে।</Text>
            </GlassCard>
          ) : items.map((x) => (
            <GlassCard key={x.id} tone={x.read ? 'default' : TONE[x.color] ?? 'default'} style={{ gap: 4 }}>
              <View style={s.row}>
                <ContextBadge tone={TONE[x.color] ?? 'muted'} label={DOT[x.color] ?? 'খবর'} />
                <Text style={[s.meta, { color: pal.textMuted }]}>{ago(x.at)}{x.repeats > 1 ? ` · ${bd(x.repeats)} বার` : ''}</Text>
              </View>
              <Text style={[s.cardTitle, { color: pal.textPrimary, opacity: x.read ? 0.8 : 1 }]}>{x.title}</Text>
              {x.body ? <Text style={[s.body, { color: pal.textSecondary }]}>{plainBody(x.body)}</Text> : null}
            </GlassCard>
          ))}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {all.some((x) => !x.read) ? (
              <NocturneButton style={{ flex: 1 }} size="sm" variant="secondary" label="✓ সব দেখা হয়েছে" disabled={busy}
                onPress={() => void run(() => va.aboEventsRead(), 'সব খবর দেখা হয়েছে')} />
            ) : null}
            <NocturneButton style={{ flex: 1 }} size="sm" variant="gold" icon="store" label="দোকান ও পেমেন্ট" onPress={() => router.push('/coex' as never)} />
          </View>
        </View>
      ) : null}

      {tab === 'charts' ? (
        <View style={{ gap: 10 }}>
          <GlassCard style={{ gap: 8 }}>
            <Text style={[s.cardTitle, { color: pal.textPrimary }]}>সাপ্তাহিক ABO ইনকোয়ারি ও অর্ডার (বার চার্ট)</Text>
            <SvgBarChart items={week} />
          </GlassCard>
          <GlassCard style={{ gap: 8 }}>
            <Text style={[s.cardTitle, { color: pal.textPrimary }]}>অর্ডার স্ট্যাটাস বিভাজন (সার্কেল চার্ট)</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <SvgMultiDonut
                segments={all.length ? [
                  { val: split.good, color: '#10B981' },
                  { val: split.wait, color: '#F59E0B' },
                  { val: split.bad, color: '#F87171' },
                ] : [{ val: 1, color: 'rgba(148,163,184,0.3)' }]}
                centerTop={bd(all.length)}
                centerSub="খবর"
              />
              <View style={{ flex: 1, gap: 6 }}>
                {[
                  { c: ctx.emerald.base, l: 'অর্ডার / বুকিং (ভালো খবর)', v: split.good },
                  { c: ctx.gold.base, l: 'টাকা / স্টক অপেক্ষায়', v: split.wait },
                  { c: ctx.danger.base, l: 'সমস্যা / Return', v: split.bad },
                ].map((r) => (
                  <View key={r.l} style={s.row}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                      <View style={[s.dot, { backgroundColor: r.c }]} />
                      <Text numberOfLines={2} style={[s.legend, { color: pal.textSecondary }]}>{r.l}</Text>
                    </View>
                    <Text style={[s.legendVal, { color: pal.textPrimary }]}>{bd(r.v)}টি</Text>
                  </View>
                ))}
              </View>
            </View>
          </GlassCard>
        </View>
      ) : null}

      {tab === 'catalog' ? (
        <View style={{ gap: 10 }}>
          {cache.data ? (
            <GlassCard tone={cache.data.is_stale || cache.data.last_error ? 'gold' : 'emerald'} style={{ gap: 3 }}>
              <Text style={[s.cardTitle, { color: pal.textPrimary }]}>
                পণ্য {bd(cache.data.counts.products ?? 0)} · সার্ভিস {bd(cache.data.counts.services ?? 0)} · কম্বো {bd(cache.data.counts.combos ?? 0)}
              </Text>
              <Text style={[s.meta, { color: pal.textSecondary }]}>
                ওয়েবসাইট থেকে শেষ মিলানো: {ago(cache.data.synced_at)}{cache.data.is_stale ? ' — পুরোনো হয়ে গেছে' : ''}
              </Text>
              {cache.data.last_error ? <Text style={[s.meta, { color: ctx.danger.hi }]}>⚠ {cache.data.last_error}</Text> : null}
            </GlassCard>
          ) : null}
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="পণ্য বা সার্ভিসের নাম খুঁজুন…"
            placeholderTextColor={pal.textMuted}
            style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]}
          />
          <Status loading={cat.loading && !cat.data} error={cat.data ? null : cat.error} onRetry={cat.reload} retryLabel="আবার চেষ্টা করুন"
            empty={!cat.loading && !cat.error && (cat.data?.length ?? 0) === 0} emptyTitle="কিছু পাওয়া যায়নি" />
          {(cat.data ?? []).map((p, i) => (
            <GlassCard key={`${p.name}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{p.name}</Text>
                <Text style={[s.meta, { color: pal.textSecondary }]}>
                  {p.kind === 'service' ? 'সার্ভিস' : p.kind === 'combo' ? 'কম্বো' : 'পণ্য'} · {p.price ? `৳${bd(p.price)}` : 'কোটেশন/ডেমো'}
                </Text>
              </View>
              {p.in_stock === undefined ? null : <ContextBadge tone={p.in_stock ? 'emerald' : 'danger'} label={p.in_stock ? 'স্টকে আছে' : 'স্টক নেই'} />}
            </GlassCard>
          ))}
        </View>
      ) : null}

      {tab === 'intents' ? (
        <View style={{ gap: 8 }}>
          <Text style={[s.meta, { color: pal.textMuted }]}>সংখ্যা = সাম্প্রতিক ABO খবরে কতবার এই বিষয় এসেছে (আসল খবর থেকে গোনা)।</Text>
          <View style={s.grid}>
            {intentCounts.map((it) => (
              <GlassCard key={it.id} style={s.tile}>
                <Text numberOfLines={2} style={[s.tileLbl, { color: pal.textPrimary }]}>{it.bn}</Text>
                <Text style={[s.tileVal, { color: ctx.gold.hi }]}>{bd(it.n)}</Text>
              </GlassCard>
            ))}
          </View>
        </View>
      ) : null}

      {tab === 'website' ? (
        <View style={{ gap: 10 }}>
          <GlassCard tone="emerald" style={{ gap: 3 }}>
            <Text style={[s.cardTitle, { color: pal.textPrimary }]}>ABO ওয়েবসাইট পেজ ও ফিচার গাইড</Text>
            <Text style={[s.body, { color: pal.textSecondary }]}>গ্রাহক প্রশ্ন করলে AI নিচের যাচাইকৃত পেজ ও ব্যবহারপদ্ধতি ব্যাখ্যা করবে; ওয়েবসাইটে তথ্য না থাকলে বানিয়ে বলবে না।</Text>
          </GlassCard>
          {[
            ['হোম ও ক্যাটালগ পেজ', 'পণ্য খোঁজা, প্রকৃত দাম ও স্টক যাচাইয়ের ধাপ।'],
            ['ডিজিটাল সার্ভিস ও আবেদন', 'NID, পাসপোর্ট, প্রিন্টিং ও অনলাইন সার্ভিসের সাধারণ চেকলিস্ট।'],
            ['সফটওয়্যার ও POS/ERP ডেমো', 'ডেমো অনুরোধ ও বুকিং প্রক্রিয়া (Demo ফিচারকে Live বলবে না)।'],
            ['অর্ডার, পেমেন্ট ও সাপোর্ট নীতি', 'প্রকৃত ঠিকানা, কার্যসময় ও Return/Refund নীতিমালা যাচাই।'],
          ].map(([t, d]) => (
            <GlassCard key={t} style={{ gap: 2 }}>
              <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{t}</Text>
              <Text style={[s.body, { color: pal.textSecondary }]}>{d}</Text>
            </GlassCard>
          ))}

          <GlassCard style={{ gap: 5 }}>
            <Text style={[s.cardTitle, { color: pal.textPrimary }]}>সংযোগের অবস্থা</Text>
            {L ? (
              <>
                <Text style={[s.body, { color: pal.textPrimary }]}>ওয়েবসাইট: {L.reachable === null ? 'দেখা হয়নি' : L.reachable ? '✅ পাওয়া যাচ্ছে' : '⚠️ এখন পাওয়া যাচ্ছে না'}</Text>
                <Text style={[s.body, { color: pal.textSecondary }]}>শেষ খবর এসেছে: {ago(L.last_event_at)}</Text>
                <Text style={[s.body, { color: pal.textSecondary }]}>শেষ টাকার SMS পাঠানো: {ago(L.last_sms_at)}{L.last_sms_text ? ` — ${L.last_sms_text}` : ''}</Text>
                {L.waiting_sms > 0 ? <Text style={[s.body, { color: ctx.gold.hi }]}>অপেক্ষায় থাকা SMS: {bd(L.waiting_sms)}টি — নিজে আবার চেষ্টা হবে</Text> : null}
                <Text style={[s.body, { color: pal.textSecondary }]}>শেষ ক্রেতার কোড: {ago(L.last_otp_at)}{L.last_otp_at ? (L.last_otp_ok ? ' — গেছে' : ' — যায়নি') : ''}</Text>
                {L.last_action_at ? <Text style={[s.body, { color: pal.textSecondary }]}>শেষ নির্দেশ: {ago(L.last_action_at)} — {L.last_action_text}</Text> : null}
              </>
            ) : <Status loading={link.loading} error={link.error} onRetry={link.reload} retryLabel="আবার চেষ্টা করুন" />}
          </GlassCard>

          <GlassCard tone={L?.stopped ? 'danger' : 'emerald'} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={[s.cardTitle, { color: pal.textPrimary }]}>দোকানের অটোমেশন: {L?.stopped ? 'এখন বন্ধ' : 'চালু'}</Text>
              <Text style={[s.meta, { color: pal.textSecondary }]}>বন্ধ করলে ক্রেতার কোড, টাকার SMS আর ওয়েবসাইটে নির্দেশ — সব থেমে যাবে। খবর আসা চলবে।</Text>
            </View>
            <NocturneSwitch value={!L?.stopped} disabled={busy || !L} accessibilityLabel="দোকানের অটোমেশন"
              onChange={(on) => void run(() => va.aboStop(!on), on ? 'দোকানের অটোমেশন চালু হয়েছে' : 'দোকানের অটোমেশন বন্ধ হয়েছে')} />
          </GlassCard>

          <GlassCard style={{ gap: 7 }}>
            <Text style={[s.cardTitle, { color: pal.textPrimary }]}>গোপন চাবি</Text>
            <Text style={[s.meta, { color: pal.textSecondary }]}>ওয়েবসাইটের ভেতর থেকে চাবি কপি করে এখানে বসান। একবার বসালে আর দেখানো হবে না — শুধু “বসানো আছে” লেখা থাকবে।</Text>
            <Text style={[s.body, { color: pal.textPrimary }]}>টাকার SMS-এর চাবি: {L?.keys.sms ? '✅ বসানো আছে' : 'বসানো হয়নি'}</Text>
            <TextInput value={sms} onChangeText={setSms} secureTextEntry placeholder="টাকার SMS-এর নতুন চাবি" placeholderTextColor={pal.textMuted}
              style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]} />
            <Text style={[s.body, { color: pal.textPrimary }]}>ওয়েবসাইটে নির্দেশের চাবি: {L?.keys.actions ? '✅ বসানো আছে' : 'বসানো হয়নি'}</Text>
            <TextInput value={act} onChangeText={setAct} secureTextEntry placeholder="নির্দেশের নতুন চাবি" placeholderTextColor={pal.textMuted}
              style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]} />
            <NocturneButton size="sm" variant="gold" label="চাবি রাখুন" disabled={busy || (!sms.trim() && !act.trim())}
              onPress={() => void run(async () => {
                await va.aboKeys({ ...(sms.trim() ? { sms_token: sms.trim() } : {}), ...(act.trim() ? { actions_token: act.trim() } : {}) });
                setSms(''); setAct('');
              }, 'চাবি রাখা হয়েছে')} />
          </GlassCard>

          {L?.audit?.length ? (
            <GlassCard style={{ gap: 4 }}>
              <Text style={[s.cardTitle, { color: pal.textPrimary }]}>কী কী হয়েছে (শেষ ৩০টি)</Text>
              {L.audit.map((a, i) => (
                <Text key={`${a.at}-${i}`} style={[s.meta, { color: pal.textSecondary }]}>
                  {ago(a.at)} · {WHAT_BN[a.what] ?? (a.what.startsWith('action:') ? 'ওয়েবসাইটে নির্দেশ' : 'কাজ')} · {RESULT_BN[a.result] ?? a.result}
                </Text>
              ))}
            </GlassCard>
          ) : null}
        </View>
      ) : null}
      <HelperLinks group="shop" here="/shop" />
    </Page>
  );
}

// The website sends 'field_name: value' lines: show them in plain words, and skip empty ones.
const FIELD: Record<string, string> = {
  booking_number: 'বুকিং নম্বর', order_number: 'অর্ডার নম্বর', advance_amount: 'অগ্রিম', notify_phone: 'খবর যাবে এই নম্বরে',
  amount: 'টাকা', total: 'মোট', phone: 'ফোন', name: 'নাম', product: 'পণ্য', quantity: 'পরিমাণ', status: 'অবস্থা',
  address: 'ঠিকানা', payment_method: 'টাকা দেওয়ার উপায়', transaction_id: 'লেনদেন নম্বর', note: 'নোট', email: 'ই-মেইল',
};
function plainBody(body: string): string {
  return body.split('\n').map((line) => {
    const m = /^([a-z][a-z0-9_]*):\s*(.*)$/.exec(line.trim());
    if (!m) return line.replace(/(\d)\.0\b/g, '$1');
    const v = (m[2] ?? '').trim();
    if (!v || v === 'None' || v === 'null') return null;
    return `${FIELD[m[1] ?? ''] ?? (m[1] ?? '').replace(/_/g, ' ')}: ${v.replace(/(\d)\.0\b/g, '$1')}`;
  }).filter((l): l is string => l !== null).join('\n');
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  unitTitle: { fontSize: 15, lineHeight: 21, fontFamily: fonts.displayBold, flexShrink: 1 },
  cardTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold },
  body: { fontSize: 12, lineHeight: 18, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.semibold },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexBasis: '47%', flexGrow: 1, padding: 10, gap: 2 },
  tileVal: { fontSize: 19, lineHeight: 24, fontFamily: fonts.bold },
  tileLbl: { fontSize: 11.8, lineHeight: 16, fontFamily: fonts.bold },
  dot: { width: 8, height: 8, borderRadius: 4 },
  legend: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium, flexShrink: 1 },
  legendVal: { fontSize: 11.8, fontFamily: fonts.bold },
  input: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, fontSize: 13, fontFamily: fonts.medium },
  tabsBar: { flexDirection: 'row', borderBottomWidth: 1, marginBottom: 4 },
  tabItem: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabText: { fontSize: 12.5, lineHeight: 17, fontFamily: fonts.bold },
  filterBtn: { flex: 1, minHeight: 36, borderRadius: 11, borderWidth: 1, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  filterText: { fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold },
});
