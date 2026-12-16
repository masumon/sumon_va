import { useState } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, Field, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { va, errTone } from '../src/va/api';
import { Hero } from '../src/va/Hero';
import { Page } from '../src/va/Page';
import { PRIORITY } from '../src/va/labels';

type Result = Awaited<ReturnType<typeof va.simulate>>;

/** Try the assistant safely: write a message as if a person sent it and see what it would do. Nothing is sent to anyone. */
export default function SimulateScreen() {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [ai, setAi] = useState(true);
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<Result | null>(null);
  const pr = r ? (PRIORITY[r.priority] ?? PRIORITY[5]!) : null;

  const run = async () => {
    setBusy(true);
    try { setR(await va.simulate(text.trim(), name.trim(), ai)); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  return (
    <Page title={bn ? 'উত্তর পরীক্ষা' : 'Test a reply'} subtitle={bn ? 'পাঠানোর আগে দেখে নিন' : 'See it before anything is sent'} back={bn ? 'আরও' : 'More'}>
      <Hero icon="flask-outline" eyebrow={bn ? 'উত্তর পরীক্ষা' : 'Test a reply'} title={bn ? 'কেউ এমন বার্তা পাঠালে…' : 'If someone sent this…'} subtitle={bn ? 'কী করবেন: নিচে একটা বার্তা লিখুন, সহকারী কী করত দেখে নিন। এটা শুধু পরীক্ষা — কারো কাছে কিছু পাঠানো হয় না।' : 'Write a message below and see what the assistant would do. Nothing is sent to anyone.'} />
      <Card icon="message-text-outline" title={bn ? 'বার্তাটি লিখুন' : 'Write the message'}>
        <Field label={bn ? 'কে পাঠিয়েছেন (নাম, না লিখলেও চলবে)' : 'Who sent it (name, optional)'} value={name} onChangeText={setName} />
        <Field label={bn ? 'বার্তা' : 'Message'} hint={bn ? 'যেমন কেউ দাম জানতে চাইলে যেভাবে লিখতেন।' : 'As someone would write it.'} value={text} onChangeText={setText} multiline placeholder={bn ? 'যেমন: ভাই, একটা ওয়েবসাইট বানাতে কত খরচ পড়বে?' : 'e.g. How much for a website?'} />
        <ToggleRow icon="brain" label={bn ? 'সহকারীর বুদ্ধি দিয়ে বুঝে নেওয়া' : 'Understand with AI'} hint={bn ? 'বন্ধ থাকলে শুধু নিয়ম দিয়ে সিদ্ধান্ত নেবে।' : 'Off means rules only.'} value={ai} onChange={setAi} />
        <View style={{ marginTop: 8 }}><AppButton label={bn ? 'সহকারীর উত্তর দেখুন' : 'Show the assistant’s reply'} icon="play" loading={busy} disabled={!text.trim()} onPress={() => void run()} /></View>
      </Card>
      {r && pr ? (
        <Card icon="robot-happy-outline" title={bn ? 'সহকারী এমন উত্তর দেবে' : 'The assistant would reply like this'}>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <AppBadge tone={pr.tone} label={bn ? pr.bn : pr.en} />
            <AppBadge tone={r.action === 'send' ? 'success' : r.action === 'draft' ? 'warning' : 'neutral'} label={r.action === 'send' ? (bn ? 'নিজে পাঠাত' : 'Would send') : r.action === 'draft' ? (bn ? 'খসড়া করত' : 'Would draft') : (bn ? 'কিছু বলত না' : 'Would stay silent')} />
            {r.notify ? <AppBadge tone="danger" label={bn ? 'আপনাকে জানাত' : 'Would alert you'} /> : null}
            {r.ai_used ? <AppBadge tone="primary" label="AI" /> : null}
          </View>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textSecondary, marginBottom: 8 }}>
            {bn ? `জরুরির মাত্রা: ${pr.explainBn}` : `Urgency: ${pr.explainEn}`}
          </Text>
          {r.reply ? <Text style={{ lineHeight: 23, fontWeight: '600' }}>{r.reply}</Text> : <Text style={{ opacity: 0.7 }}>{bn ? 'কোনো উত্তর লিখত না।' : 'It would write no reply.'}</Text>}
          {r.summary ? <Text style={{ marginTop: 8, opacity: 0.85, lineHeight: 22 }}>{bn ? 'সারাংশ: ' : 'Summary: '}{r.summary}</Text> : null}
          {r.note ? <Text style={{ marginTop: 4, opacity: 0.7, fontSize: 12 }}>{r.note}</Text> : null}
        </Card>
      ) : null}
    </Page>
  );
}
