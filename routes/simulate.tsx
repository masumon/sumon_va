/**
 * উত্তর পরখ — write a message, see what the REAL brain would do (POST /admin/wa/simulate). Nothing is sent.
 * Owner 2026-12-22: the 500-scenario list and the 24-point checklist were developer tools with no use for
 * him, so the page is just this one useful test.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import { ContextBadge, GlassCard, NocturneButton, NocturneSwitch, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { va, errTone } from '../src/va/api';
import { Page } from '../src/va/Page';
import { PRIORITY } from '../src/va/labels';

type Result = Awaited<ReturnType<typeof va.simulate>>;
/** Who sent the test message — the server answers as it would to that relation (owner 2026-12-22). */
const RELS = [
  { key: '', bn: 'অচেনা', en: 'Unknown' }, { key: 'মা', bn: 'মা', en: 'Mother' }, { key: 'বাবা', bn: 'বাবা', en: 'Father' },
  { key: 'ভাই', bn: 'ভাই', en: 'Brother' }, { key: 'বোন', bn: 'বোন', en: 'Sister' }, { key: 'স্ত্রী', bn: 'স্ত্রী', en: 'Wife' },
  { key: 'আত্মীয়', bn: 'আত্মীয়', en: 'Relative' }, { key: 'বন্ধু', bn: 'বন্ধু', en: 'Friend' },
  { key: 'প্রতিবেশী', bn: 'প্রতিবেশী', en: 'Neighbour' }, { key: 'গ্রাহক', bn: 'গ্রাহক', en: 'Customer' },
];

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
  return (
    <Page title={bn ? 'উত্তর পরখ করুন' : 'Test a reply'} subtitle={bn ? 'সহকারী কী উত্তর দিত — কারো কাছে কিছু যায় না' : 'What the assistant would say — nothing is sent'} back={bn ? 'হোম' : 'Home'}>
      <FreeTest />
    </Page>
  );
}

function FreeTest() {
  const { bn, pal } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [rel, setRel] = useState('');
  const [ai, setAi] = useState(true);
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<Result | null>(null);
  const run = async () => {
    setBusy(true);
    try { setR(await va.simulate(text.trim(), name.trim(), ai, rel)); }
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
        <Text style={[s.item, { color: pal.textPrimary }]}>{bn ? 'ইনি আপনার কে?' : 'Who is this to you?'}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {RELS.map((r) => (
            <Pressable key={r.key || 'none'} accessibilityRole="radio" accessibilityState={{ selected: rel === r.key }} hitSlop={6} onPress={() => setRel(r.key)}>
              <ContextBadge tone={rel === r.key ? 'emerald' : 'muted'} label={bn ? r.bn : r.en} />
            </Pressable>
          ))}
        </View>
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
  input: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, fontSize: 13, fontFamily: fonts.medium },
  multi: { minHeight: 80, paddingTop: 10, textAlignVertical: 'top' },
});
