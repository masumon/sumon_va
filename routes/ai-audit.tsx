/**
 * SUMONIX AI — ব্রেইন (1:1 with renderBrain() in docs/new impliment/sumonix-ai-app-final.html).
 * Three tabs:
 *  - Coexistence Matrix: what WhatsApp Business (Coexistence) can and cannot do — the verified matrix of
 *    the plan §7 (no made-up "Supported"); the HTML's "no direct Meta API" line is replaced by the true one.
 *  - Fallback Chain: the REAL order — your AI connections from the AI hub (first healthy one is active),
 *    then the phone's own model, rules, and the waiting list + Telegram. "Failover টেস্ট" re-checks every
 *    connection for real (aiTestAll), it does not fake a switch.
 *  - Memory & Audit: what you told the assistant to remember (owner memory) + the full old audit page
 *    (decision counts, AI-use log with masking, 7/30 days). Nothing from the old page was dropped.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import {
  ContextBadge, GlassCard, NocturneButton, NocturneTabs, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import type { NocturneContext } from '../src/theme/nocturne';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { va, errTone, type OwnerMemoryKind } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { auditRowBn, summarizeAudit } from '../src/va/aiAudit';

type Tab = 'coexistence' | 'fallback' | 'memory';
type Cap = 'ok' | 'part' | 'no' | 'unk';
const CAP_META: Record<Cap, { bn: string; en: string; tone: NocturneContext | 'muted' }> = {
  ok: { bn: 'চলে', en: 'Supported', tone: 'emerald' },
  part: { bn: 'আংশিক', en: 'Partially Supported', tone: 'gold' },
  no: { bn: 'চলে না', en: 'Unsupported', tone: 'danger' },
  unk: { bn: 'যাচাই বাকি', en: 'Not Verified', tone: 'muted' },
};
/** Plan §7 — checked against Meta's documents and our code; rows marked "যাচাই বাকি" still need a live test. */
const CAPS: [string, Cap, string][] = [
  ['১:১ লেখা আসা ও পাঠানো', 'ok', 'আপনার অ্যাপ থেকে পাঠানো বার্তাও দেখা যায়; পৌঁছানো/পড়া চিহ্ন আসে।'],
  ['পুরোনো কথার ইতিহাস', 'part', 'যুক্ত করার সময় একবার, প্রায় ১৮০ দিনের; ছবি-ফাইল শুধু নাম আকারে।'],
  ['ছবি, অডিও, নথি নামানো', 'part', 'মিডিয়া ৭ দিন পর্যন্ত নামানো যায়; লিংক ~৫ মিনিট চালু থাকে।'],
  ['রিঅ্যাকশন পাঠানো', 'ok', 'সহকারী বার্তায় রিঅ্যাকশন দিতে পারে।'],
  ['রিঅ্যাকশন/স্টিকার/লোকেশন/কন্টাক্ট/ভিডিও আসা', 'unk', 'লাইভে পরীক্ষা করে দেখা বাকি।'],
  ['ভয়েস নোট বোঝা', 'part', 'সিলেটিতে কতটা ঠিক বোঝে তা এখনো মাপা হয়নি।'],
  ['ভয়েস/ভিডিও কল', 'no', 'কল ধরা যায় না — ফোন থেকে শুধু মিসড কলের খবর আসে।'],
  ['গ্রুপ, ব্রডকাস্ট, স্ট্যাটাস, লেবেল, একবার-দেখা', 'no', 'এই সংযোগে এগুলো নেই।'],
  ['২৪ ঘণ্টা পেরোলে নিজে থেকে উত্তর', 'no', 'তখন ফোন থেকে পাঠানো হয় (আপনার অনুমতিতে)।'],
  ['গতি', 'ok', 'একই মানুষকে ৬ সেকেন্ডে ১টি বার্তা।'],
  ['অনেক দিন না খুললে সংযোগ কাটা', 'part', 'ফোনে WhatsApp Business মাঝে মাঝে খুলে রাখুন (প্রায় ১৪ দিন)।'],
  ['অ্যাপের নিজের Away/Greeting বনাম সহকারী', 'unk', 'দুইবার উত্তর যায় কি না লাইভে দেখা বাকি।'],
];
const KIND_BN: Record<OwnerMemoryKind, string> = { decision: 'সিদ্ধান্ত', preference: 'পছন্দ', prohibition: 'নিষেধ', fact: 'তথ্য' };

export default function BrainScreen() {
  const { bn } = useNocturnePalette();
  const [tab, setTab] = useState<Tab>('coexistence');
  return (
    <Page title={bn ? 'সহকারী কী কী পারে' : 'What it can do'} subtitle={bn ? 'সংযোগ, বিকল্প বুদ্ধি, স্মৃতি ও হিসাব' : 'Connection, backup brain, memory & history'} back={bn ? 'হোম' : 'Home'}>
      <NocturneTabs<Tab>
        items={[{ key: 'coexistence', label: bn ? 'কী কী পারে' : 'What it can do' }, { key: 'fallback', label: bn ? 'বিকল্প বুদ্ধি' : 'Backup brain' }, { key: 'memory', label: bn ? 'স্মৃতি ও হিসাব' : 'Memory & history' }]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'coexistence' ? <Matrix /> : tab === 'fallback' ? <Fallback /> : <MemoryAudit />}
    </Page>
  );
}

function Matrix() {
  const { bn, pal, ctx } = useNocturnePalette();
  return (
    <View style={{ gap: 8 }}>
      <GlassCard tone="emerald">
        <Text style={[s.cardTitle, { color: ctx.emerald.hi }]}>{bn ? 'WhatsApp Business-এ কী হয়, কী হয় না' : 'What works on WhatsApp Business'}</Text>
        <Text style={[s.body, { color: pal.textSecondary, marginTop: 4 }]}>
          {bn ? 'সহকারী শুধু সেটুকুই করে যা পরীক্ষা করে প্রমাণিত; যা হয় না, তা কখনো হয়েছে বলে দেখায় না।' : 'The assistant does only what this list proves; what is unsupported is never shown as done.'}
        </Text>
      </GlassCard>
      {CAPS.map(([cap, st, note]) => (
        <GlassCard key={cap} style={{ paddingVertical: 10 }}>
          <View style={s.row}>
            <Text style={[s.item, { color: pal.textPrimary }]}>{cap}</Text>
            <ContextBadge tone={CAP_META[st].tone} label={bn ? CAP_META[st].bn : CAP_META[st].en} />
          </View>
          <Text style={[s.meta, { color: pal.textMuted, marginTop: 3 }]}>{note}</Text>
        </GlassCard>
      ))}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <NocturneButton variant="secondary" size="sm" icon="shield" label={bn ? 'সহকারীর স্বাস্থ্য' : 'Health'} onPress={() => router.push('/health' as never)} style={{ flexGrow: 1 }} />
        <NocturneButton variant="secondary" size="sm" icon="list" label={bn ? 'নিয়ম' : 'Rules'} onPress={() => router.push('/rules' as never)} style={{ flexGrow: 1 }} />
        <NocturneButton variant="secondary" size="sm" icon="cpu" label={bn ? 'মূল পরিকল্পনা' : 'Master plan'} onPress={() => router.push('/master-plan' as never)} style={{ flexGrow: 1 }} />
      </View>
    </View>
  );
}

function Fallback() {
  const { bn, pal } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const hub = useLoad(() => va.aiHub(), 'ai-hub', 60000);
  const [busy, setBusy] = useState(false);
  const conns = (hub.data?.connections ?? []).filter((c) => c.enabled);
  const firstOk = conns.findIndex((c) => c.status === 'ok' || c.status === 'new');
  type Stage = { name: string; state: 'active' | 'down' | 'standby'; note: string };
  const stages: Stage[] = [
    ...conns.map((c, i): Stage => ({
      name: c.label || c.provider,
      state: i === firstOk ? 'active' : (c.status === 'bad' || c.status === 'error' || c.status === 'limit') ? 'down' : 'standby',
      note: c.status === 'limit' ? (bn ? 'আজকের সীমা শেষ — বিশ্রামে' : 'Daily limit — resting') : c.status === 'bad' || c.status === 'error' ? (bn ? 'কাজ করছে না' : 'Not working') : (bn ? `আজ ${num(c.used_today, true)} বার` : `${c.used_today} today`),
    })),
    { name: bn ? 'ফোনের নিজের মডেল (ইন্টারনেট ছাড়া)' : 'Phone’s own model (offline)', state: firstOk < 0 ? 'active' : 'standby', note: bn ? 'ছোট কাজ: বাছাই, সারাংশ' : 'Small jobs: sort, summarise' },
    { name: bn ? 'নিয়ম অনুযায়ী উত্তর' : 'Rules engine', state: 'standby', note: bn ? 'সবসময় চালু, বুদ্ধি ছাড়াই' : 'Always on, no AI needed' },
    { name: bn ? 'অপেক্ষার তালিকা + Telegram-এ আপনাকে জানানো' : 'Waiting list + Telegram alert', state: 'standby', note: bn ? 'কিছুই না চললে কিছু হারায় না' : 'Nothing is lost if all fail' },
  ];
  const badge = (st: Stage['state']) => st === 'active'
    ? <ContextBadge tone="emerald" label={bn ? 'চালু' : 'Active'} />
    : st === 'down' ? <ContextBadge tone="danger" label={bn ? 'সরে গেছে' : 'Failed Over'} /> : <ContextBadge tone="muted" label={bn ? 'প্রস্তুত' : 'Standby'} />;

  return (
    <View style={{ gap: 8 }}>
      <GlassCard tone="gold">
        <View style={[s.row, { marginBottom: 6 }]}>
          <Text style={[s.cardTitle, { color: pal.textPrimary, flex: 1 }]}>{bn ? 'অনলাইন বুদ্ধি → ফোনের বুদ্ধি → নিয়ম' : 'Online → Phone → Rules'}</Text>
          <NocturneButton variant="gold" size="sm" disabled={busy} label={busy ? (bn ? 'দেখছি…' : 'Checking…') : (bn ? 'Failover টেস্ট' : 'Failover test')}
            onPress={() => {
              setBusy(true);
              void va.aiTestAll().then(async () => { await hub.reload(); showSnackbar(bn ? 'সব সংযোগ আবার পরীক্ষা হয়েছে' : 'All links re-checked', 'success'); })
                .catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e))).finally(() => setBusy(false));
            }} />
        </View>
        <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'এক বুদ্ধি থেকে আরেকটায় গেলেও কথার খেই আর বাকি কাজ হারায় না।' : 'Switching provider keeps the context, message ID and pending tasks intact.'}</Text>
      </GlassCard>
      <Status loading={hub.loading && !hub.data} error={hub.data ? null : hub.error} onRetry={hub.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {stages.map((st, i) => (
        <GlassCard key={`${st.name}-${i}`} tone={st.state === 'active' ? 'emerald' : 'default'} style={{ paddingVertical: 11 }}>
          <View style={s.row}>
            <Text style={[s.item, { color: pal.textPrimary }]}>{bn ? num(i + 1, true) : i + 1}. {st.name}</Text>
            {badge(st.state)}
          </View>
          <Text style={[s.meta, { color: pal.textMuted, marginTop: 2 }]}>{st.note}</Text>
        </GlassCard>
      ))}
      <NocturneButton variant="secondary" size="sm" icon="cpu" label={bn ? 'বুদ্ধির চাবি সাজান' : 'Manage AI keys'} onPress={() => router.push('/ai' as never)} />
    </View>
  );
}

function MemoryAudit() {
  const { bn, pal, ctx } = useNocturnePalette();
  const [days, setDays] = useState(7);
  const mem = useLoad(() => va.ownerMemory(), 'owner-memory', 120000);
  const audit = useLoad(() => va.aiAudit(days), `ai-audit-${days}`, 60000);
  const sent = useLoad(() => va.sentAudit(days), `sent-audit-summary-${days}`, 60000);
  const d = audit.data;
  const items = d?.items ?? [];
  const sum = d ? summarizeAudit(items) : null;
  // 404 = the server endpoint is not there yet (errors.ts Bangla text) — said honestly.
  const missing = !!audit.error?.includes('জিনিসটা আর নেই');
  const sentItems = sent.data?.items ?? [];
  const draftCount = sentItems.filter((x) => x.status === 'draft').length;
  const failedCount = sentItems.filter((x) => x.status === 'failed').length;
  const entries = (mem.data?.entries ?? []).filter((e) => !e.superseded_by);

  const stat = (val: number, label: string, color: string, go?: () => void) => (
    <Pressable accessibilityRole="button" disabled={!go} onPress={go} style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}>
      <Text style={[s.statVal, { color }]}>{bn ? num(val, true) : val}</Text>
      <Text style={[s.meta, { color: pal.textMuted }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 10 }}>
      <GlassCard style={{ gap: 7 }}>
        <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? 'যাচাইকৃত Memory (Source & Confidence)' : 'Verified Memory (Source & Confidence)'}</Text>
        <Status loading={mem.loading && !mem.data} error={mem.data ? null : mem.error} onRetry={mem.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
        {mem.data && entries.length === 0 ? <Text style={[s.body, { color: pal.textMuted }]}>{bn ? 'এখনো কিছু মনে রাখতে বলা হয়নি।' : 'Nothing to remember yet.'}</Text> : null}
        {entries.slice(0, 8).map((m) => (
          <GlassCard key={m.id} style={{ padding: 9, margin: 0 }}>
            <Text style={[s.item, { color: pal.textPrimary }]}>{m.text}</Text>
            <Text style={[s.tiny, { color: ctx.emerald.hi, marginTop: 3 }]}>
              {(m.kinds ?? [m.kind]).map((k) => KIND_BN[k] ?? k).join(', ')} • {bn ? 'আপনার দেওয়া' : 'From you'} • {m.pinned ? (bn ? 'স্থায়ী' : 'Pinned') : (bn ? 'নিশ্চিত' : 'Confirmed')}
            </Text>
          </GlassCard>
        ))}
        <NocturneButton variant="secondary" size="sm" label={bn ? 'সব মেমোরি দেখুন ও বদলান' : 'See & edit all memory'} onPress={() => router.push('/memory' as never)} />
      </GlassCard>

      <GlassCard style={{ gap: 8 }}>
        <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? `গত ${num(days, true)} দিনের সিদ্ধান্তের হিসাব` : `Decisions in last ${days} days`}</Text>
        {sent.data ? (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {stat(sent.data.total ?? 0, bn ? 'মোট সিদ্ধান্ত' : 'Total decisions', pal.textPrimary, () => router.push('/sent-audit' as never))}
            {stat(draftCount, bn ? 'খসড়া বানিয়েছে' : 'Drafts made', ctx.ocean.hi, () => router.push({ pathname: '/inbox', params: { view: 'drafts' } } as never))}
            {stat(failedCount, bn ? 'পাঠানো যায়নি' : 'Failed', failedCount > 0 ? ctx.danger.hi : ctx.emerald.hi, () => router.push({ pathname: '/inbox', params: { view: 'failed' } } as never))}
          </View>
        ) : <Status loading={sent.loading} error={sent.error} onRetry={sent.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />}
      </GlassCard>

      <GlassCard style={{ gap: 8 }}>
        <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? 'কোন কাজ কখন হলো' : 'What was done, when'}</Text>
        <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'বাইরের বুদ্ধির কাছে কী গেছে — শুধু হিসাব; আপনার আসল লেখা এখানে কখনো আসে না।' : 'What went to outside AI — counts only, never your words.'}</Text>
        <Status loading={audit.loading && !d} error={d ? null : (missing ? null : audit.error)} onRetry={audit.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
        {missing ? <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'এই হিসাবের খাতা এখনো তৈরি হয়নি — তৈরি হলে এখানে দেখা যাবে।' : 'This record is not built yet.'}</Text> : null}
        {d && sum ? (
          <>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              {stat(sum.total, bn ? 'মোট বাইরে গেছে' : 'Total sent to AI', pal.textPrimary)}
              {stat(sum.masked + sum.localOnly, bn ? 'লুকানো / ফোনেই ছিল' : 'Masked / on-phone', ctx.emerald.hi)}
              {stat(sum.unmasked, bn ? 'সরাসরি পাঠানো' : 'Sent directly', sum.unmasked > 0 ? ctx.gold.hi : pal.textPrimary)}
            </View>
            {sum.byProvider.map((p) => (
              <Pressable key={p.provider} accessibilityRole="button" onPress={() => router.push('/ai' as never)} style={[s.auditRow, { backgroundColor: 'rgba(148,163,184,0.08)' }]}>
                <Text style={[s.item, { color: pal.textPrimary }]}>{p.provider}</Text>
                <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? `${num(p.count, true)} বার · ${num(p.chars, true)} অক্ষর` : `${p.count} times · ${p.chars} chars`}</Text>
              </Pressable>
            ))}
            {items.length === 0 ? <Text style={[s.body, { color: pal.textMuted }]}>{bn ? 'এই সময়ে বাইরের বুদ্ধির কাছে কিছু যায়নি।' : 'Nothing went to AI in this period.'}</Text> : null}
            {items.slice(0, 20).map((e, i) => (
              <View key={`${e.at}-${i}`} style={[s.auditRow, { backgroundColor: 'rgba(148,163,184,0.08)', flexDirection: 'column', alignItems: 'stretch' }]}>
                <View style={s.row}>
                  <ContextBadge tone="emerald" label={bn ? 'সম্পন্ন' : 'Completed'} />
                  <Text style={[s.tiny, { color: pal.textMuted }]}>{formatBangladeshDateTime(e.at, bn ? 'bn' : 'en')}</Text>
                </View>
                <Text style={[s.body, { color: pal.textPrimary, marginTop: 2 }]}>{auditRowBn(e)}</Text>
              </View>
            ))}
          </>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[7, 30].map((n) => (
            <NocturneButton key={n} size="sm" variant={days === n ? 'primary' : 'secondary'} label={bn ? `গত ${num(n, true)} দিন` : `Last ${n} days`} onPress={() => setDays(n)} style={{ flex: 1 }} />
          ))}
        </View>
      </GlassCard>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold },
  item: { flex: 1, fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold },
  body: { fontSize: 11.8, lineHeight: 17, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.medium },
  tiny: { fontSize: 10.5, lineHeight: 15, fontFamily: fonts.semibold },
  statVal: { fontSize: 20, lineHeight: 26, fontFamily: fonts.bold },
  auditRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 11 },
});
