/**
 * SUMONIX AI — ৫০০ পরিস্থিতি ও যাচাই (1:1 with renderTests() in docs/new impliment/sumonix-ai-app-final.html).
 *  - "৫০০ Scenario (৫০ গ্রুপ)": search the 50 groups; a group opens a sheet with its 10 turns. "Test" runs
 *    the REAL brain on that turn (POST /admin/wa/simulate) and shows what it would do — nothing is sent.
 *  - "Acceptance QA (n/24)": the 24-point checklist with a ring; ticks are kept on the phone.
 *  - "নিজে লিখে পরীক্ষা": the old free-text simulator, unchanged in what it does.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import {
  ContextBadge, GlassCard, NocturneButton, NocturneSheet, NocturneSwitch, NocturneTabs, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import { NocturneIcon } from '../src/ui/nocturne/NocturneIcons';
import { SvgCircleRing } from '../src/ui/nocturne/NocturneCharts';
import { ACCEPTANCE_ITEMS, SCENARIO_GROUPS, TURN_TEMPLATES, type ScenarioGroup } from '../src/theme/nocturne';
import { va, errTone } from '../src/va/api';
import { Page } from '../src/va/Page';
import { PRIORITY } from '../src/va/labels';
import { num } from '../src/va/bd';

type Result = Awaited<ReturnType<typeof va.simulate>>;
type Tab = 'scenarios' | 'accept' | 'free';
const ACC_KEY = 'sumonixAcceptance24';

/** The real brain's answer, shown the same way everywhere on this page. */
function ResultCard({ r }: { r: Result }) {
  const { bn, pal } = useNocturnePalette();
  const pr = PRIORITY[r.priority] ?? PRIORITY[5]!;
  const prTone = r.priority <= 2 ? 'danger' : r.priority === 3 ? 'gold' : 'muted';
  return (
    <GlassCard tone={r.notify ? 'danger' : 'emerald'} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <ContextBadge tone={prTone} label={`P${r.priority} • ${bn ? pr.bn : pr.en}`} />
        <ContextBadge tone={r.action === 'send' ? 'emerald' : r.action === 'draft' ? 'ocean' : 'muted'}
          label={r.action === 'send' ? (bn ? 'নিজে পাঠাত' : 'Would send') : r.action === 'draft' ? (bn ? 'খসড়া করত' : 'Would draft') : (bn ? 'কিছু বলত না' : 'Would stay silent')} />
        {r.notify ? <ContextBadge tone="danger" label={bn ? 'আপনাকে জানাত' : 'Would alert you'} /> : null}
        {r.ai_used ? <ContextBadge tone="gold" label="AI" /> : null}
      </View>
      <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? `জরুরির মাত্রা: ${pr.explainBn}` : `Urgency: ${pr.explainEn}`}</Text>
      {r.reply ? <Text style={[s.reply, { color: pal.textPrimary }]}>{r.reply}</Text> : <Text style={[s.body, { color: pal.textMuted }]}>{bn ? 'কোনো উত্তর লিখত না।' : 'It would write no reply.'}</Text>}
      {r.summary ? <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'সারাংশ: ' : 'Summary: '}{r.summary}</Text> : null}
      {r.note ? <Text style={[s.meta, { color: pal.textMuted }]}>{r.note}</Text> : null}
    </GlassCard>
  );
}

export default function SimulateScreen() {
  const { bn } = useNocturnePalette();
  const db = useSQLiteContext();
  const [tab, setTab] = useState<Tab>('scenarios');
  const [acc, setAcc] = useState<boolean[]>(() => ACCEPTANCE_ITEMS.map(() => false));

  useEffect(() => {
    void db.getFirstAsync<{ value: string }>('SELECT value FROM app_preferences WHERE key = ?', ACC_KEY)
      .then((row) => { if (row?.value) { const v = JSON.parse(row.value) as boolean[]; if (Array.isArray(v)) setAcc(ACCEPTANCE_ITEMS.map((_, i) => !!v[i])); } })
      .catch(() => undefined);
  }, [db]);
  const toggleAcc = (i: number) => {
    const next = acc.map((v, j) => (j === i ? !v : v));
    setAcc(next);
    void db.runAsync('INSERT INTO app_preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ACC_KEY, JSON.stringify(next)).catch(() => undefined);
  };
  const doneAcc = acc.filter(Boolean).length;

  return (
    <Page title={bn ? '৫০০ পরিস্থিতি পরীক্ষা' : '500 scenario tests'} subtitle={bn ? 'সহকারী কী করত — কারো কাছে কিছু যায় না' : 'What the assistant would do — nothing is sent'} back={bn ? 'হোম' : 'Home'}>
      <NocturneTabs<Tab>
        items={[
          { key: 'scenarios', label: bn ? '৫০০ পরীক্ষা (৫০ ভাগ)' : '500 tests (50 groups)' },
          { key: 'accept', label: `${bn ? 'চূড়ান্ত তালিকা' : 'Final checklist'} (${bn ? num(doneAcc, true) : doneAcc}/${bn ? '২৪' : 24})` },
          { key: 'free', label: bn ? 'নিজে লিখে' : 'Write own' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'scenarios' ? <Scenarios /> : tab === 'accept' ? <Acceptance acc={acc} done={doneAcc} onToggle={toggleAcc} /> : <FreeTest />}
    </Page>
  );
}

function Scenarios() {
  const { bn, pal, ctx } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<ScenarioGroup | null>(null);
  const [runIdx, setRunIdx] = useState<number | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const query = q.trim().toLowerCase();
  const filtered = SCENARIO_GROUPS.filter((g) => !query || g.t.toLowerCase().includes(query) || g.who.toLowerCase().includes(query) || String(g.g) === query);

  const run = async (g: ScenarioGroup, i: number) => {
    setRunIdx(i);
    try {
      const text = `${TURN_TEMPLATES[i]} — ${g.t}`;
      const r = await va.simulate(text, g.who, true);
      setResults((prev) => ({ ...prev, [`${g.g}:${i}`]: r }));
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setRunIdx(null);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={[s.search, { borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]}>
        <NocturneIcon name="search" size={16} color={pal.textMuted} />
        <TextInput value={q} onChangeText={setQ} placeholder={bn ? 'বিষয় বা মানুষ লিখে খুঁজুন…' : 'Search a topic or person…'} placeholderTextColor={pal.textMuted}
          style={[s.searchInput, { color: pal.textPrimary }]} />
      </View>
      {filtered.map((g) => (
        <GlassCard key={g.g} onPress={() => setOpen(g)} accessibilityLabel={g.t}>
          <View style={[s.row, { marginBottom: 4 }]}>
            <ContextBadge tone="gold" label={bn ? `ভাগ ${num(g.g, true)} • ${num(g.s, true)}–${num(g.e, true)}` : `Group ${g.g} • Tests ${g.s}–${g.e}`} />
            <ContextBadge tone="ocean" label={g.who} />
          </View>
          <Text style={[s.title, { color: pal.textPrimary }]}>{g.t}</Text>
          <Text style={[s.body, { color: pal.textSecondary }]}>{g.rule}</Text>
        </GlassCard>
      ))}
      {filtered.length === 0 ? <GlassCard><Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'কিছু পাওয়া যায়নি।' : 'Nothing found.'}</Text></GlassCard> : null}

      <NocturneSheet visible={!!open} title={open ? `${bn ? 'গ্রুপ' : 'Group'} ${bn ? num(open.g, true) : open.g}: ${open.t}` : ''}
        subtitle={open ? (bn ? `পরিস্থিতি ${num(open.s, true)}–${num(open.e, true)} • প্রেরক: ${open.who}` : `Tests ${open.s}–${open.e} • From: ${open.who}`) : ''}
        onClose={() => setOpen(null)}>
        {open ? (
          <View style={{ gap: 6, paddingTop: 10 }}>
            <GlassCard tone="emerald"><Text style={[s.body, { color: pal.textPrimary }]}><Text style={{ fontFamily: fonts.bold }}>{bn ? 'মূল আচরণ: ' : 'Core rule: '}</Text>{open.rule}</Text></GlassCard>
            {TURN_TEMPLATES.map((tp, i) => {
              const r = results[`${open.g}:${i}`];
              return (
                <View key={tp} style={{ gap: 6 }}>
                  <GlassCard style={{ padding: 9, margin: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[s.item, { color: pal.textPrimary }]}>#{bn ? num(open.s + i, true) : open.s + i} • {tp}</Text>
                      <Text style={[s.meta, { color: pal.textMuted }]}>{i === 5 || i === 8 ? (bn ? 'জরুরি খবর বা আপনার অনুমোদন লাগবে' : 'Urgent alert or your OK needed') : (bn ? 'স্বাভাবিক উত্তর, আগের কথা মনে রেখে' : 'Normal reply, context kept')}</Text>
                    </View>
                    <NocturneButton variant="secondary" size="sm" disabled={runIdx !== null} label={runIdx === i ? '…' : (bn ? 'পরীক্ষা' : 'Test')} onPress={() => void run(open, i)} />
                  </GlassCard>
                  {r ? <ResultCard r={r} /> : null}
                </View>
              );
            })}
            <Text style={[s.meta, { color: ctx.emerald.hi, textAlign: 'center', marginTop: 4 }]}>{bn ? 'এটা শুধু পরীক্ষা — কারো কাছে কিছু পাঠানো হয় না।' : 'Only a test — nothing is sent to anyone.'}</Text>
          </View>
        ) : null}
      </NocturneSheet>
    </View>
  );
}

function Acceptance({ acc, done, onToggle }: { acc: boolean[]; done: number; onToggle: (i: number) => void }) {
  const { bn, pal, ctx } = useNocturnePalette();
  const pct = Math.round((done / ACCEPTANCE_ITEMS.length) * 100);
  return (
    <View style={{ gap: 6 }}>
      <GlassCard tone="emerald" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={[s.title, { color: pal.textPrimary }]}>{bn ? 'অ্যাপ ঠিক আছে কি না — চূড়ান্ত তালিকা' : 'Final app checklist'}</Text>
          <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'সেকশন ৩৭ — ২৪টি চূড়ান্ত যাচাইকরণ শর্ত' : '24 final acceptance conditions — tick after you check'}</Text>
        </View>
        <SvgCircleRing pct={pct} color={ctx.gold.hi} size={56} label={bn ? `${num(pct, true)}%` : `${pct}%`} />
      </GlassCard>
      {ACCEPTANCE_ITEMS.map((item, i) => (
        <Pressable key={item} accessibilityRole="checkbox" accessibilityState={{ checked: acc[i] }} onPress={() => onToggle(i)}>
          <GlassCard style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 10 }}>
            <View style={[s.check, { borderColor: acc[i] ? ctx.emerald.base : pal.glassBorder, backgroundColor: acc[i] ? ctx.emerald.base : 'transparent' }]}>
              {acc[i] ? <NocturneIcon name="check" size={13} color="#FFFFFF" /> : null}
            </View>
            <Text style={[s.body, { color: pal.textPrimary, flex: 1 }]}><Text style={{ fontFamily: fonts.bold }}>{bn ? num(i + 1, true) : i + 1}.</Text> {item}</Text>
          </GlassCard>
        </Pressable>
      ))}
    </View>
  );
}

/** Try the assistant safely: write a message as if a person sent it and see what it would do. Nothing is sent to anyone. */
function FreeTest() {
  const { bn, pal } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [ai, setAi] = useState(true);
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<Result | null>(null);
  const run = async () => {
    setBusy(true);
    try { setR(await va.simulate(text.trim(), name.trim(), ai)); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };
  const input = [s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }];
  return (
    <View style={{ gap: 10 }}>
      <GlassCard style={{ gap: 8 }}>
        <Text style={[s.title, { color: pal.textPrimary }]}>{bn ? 'কেউ এমন বার্তা পাঠালে…' : 'If someone sent this…'}</Text>
        <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'নিচে একটা বার্তা লিখুন, সহকারী কী করত দেখে নিন। কারো কাছে কিছু পাঠানো হয় না।' : 'Write a message and see what the assistant would do. Nothing is sent.'}</Text>
        <TextInput value={name} onChangeText={setName} placeholder={bn ? 'কে পাঠিয়েছেন (নাম, না লিখলেও চলবে)' : 'Who sent it (optional)'} placeholderTextColor={pal.textMuted} style={input} />
        <TextInput value={text} onChangeText={setText} multiline placeholder={bn ? 'যেমন: ভাই, একটা ওয়েবসাইট বানাতে কত খরচ পড়বে?' : 'e.g. How much for a website?'} placeholderTextColor={pal.textMuted} style={[input, s.multi]} />
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={[s.item, { color: pal.textPrimary }]}>{bn ? 'সহকারীর বুদ্ধি দিয়ে বুঝে নেওয়া' : 'Understand with AI'}</Text>
            <Text style={[s.meta, { color: pal.textMuted }]}>{bn ? 'বন্ধ থাকলে শুধু নিয়ম দিয়ে সিদ্ধান্ত নেবে।' : 'Off means rules only.'}</Text>
          </View>
          <NocturneSwitch value={ai} onChange={setAi} accessibilityLabel={bn ? 'সহকারীর বুদ্ধি' : 'AI'} />
        </View>
        <NocturneButton icon="send" disabled={busy || !text.trim()} label={busy ? (bn ? 'দেখছি…' : 'Checking…') : (bn ? 'সহকারীর উত্তর দেখুন' : 'Show the assistant’s reply')} onPress={() => void run()} />
      </GlassCard>
      {r ? <ResultCard r={r} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontSize: 14, lineHeight: 20, fontFamily: fonts.displayBold },
  item: { fontSize: 12, lineHeight: 17, fontFamily: fonts.bold },
  body: { fontSize: 11.8, lineHeight: 17, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.medium },
  reply: { fontSize: 13, lineHeight: 20, fontFamily: fonts.semibold },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, minHeight: 44 },
  searchInput: { flex: 1, fontSize: 13, fontFamily: fonts.medium, paddingVertical: 8 },
  check: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  input: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, fontSize: 13, fontFamily: fonts.medium },
  multi: { minHeight: 80, paddingTop: 10, textAlignVertical: 'top' },
});
