import { useState } from 'react';
import { View } from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { va, errTone } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero, HeroStat } from '../src/va/Hero';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';

const KIND_BN: Record<string, string> = { decision: 'সিদ্ধান্ত', preference: 'পছন্দ', prohibition: 'নিষেধ', fact: 'তথ্য' };

/**
 * Muse-মতো Memory / Tracking / Follow-up (2026-12-11): কী শেষ, কী বাকি,
 * কী আটকে আছে — এক নজরে; মালিকের সিদ্ধান্ত/নিষেধ মনে রাখা; সহকারী নিজে
 * যা পারে তা করে নেওয়ার বোতাম। কোনো কাজ নিজে "শেষ" বলে চালানো হয় না।
 */
export default function FollowUpScreen() {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const fu = useLoad(() => va.followUp(), 'follow-up', 20000);
  const mem = useLoad(() => va.ownerMemory(), 'owner-memory', 30000);
  const [kind, setKind] = useState('decision');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const d = fu.data;

  const reload = () => { void fu.reload(); void mem.reload(); };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); showSnackbar(ok, 'info'); reload(); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  return (
    <Page title={bn ? 'মনে রাখা ও বাকি কাজ' : 'Memory & follow-up'} subtitle={bn ? 'কী শেষ, কী বাকি, কী আটকে আছে' : 'Done, pending and blocked'} back={bn ? 'হোম' : 'Home'} onRefresh={reload} refreshing={fu.loading && !!d}>
      <Hero icon="brain" title={bn ? 'সহকারী মনে রাখে' : 'The assistant remembers'} subtitle={bn ? 'আপনি ভুলে গেলেও সহকারী ভুলবে না — বাকি কাজ সময়মতো মনে করিয়ে দেবে।' : 'Even if you forget, the assistant will not.'}>
        {d ? (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <HeroStat value={`${num(d.percent, bn)}%`} label={bn ? 'কাজ শেষ' : 'Work done'} />
            <HeroStat value={num(d.pending, bn)} label={bn ? 'বাকি' : 'Pending'} />
            <HeroStat value={num(d.blocked, bn)} label={bn ? 'আটকে আছে' : 'Blocked'} />
          </View>
        ) : null}
      </Hero>
      <Status loading={fu.loading && !d} error={fu.error ?? null} onRetry={reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <>
          <Card title={bn ? 'আজকের হিসাব' : "Today's account"}>
            <Text style={{ fontSize: 15, lineHeight: 23, color: colors.textPrimary }}>{d.summary}</Text>
            <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textSecondary, marginTop: 6 }}>
              {d.reminders_on
                ? bn ? `সময়ের মনে করিয়ে দেওয়া চালু আছে (${num(d.reminders_lead_min, bn)} মিনিট আগে)।` : 'Reminders are on.'
                : bn ? 'সময়ের মনে করিয়ে দেওয়া এখন বন্ধ আছে — সেটিংস থেকে চালু করলে নির্ধারিত সময়ে জানাবে।' : 'Reminders are off.'}
            </Text>
          </Card>
          {d.next.length ? (
            <Card title={bn ? 'এরপর যা করতে হবে' : 'What comes next'}>
              {d.next.map((t) => (
                <Text key={t.id} style={{ fontSize: 15, lineHeight: 23, color: colors.textPrimary, marginBottom: 4 }}>
                  • {t.title}{t.late ? (bn ? ' (দেরি হচ্ছে)' : ' (late)') : ''}
                </Text>
              ))}
            </Card>
          ) : null}
          <AppButton label={bn ? 'সহকারী নিজে যা পারে করে নিক' : 'Let the assistant do what it can'} onPress={() => void act(() => va.followUpAutoDo(), bn ? 'সহকারী নিজে যা পারত করে নিয়েছে' : 'Done')} disabled={busy} />
        </>
      ) : null}
      <Card title={bn ? 'মালিকের মনে রাখা কথা' : "Owner's memory"}>
        {mem.data?.summary ? <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textSecondary, marginBottom: 8 }}>{mem.data.summary}</Text> : null}
        {mem.data?.entries?.length ? mem.data.entries.map((e) => (
          <Text key={e.id} style={{ fontSize: 15, lineHeight: 23, color: colors.textPrimary, marginBottom: 4 }}>
            • [{KIND_BN[e.kind] ?? e.kind}] {e.text}
          </Text>
        )) : <EmptyNote icon="brain" text={bn ? 'এখনো কিছু মনে রাখা হয়নি।' : 'Nothing remembered yet.'} />}
        <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 }}>{bn ? 'ধরন' : 'Kind'}</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {Object.keys(KIND_BN).map((k) => (
            <AppButton key={k} variant={kind === k ? 'primary' : 'secondary'} label={KIND_BN[k] ?? k} onPress={() => setKind(k)} disabled={busy} />
          ))}
        </View>
        <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 }}>{bn ? 'মনে রাখার কথা' : 'What to remember'}</Text>
        <TextInput value={text} onChangeText={setText} placeholder={bn ? 'যেমন: গ্রুপে অটো-উত্তর দেবে না' : 'e.g. never auto-reply in groups'} />
        <AppButton label={bn ? 'মনে রাখো' : 'Remember'} onPress={() => void act(async () => { await va.ownerMemoryAdd(kind, text.trim()); setText(''); }, bn ? 'মনে রাখা হয়েছে' : 'Remembered')} disabled={busy || text.trim().length < 3} />
      </Card>
    </Page>
  );
}
