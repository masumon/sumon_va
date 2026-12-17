import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { useKit } from '../src/ui/AppKit';
import { AppIcon } from '../src/ui/AppIcon';
import { NocturneSwitch } from '../src/ui/nocturne/NocturnePrimitives';
import { fonts } from '../src/theme';
import { Choices, GlassInput, Pill, RoundIcon, Section, Tag, useKitColors, type TagTone } from '../src/va/ui/Kit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va, VaError, type HubConn } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { guideOf } from '../src/va/aiGuides';

const PRIMARY_PROVIDERS = ['auto', 'gemini', 'groq', 'openrouter', 'mistral', 'cloudflare'] as const;
const EXTRA_PROVIDERS = ['cerebras', 'sambanova', 'zai', 'llm7', 'siliconflow', 'ovh', 'opencode', 'chutes', 'huggingface', 'nvidia', 'cohere', 'vercel', 'openai', 'anthropic', 'deepseek', 'xai', 'local', 'custom'] as const;
type ProviderKey = (typeof PRIMARY_PROVIDERS)[number] | (typeof EXTRA_PROVIDERS)[number];
const PROVIDER_NAME: Record<ProviderKey, { bn: string; en: string }> = {
  auto: { bn: 'নিজে চিনে নেবে', en: 'Recognise it for me' },
  gemini: { bn: 'Gemini (ফ্রি)', en: 'Gemini (Free)' },
  groq: { bn: 'Groq (ফ্রি)', en: 'Groq (Free)' },
  cerebras: { bn: 'Cerebras (ফ্রি)', en: 'Cerebras (Free)' },
  sambanova: { bn: 'SambaNova (ফ্রি)', en: 'SambaNova (Free)' },
  openrouter: { bn: 'OpenRouter (ফ্রি)', en: 'OpenRouter (Free)' },
  zai: { bn: 'Z.AI GLM (ফ্রি)', en: 'Z.AI GLM (Free)' },
  llm7: { bn: 'ফ্রি অনলাইন বুদ্ধি (৭)', en: 'Free online AI (7)' },
  siliconflow: { bn: 'SiliconFlow (ফ্রি)', en: 'SiliconFlow (Free)' },
  ovh: { bn: 'OVH (ফ্রি)', en: 'OVH (Free)' },
  opencode: { bn: 'OpenCode Zen (ফ্রি)', en: 'OpenCode Zen (Free)' },
  chutes: { bn: 'Chutes.ai (ফ্রি)', en: 'Chutes.ai (Free)' },
  huggingface: { bn: 'Hugging Face (ফ্রি)', en: 'Hugging Face (Free)' },
  mistral: { bn: 'Mistral (ফ্রি)', en: 'Mistral (Free)' },
  nvidia: { bn: 'NVIDIA (ফ্রি)', en: 'NVIDIA (Free)' },
  cloudflare: { bn: 'Cloudflare (ফ্রি)', en: 'Cloudflare (Free)' },
  cohere: { bn: 'Cohere (ফ্রি)', en: 'Cohere (Free)' },
  vercel: { bn: 'Vercel (ফ্রি)', en: 'Vercel (Free)' },
  openai: { bn: 'ChatGPT (টাকা লাগে)', en: 'ChatGPT (Paid)' },
  deepseek: { bn: 'DeepSeek (টাকা লাগে)', en: 'DeepSeek (Paid)' },
  anthropic: { bn: 'Claude (টাকা লাগে)', en: 'Claude (Paid)' },
  xai: { bn: 'Grok (টাকা লাগে)', en: 'Grok (Paid)' },
  local: { bn: 'নিজের কম্পিউটার', en: 'Own computer' },
  custom: { bn: 'অন্য (ঠিকানাসহ)', en: 'Other (with address)' },
};
const CAPS = ['0', '20', '50', '100', '300'] as const;
const STATUS: Record<HubConn['status'], { bn: string; en: string; tone: TagTone; icon: 'check-circle' | 'timer-sand' | 'close-circle' | 'help-circle-outline' }> = {
  ok: { bn: 'চলছে', en: 'Working', tone: 'emerald', icon: 'check-circle' }, limit: { bn: 'বিশ্রামে', en: 'Resting', tone: 'gold', icon: 'timer-sand' },
  bad: { bn: 'চলছে না', en: 'Not working', tone: 'danger', icon: 'close-circle' }, error: { bn: 'সমস্যা', en: 'Problem', tone: 'danger', icon: 'close-circle' }, new: { bn: 'পরীক্ষা বাকি', en: 'Not tested', tone: 'ocean', icon: 'help-circle-outline' },
};
const JOBS = [
  ['chat', 'chat-processing-outline', 'দ্রুত উত্তর', 'Fast chat'],
  ['writing', 'pencil-outline', 'বাংলা খসড়া', 'Writing drafts'],
  ['vision', 'image-outline', 'ছবি ও ভয়েস', 'Photo & voice'],
  ['translate', 'translate', 'অনুবাদ', 'Translation'],
  ['json', 'brain', 'বার্তা বোঝা', 'Message analysis'],
] as const;

function humanizeAiError(raw: string, bn: boolean): string {
  if (!bn || !raw) return raw;
  if (/402|insufficient\s*balance|credit|billing/i.test(raw)) return 'এই বুদ্ধির চাবির জমা টাকা শেষ হয়েছে (নতুন চাবি বা টাকা জমা লাগবে)।';
  if (/429|rate\s*limit|quota|resource_exhausted|too many/i.test(raw)) return 'এই মুহূর্তে ফ্রি সীমা শেষ — কিছুক্ষণ বিশ্রাম শেষে নিজেই আবার চালু হবে।';
  if (/401|403|invalid.*key|unauthorized|forbidden/i.test(raw)) return 'বুদ্ধির চাবিটি সঠিক নয় বা মেয়াদ শেষ — নতুন চাবি বসান।';
  if (/timeout|timed out|network|connect/i.test(raw)) return 'বাইরের বুদ্ধির কাছে পৌঁছাতে দেরি হয়েছে — একটু পর আবার চেষ্টা হবে।';
  if (/provider returned error/i.test(raw)) return 'বাইরের বুদ্ধি সাময়িক ব্যস্ত — অন্য চাবি দিয়ে কাজ চলছে।';
  return raw;
}

/** AI connections, as in the admin: add keys, test them, set the order (free before paid), and try a real answer. */
export default function AiScreen() {
  const { bn, language } = useKit();
  const { pal, ctx } = useKitColors();
  const [moreProviders, setMoreProviders] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const { showSnackbar } = useAppFeedback();
  const hub = useLoad(() => va.aiHub(), 'ai-hub', 60000);
  const [provider, setProvider] = useState<ProviderKey>('auto');
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [accountId, setAccountId] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<{ text: string; provider?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drop, setDrop] = useState<HubConn | null>(null);
  const h = hub.data;
  // One-line AI status, backward compatible: older servers may omit `working`
  // (and `today`), so derive the count from the connections list when present
  // and show nothing rather than guessing when the data is not there.
  const hubConns = Array.isArray(h?.connections) ? h.connections : null;
  const workingCount = h
    ? (hubConns ? hubConns.filter((c) => c.enabled && c.status === 'ok').length : typeof h.working === 'number' ? h.working : null)
    : null;
  const limitCount = hubConns ? hubConns.filter((c) => c.enabled && c.status === 'limit').length : 0;
  const downCount = hubConns ? hubConns.filter((c) => !c.enabled || c.status === 'bad' || c.status === 'error').length : 0;
  const aiStatusLine = h && hubConns && workingCount !== null
    ? (bn
      ? `বুদ্ধির অবস্থা: ${num(workingCount, true)}টি চলছে${limitCount > 0 ? ` · ${num(limitCount, true)}টি বিশ্রামে` : ''} · মোট ${num(hubConns.length, true)}টি${typeof h.today?.count === 'number' ? ` · আজ ${num(h.today.count, true)}বার` : ''}`
      : `AI status: ${workingCount} working${limitCount > 0 ? ` · ${limitCount} resting` : ''} · ${hubConns.length} total${typeof h.today?.count === 'number' ? ` · ${h.today.count} uses today` : ''}`)
    : null;
  const guide = provider === 'auto' ? undefined : guideOf(provider);
  // The server needs more than a key for some providers: Cloudflare an account id, own/other servers an https address.
  const needsUrl = provider === 'local' || provider === 'custom';
  const canAdd = needsUrl ? /^https:\/\/\S+/.test(baseUrl) && (provider === 'local' || key.trim().length >= 8)
    : provider === 'cloudflare' ? key.trim().length >= 8 && /^[0-9a-f]{32}$/.test(accountId) : key.trim().length >= 8;

  const [slow, setSlow] = useState(false);
  const act = async (id: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(id);
    // Testing an AI asks an outside company and can take a while: say so, instead of looking stuck or failed.
    const timer = setTimeout(() => setSlow(true), 6000);
    try { await fn(); await hub.reload(); if (ok) showSnackbar(ok, 'success'); }
    catch (e) {
      // A slow answer is not a failure and no internet is not a server fault: each gets its own honest message.
      const kind = e instanceof VaError ? e.kind : 'other';
      showSnackbar(e instanceof Error ? e.message : '', kind === 'timeout' ? 'info' : 'danger');
    }
    finally { clearTimeout(timer); setSlow(false); setBusy(null); }
  };

  const ink = { color: pal.textPrimary };
  const sub2 = { color: pal.textSecondary };
  const muted = { color: pal.textMuted };
  const total = hubConns?.length ?? 0;
  const stats = [
    { icon: 'check-circle-outline' as const, tone: 'emerald' as const, value: num(workingCount ?? 0, bn), label: bn ? 'চলছে' : 'Working' },
    { icon: 'timer-sand' as const, tone: 'gold' as const, value: num(limitCount, bn), label: bn ? 'বিশ্রামে' : 'Resting' },
    { icon: 'close-circle-outline' as const, tone: 'danger' as const, value: num(downCount, bn), label: bn ? 'বন্ধ' : 'Down' },
    { icon: 'chart-line' as const, tone: 'ocean' as const, value: formatBangladeshNumber(h?.today?.count ?? 0, language), label: bn ? 'আজ ব্যবহার' : 'Used today', go: '/ai-audit' },
  ];

  return (
    <Page title={bn ? 'সহকারীর বুদ্ধি' : 'AI connection'} subtitle={bn ? 'কোন বুদ্ধি দিয়ে সহকারী ভাবে — চাবি লুকানো থাকে' : 'The assistant’s brain — keys stay hidden'} back={bn ? 'সেটিং' : 'Settings'} onRefresh={hub.reload} refreshing={hub.loading && !!h}>
      <Status loading={hub.loading && !h} error={h ? null : hub.error} onRetry={hub.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {busy && slow ? (
        <View style={[st.row, { justifyContent: 'center' }]}>
          <AppIcon name="timer-sand" size={16} color={ctx.gold.base} />
          <Text style={[st.small, sub2]}>{bn ? 'সময় লাগছে, একটু অপেক্ষা করুন…' : 'Taking a while, please wait…'}</Text>
        </View>
      ) : null}
      {h ? (
        <View style={{ gap: 12 }}>
          <View style={[st.summary, { backgroundColor: workingCount ? ctx.emerald.soft : ctx.danger.soft, borderColor: workingCount ? ctx.emerald.border : ctx.danger.border }]}>
            <View style={[st.bigIcon, { backgroundColor: pal.glass, borderColor: workingCount ? ctx.emerald.border : ctx.danger.border }]}>
              <AppIcon name="brain" size={26} color={workingCount ? ctx.emerald.base : ctx.danger.base} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[st.big, ink]}>{workingCount ? (bn ? 'সহকারীর বুদ্ধি চলছে' : 'The AI is working') : workingCount === 0 ? (bn ? 'সহকারীর বুদ্ধি চলছে না' : 'No AI working') : (bn ? 'অবস্থা জানা যায়নি' : 'Status unknown')}</Text>
              <Text style={[st.small, sub2]}>{bn ? 'একটা ব্যস্ত হলে নিজে থেকেই পরেরটায় চলে যায়।' : 'If one is busy, it moves to the next by itself.'}</Text>
            </View>
          </View>

          {hubConns ? (
            <View style={st.statRow}>
              {stats.map((t) => (
                <Pressable key={t.label} disabled={!t.go} accessibilityRole={t.go ? 'button' : undefined} accessibilityLabel={`${t.label} ${t.value}`}
                  onPress={() => t.go && router.push(t.go as never)}
                  style={({ pressed }) => [st.stat, { backgroundColor: pal.glass, borderColor: pal.glassBorder }, pressed && { opacity: 0.85 }]}>
                  <AppIcon name={t.icon} size={20} color={ctx[t.tone].base} />
                  <Text style={[st.statValue, ink]} numberOfLines={1}>{t.value}</Text>
                  <Text style={[st.tiny, muted]} numberOfLines={1}>{t.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {aiStatusLine && !hubConns ? <Text numberOfLines={1} style={[st.small, ink]}>{aiStatusLine}</Text> : null}

          {h.last_error?.text ? (
            <Section tone="danger" icon="alert-circle-outline" title={bn ? 'শেষ সমস্যা' : 'Last problem'} hint={humanizeAiError(h.last_error.text, bn)}>
              <Pill tone="neutral" icon="stethoscope" label={bn ? 'সব ঠিক আছে কি না দেখুন' : 'Check health'} onPress={() => router.push('/health' as never)} />
            </Section>
          ) : null}

          {total > 0 && h.best ? (
            <Section fold icon="auto-fix" title={bn ? 'কোন কাজে কোনটা এখন সেরা' : 'Best AI for each job'} hint={bn ? 'প্রতি ২০ মিনিটে নিজে থেকেই পরীক্ষা হয়।' : 'Checked every 20 minutes.'}>
              {JOBS.map(([tk, icon, lbn, len]) => (
                <View key={tk} style={st.row}>
                  <View style={[st.jobIcon, { backgroundColor: ctx.ocean.soft, borderColor: ctx.ocean.border }]}>
                    <AppIcon name={icon} size={16} color={ctx.ocean.base} />
                  </View>
                  <Text style={[st.label, ink, { flex: 1 }]}>{bn ? lbn : len}</Text>
                  <Text numberOfLines={1} style={[st.small, { color: ctx.emerald.base, flexShrink: 1, textAlign: 'right' }]}>{(h.best?.[tk] ?? '').split('·')[0]?.trim() || (bn ? 'অপেক্ষমাণ' : 'Pending')}</Text>
                </View>
              ))}
            </Section>
          ) : null}

          {total === 0 ? (
            <Section tone="gold" icon="key-outline" hint={bn ? 'এখনও কোনো বুদ্ধির চাবি নেই। নিচে যোগ করুন — বিনা খরচের চাবি দিয়েই শুরু করা যায়।' : 'No AI key yet. Add one below — a free key is a good start.'} />
          ) : null}

          {total > 0 ? (
            <View style={st.headRow}>
              <AppIcon name="format-list-numbered" size={18} color={pal.textSecondary} />
              <Text style={[st.head, ink, { flex: 1 }]}>{bn ? 'সংযোগগুলো (ক্রম অনুযায়ী)' : 'Connections (in order)'}</Text>
              <RoundIcon icon="flash" tone="primary" size={40} accessibilityLabel={bn ? 'সবগুলো একসাথে পরীক্ষা করুন' : 'Test all together'} disabled={busy === 'all'} onPress={() => void act('all', () => va.aiTestAll(), bn ? 'সব পরীক্ষা হয়েছে' : 'All tested')} />
            </View>
          ) : null}
          {(hubConns ?? []).map((c, i) => {
            const s = STATUS[c.status];
            return (
              <View key={c.id} style={[st.card, { backgroundColor: pal.glass, borderColor: c.enabled ? ctx[s.tone].border : pal.glassBorder, opacity: c.enabled ? 1 : 0.75 }]}>
                <View style={st.row}>
                  <View style={[st.order, { backgroundColor: ctx[s.tone].soft, borderColor: ctx[s.tone].border }]}>
                    <Text style={[st.label, { color: ctx[s.tone].base }]}>{num(i + 1, bn)}</Text>
                  </View>
                  <Text style={[st.name, ink, { flex: 1 }]} numberOfLines={1}>{c.label || c.provider}</Text>
                  <NocturneSwitch value={c.enabled} onChange={(v) => void act(c.id, () => va.aiPatch(c.id, { enabled: v }))} accessibilityLabel={bn ? 'এই সংযোগ চালু রাখুন' : 'Keep this connection on'} />
                </View>
                <View style={st.tags}>
                  <Tag tone={s.tone} icon={s.icon} label={bn ? s.bn : s.en} />
                  <Tag tone={c.tier === 'free' ? 'emerald' : 'gold'} icon={c.tier === 'free' ? 'gift-outline' : 'cash'} label={c.tier === 'free' ? (bn ? 'ফ্রি' : 'Free') : (bn ? 'টাকা লাগে' : 'Paid')} />
                  <Tag tone="ocean" icon="counter" label={bn ? `আজ ${num(c.used_today, true)}` : `${c.used_today} today`} />
                </View>
                <Text style={[st.tiny, muted]}>{c.hint}{c.checked_at ? ` · ${bn ? 'পরীক্ষা' : 'tested'} ${formatBangladeshDateTime(c.checked_at, language)}` : ''}</Text>
                {c.note ? <Text style={[st.small, { color: ctx[s.tone].base }]}>{c.note.replace(/^\d+(?=টি (?:বুদ্ধি|মডেল))/, (d) => num(Number(d), bn))}</Text> : null}
                {c.last_error ? <Text style={[st.small, sub2]}>{bn ? 'শেষ অবস্থা: ' : 'Last error: '}{humanizeAiError(c.last_error, bn)}</Text> : null}
                <View style={st.actions}>
                  <RoundIcon icon="flash-outline" tone="primary" size={40} disabled={busy === c.id} accessibilityLabel={bn ? 'পরীক্ষা করুন' : 'Test'} onPress={() => void act(c.id, () => va.aiTest(c.id), bn ? 'পরীক্ষা হয়েছে' : 'Tested')} />
                  <RoundIcon icon="arrow-up" tone="soft" size={40} disabled={i === 0} accessibilityLabel={bn ? 'ওপরে তুলুন (আগে ব্যবহার হবে)' : 'Move up (used earlier)'} onPress={() => void act(c.id, () => va.aiPatch(c.id, { move: -1 }))} />
                  <RoundIcon icon="arrow-down" tone="soft" size={40} disabled={i === total - 1} accessibilityLabel={bn ? 'নিচে নামান (পরে ব্যবহার হবে)' : 'Move down (used later)'} onPress={() => void act(c.id, () => va.aiPatch(c.id, { move: 1 }))} />
                  <RoundIcon icon={c.tier === 'free' ? 'cash' : 'gift-outline'} tone="soft" size={40} accessibilityLabel={c.tier === 'free' ? (bn ? 'টাকার হিসেবে রাখুন' : 'Mark paid') : (bn ? 'ফ্রি হিসেবে রাখুন' : 'Mark free')} onPress={() => void act(c.id, () => va.aiPatch(c.id, { tier: c.tier === 'free' ? 'paid' : 'free' }))} />
                  <View style={{ flex: 1 }} />
                  <RoundIcon icon="trash-can-outline" tone="danger" size={40} accessibilityLabel={bn ? 'মুছুন' : 'Remove'} onPress={() => setDrop(c)} />
                </View>
              </View>
            );
          })}

          <Section fold tone="emerald" icon="key-plus" title={bn ? 'নতুন বুদ্ধির চাবি যোগ করুন' : 'Add a new AI key'} hint={bn ? '১. সেবা বাছুন → ২. লিংকে গিয়ে চাবি কপি করুন → ৩. “পেস্ট করে চালু করুন” চাপুন।' : 'Pick a service → copy a key → tap “Paste & Connect”.'}>
            <Choices<ProviderKey> options={PRIMARY_PROVIDERS} value={provider} labelOf={(p) => (bn ? PROVIDER_NAME[p].bn : PROVIDER_NAME[p].en)} onChange={setProvider} />
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: moreProviders }} onPress={() => setMoreProviders((v) => !v)} style={st.row}>
              <AppIcon name={moreProviders ? 'chevron-up' : 'chevron-down'} size={18} color={ctx.emerald.base} />
              <Text style={[st.label, { color: ctx.emerald.base }]}>{bn ? 'আরও সেবা (ফ্রি ও টাকার)' : 'More services (free & paid)'}</Text>
            </Pressable>
            {moreProviders ? <Choices<ProviderKey> options={EXTRA_PROVIDERS} value={provider} labelOf={(p) => (bn ? PROVIDER_NAME[p].bn : PROVIDER_NAME[p].en)} onChange={setProvider} /> : null}
            {guide ? (
              <View style={[st.guide, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
                <Text style={[st.label, ink]}>{guide.name} · {guide.tagline}</Text>
                <Text style={[st.small, sub2]}>{bn ? 'যা লাগবে: ' : 'You need: '}{guide.needs}</Text>
                {guide.steps.map((s, i) => (
                  <View key={i} style={[st.row, { alignItems: 'flex-start' }]}>
                    <View style={[st.step, { backgroundColor: ctx.emerald.soft, borderColor: ctx.emerald.border }]}><Text style={[st.tiny, { color: ctx.emerald.base, fontFamily: fonts.bold }]}>{num(i + 1, bn)}</Text></View>
                    <Text style={[st.body, ink, { flex: 1 }]}>{s}</Text>
                  </View>
                ))}
                {guide.keyHint ? <Text style={[st.small, sub2]}>{bn ? 'চাবি চেনার উপায়: ' : 'How to recognise the key: '}{guide.keyHint}</Text> : null}
                <Pill tone="neutral" icon="open-in-new" label={guide.linkLabel} onPress={() => void Linking.openURL(guide.link).catch(() => showSnackbar(bn ? 'লিংক খোলা গেল না' : 'Could not open the link', 'danger'))} />
              </View>
            ) : provider === 'auto' ? <Text style={[st.small, sub2]}>{bn ? 'ওপরে সেবার নাম বাছুন, তাহলে চাবি পাওয়ার ধাপ ও লিংক দেখাবে।' : 'Pick a service above to see the steps and the link.'}</Text> : null}
            <View style={[st.keyBox, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
              <AppIcon name="key-variant" size={18} color={pal.textMuted} />
              <AppTextInput value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder={bn ? 'গোপন চাবি (দেখা যাবে না)' : 'Secret key (hidden)'} placeholderTextColor={pal.textMuted} accessibilityLabel={bn ? 'গোপন বুদ্ধির চাবি' : 'Secret AI key'} style={[st.keyInput, ink]} />
              <RoundIcon icon="content-paste" tone="plain" size={36} accessibilityLabel={bn ? 'শুধু পেস্ট করুন' : 'Paste only'} onPress={() => void Clipboard.getStringAsync().then((v) => setKey(v.trim())).catch(() => {})} />
            </View>
            {provider === 'cloudflare' ? <GlassInput value={accountId} onChangeText={(v) => setAccountId(v.trim())} placeholder={bn ? 'Cloudflare অ্যাকাউন্ট নম্বর (৩২ অক্ষর)' : 'Cloudflare account ID (32 characters)'} /> : null}
            {needsUrl ? <GlassInput value={baseUrl} onChangeText={(v) => setBaseUrl(v.trim())} placeholder={bn ? 'ঠিকানা (https:// দিয়ে শুরু)' : 'Address (starts with https://)'} /> : null}
            <GlassInput value={label} onChangeText={setLabel} placeholder={bn ? 'নাম (না দিলেও চলবে)' : 'Name (optional)'} />
            <View style={st.row}>
              {!needsUrl && provider !== 'cloudflare' ? (
                <Pill flex tone="primary" icon="flash-auto" label={bn ? 'পেস্ট করে চালু করুন' : 'Paste & Connect'} loading={busy === 'add'}
                  onPress={() => {
                    void Clipboard.getStringAsync().then((raw) => {
                      const pasted = raw.trim();
                      if (pasted.length < 8) {
                        showSnackbar(bn ? 'আগে ওপরের লিংক থেকে ফ্রি চাবি কপি করে আসুন' : 'Copy a free key from the link above first', 'info');
                        return;
                      }
                      setKey(pasted);
                      void act('add', async () => {
                        await va.aiAdd({ key: pasted, provider, label: label.trim() });
                        setKey('');
                        setLabel('');
                      }, bn ? 'নতুন বুদ্ধির চাবি যুক্ত হয়েছে ও পরীক্ষা শেষ' : 'New AI key added and tested');
                    }).catch(() => {});
                  }} />
              ) : null}
              <Pill flex tone="neutral" icon="plus" label={bn ? 'যোগ ও পরীক্ষা' : 'Add and test'} loading={busy === 'add'} disabled={!canAdd}
                onPress={() => void act('add', async () => { await va.aiAdd({ key: key.trim(), provider, label: label.trim(), base_url: needsUrl ? baseUrl : undefined, account_id: provider === 'cloudflare' ? accountId : undefined }); setKey(''); setLabel(''); setBaseUrl(''); setAccountId(''); }, bn ? 'যোগ হয়েছে' : 'Added')} />
            </View>
          </Section>

          <Pressable accessibilityRole="button" accessibilityState={{ expanded: moreOpen }} onPress={() => setMoreOpen((v) => !v)}
            style={({ pressed }) => [st.more, { backgroundColor: pal.glass, borderColor: pal.glassBorder }, pressed && { opacity: 0.85 }]}>
            <AppIcon name="tune-variant" size={20} color={ctx.emerald.base} />
            <Text style={[st.name, ink, { flex: 1 }]}>{bn ? 'টাকার নিয়ম, ফোনের বুদ্ধি ও পরীক্ষা' : 'Paid rule, phone brain & test'}</Text>
            <AppIcon name={moreOpen ? 'chevron-up' : 'chevron-down'} size={20} color={pal.textMuted} />
          </Pressable>

          {moreOpen ? (
            <>
              <Section fold tone="gold" icon="wallet-outline" title={bn ? 'টাকা লাগে এমন চাবির নিয়ম' : 'Paid AI rule'}>
                <View style={st.row}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[st.label, ink]}>{bn ? 'ফ্রি শেষ হলে টাকার চাবি চলবে' : 'Use paid AI when free runs out'}</Text>
                    <Text style={[st.small, muted]}>{bn ? 'বন্ধ থাকলে শুধু ফ্রি চাবি চলবে।' : 'Off means free AI only.'}</Text>
                  </View>
                  <NocturneSwitch value={h.prefs?.allow_paid ?? false} onChange={(v) => void act('prefs', () => va.aiPrefs({ allow_paid: v }))} accessibilityLabel={bn ? 'ফ্রি শেষ হলে টাকার চাবি চলবে' : 'Use paid AI when free runs out'} />
                </View>
                {h.prefs?.allow_paid ? (
                  <>
                    <Text style={[st.small, sub2]}>{bn ? 'দিনে সর্বোচ্চ কতবার' : 'Paid use per day, at most'}</Text>
                    <Choices<(typeof CAPS)[number]> options={CAPS} value={String(h.prefs?.paid_daily_cap ?? 0) as (typeof CAPS)[number]} labelOf={(c) => num(c, bn)} onChange={(c) => void act('prefs', () => va.aiPrefs({ paid_daily_cap: Number(c) }))} />
                  </>
                ) : null}
              </Section>

              <Section fold tone="ocean" icon="cellphone" title={bn ? 'ফোনের নিজের সহকারী' : 'On-phone small AI'} hint={bn ? 'ইন্টারনেট ছাড়াও ফোনের ভেতরে চলে। ফোন দেখে নিজেই সেরা ধরন বেছে দেয়।' : 'Runs inside the phone, even offline.'}>
                <Pill tone="primary" icon="download" label={bn ? 'পাতা খুলুন' : 'Open the page'} onPress={() => router.push('/ondevice' as never)} />
              </Section>

              <Section fold icon="send-outline" title={bn ? 'এখনই পরীক্ষা করে দেখুন' : 'Try it now'}>
                <GlassInput value={question} onChangeText={setQuestion} placeholder={bn ? 'কিছু জিজ্ঞেস করুন (খালি রাখলে নমুনা প্রশ্ন যাবে)' : 'Ask something (empty sends a sample)'} />
                <Pill tone="neutral" icon="send" label={bn ? 'উত্তর দেখুন' : 'Show the answer'} loading={busy === 'try'} onPress={() => void act('try', async () => setAnswer(await va.aiTry('chat', question)))} />
                {answer ? (
                  <View style={[st.guide, { backgroundColor: ctx.gold.soft, borderColor: ctx.gold.border }]}>
                    <Text style={[st.body, ink]}>{answer.text}</Text>
                    {answer.provider ? <Text style={[st.tiny, muted]}>{bn ? 'উত্তর দিয়েছে: ' : 'Answered by: '}{answer.provider}</Text> : null}
                  </View>
                ) : null}
              </Section>
            </>
          ) : null}
        </View>
      ) : null}
      <AppConfirmDialog visible={!!drop} danger icon="trash-can-outline" title={bn ? 'এই সংযোগ সরাবেন?' : 'Remove this connection?'} description={drop ? `${drop.label || drop.provider}` : ''}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'সরান' : 'Remove'} onCancel={() => setDrop(null)} onConfirm={() => { const c = drop; setDrop(null); if (c) void act(c.id, () => va.aiRemove(c.id), bn ? 'সরানো হয়েছে' : 'Removed'); }} />
    </Page>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  head: { fontSize: 15, lineHeight: 21, fontFamily: fonts.displayBold },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderWidth: 1 },
  bigIcon: { width: 50, height: 50, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  big: { fontSize: 17.5, lineHeight: 25, fontFamily: fonts.displayBold },
  statRow: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', gap: 3, paddingVertical: 11, borderRadius: 16, borderWidth: 1 },
  statValue: { fontSize: 17, lineHeight: 23, fontFamily: fonts.displayBold },
  name: { fontSize: 15, lineHeight: 21, fontFamily: fonts.bold },
  label: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.bold },
  body: { fontSize: 13.5, lineHeight: 21, fontFamily: fonts.regular },
  small: { fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium },
  tiny: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium },
  jobIcon: { width: 30, height: 30, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 18, borderWidth: 1, padding: 13, gap: 8 },
  order: { width: 30, height: 30, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  guide: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 8 },
  step: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  keyBox: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, borderRadius: 14, borderWidth: 1, paddingLeft: 12, paddingRight: 6 },
  keyInput: { flex: 1, minHeight: 48, fontSize: 14.5, fontFamily: fonts.medium },
  more: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1 },
});
