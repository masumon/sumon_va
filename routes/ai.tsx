import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { Card, ChipGroup, EmptyNote, Field, MoreBox, ToggleRow, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va, VaError, type HubConn } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero, HeroStat } from '../src/va/Hero';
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
const STATUS: Record<HubConn['status'], { bn: string; en: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  ok: { bn: 'চলছে ✓', en: 'Working ✓', tone: 'success' }, limit: { bn: 'এই মুহূর্তে সীমা শেষ', en: 'Limit reached for now', tone: 'warning' },
  bad: { bn: 'চলছে না', en: 'Not working', tone: 'danger' }, error: { bn: 'ত্রুটি', en: 'Error', tone: 'danger' }, new: { bn: 'পরীক্ষা বাকি', en: 'Not tested', tone: 'neutral' },
};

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
  const { bn, language, colors } = useKit();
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

  return (
    <Page title={bn ? 'সহকারীর বুদ্ধি (চাবি)' : 'AI connection (keys)'} subtitle={bn ? 'সহকারীর বুদ্ধির সংযোগ — চাবি লুকানো থাকে' : 'The assistant’s brain — keys stay hidden'} back={bn ? 'আরও সেটিং' : 'More settings'} onRefresh={hub.reload} refreshing={hub.loading && !!h}>
      <Status loading={hub.loading && !h} error={h ? null : hub.error} onRetry={hub.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {busy && slow ? <Text style={{ opacity: 0.8, textAlign: 'center' }}>{bn ? 'সময় লাগছে, একটু অপেক্ষা করুন…' : 'Taking a while, please wait…'}</Text> : null}
      {h ? (
        <>
          <Hero icon="brain" eyebrow={bn ? 'সহকারীর বুদ্ধি' : 'AI connection'} title={workingCount ? (bn ? `${num(workingCount, true)}টি বুদ্ধির চাবি সচল আছে` : `${workingCount} AI working`) : workingCount === 0 ? (bn ? 'সহকারীর বুদ্ধি চলছে না' : 'No AI working') : (bn ? 'বুদ্ধির অবস্থা জানা যায়নি' : 'AI status unknown')} subtitle={bn ? 'একটা ব্যস্ত হলে সহকারী নিজে অন্যটায় চলে যাবে। চাবি এখানে দেখানো হয় না।' : 'If one is busy, the assistant moves to the next by itself. Keys are never shown here.'}>
            <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
              <HeroStat value={formatBangladeshNumber(h.today?.count ?? 0, language)} label={bn ? 'আজকের ব্যবহার' : 'Used today'} onPress={() => router.push('/ai-audit' as never)} />
              <HeroStat value={formatBangladeshNumber(h.today?.paid ?? 0, language)} label={bn ? 'টাকা দিয়ে ব্যবহার' : 'Paid use'} onPress={() => router.push('/ai-audit' as never)} />
              <HeroStat value={formatBangladeshNumber(hubConns?.length ?? 0, language)} label={bn ? 'সংযোগ' : 'Connections'} />
            </View>
          </Hero>
          {hubConns ? (
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              <AppBadge tone="success" label={bn ? `✓ সচল ${num(workingCount ?? 0, true)}টি` : `✓ Working ${workingCount ?? 0}`} />
              {limitCount > 0 ? <AppBadge tone="warning" label={bn ? `বিশ্রামে ${num(limitCount, true)}টি` : `Resting ${limitCount}`} /> : null}
              {downCount > 0 ? <AppBadge tone="danger" label={bn ? `বন্ধ/খারাপ ${num(downCount, true)}টি` : `Down ${downCount}`} /> : null}
            </View>
          ) : null}
          {aiStatusLine ? <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>{aiStatusLine}</Text> : null}
          <Card icon="hand-pointing-right" title={bn ? 'কী করবেন' : 'What to do'}>
            <Text style={{ color: colors.textSecondary, fontSize: 14.5, lineHeight: 22 }}>{bn ? 'নিচে প্রতিটি সংযোগের অবস্থা দেখুন। নতুন চাবি যোগ করতে হলে সবার নিচের “নতুন বুদ্ধির চাবি যোগ করুন” অংশে যান — ধাপে ধাপে বলা আছে।' : 'See each connection below. To add a new key, use “Add a new AI key” at the bottom — every step is explained.'}</Text>
          </Card>
          {h.last_error?.text ? <Card icon="alert-circle-outline" title={bn ? 'শেষ সমস্যা' : 'Last problem'} onPress={() => router.push('/health' as never)}><Text style={{ opacity: 0.85 }}>{humanizeAiError(h.last_error.text, bn)}</Text></Card> : null}

          {hubConns && hubConns.length > 0 && h.best ? (
            <Card icon="auto-fix" title={bn ? 'কোন কাজে কোন চাবি এখন সেরা' : 'Best AI for each job'}>
              <Text style={{ fontSize: 12.5, color: colors.textSecondary, marginBottom: 6 }}>
                {bn ? 'একটি চাবির সীমা শেষ হলে বা বন্ধ থাকলে সঙ্গে সঙ্গে পরের চাবি কাজ করবে। প্রতি ২০ মিনিটে নিজে থেকেই পরীক্ষা হয়।' : 'If one AI hits a limit or fails, the next takes over automatically. It is checked every 20 minutes.'}
              </Text>
              {([
                ['chat', bn ? 'দ্রুত উত্তর ও চ্যাট' : '💬 Fast chat'],
                ['writing', bn ? 'বাংলা খসড়া লেখা' : '✍️ Writing drafts'],
                ['vision', bn ? 'ছবি ও ভয়েস বোঝা' : '📷 Photo & voice'],
                ['translate', bn ? 'অনুবাদ ও ভাষা' : '🌐 Translation'],
                ['json', bn ? 'বার্তা ও কাজ বোঝা' : '🧠 Message analysis'],
              ] as const).map(([tk, lbl]) => (
                <View key={tk} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.border }}>
                  <Text style={{ fontSize: 12.5, color: colors.textPrimary }}>{lbl}</Text>
                  <Text numberOfLines={1} style={{ fontSize: 12, color: colors.primary, flexShrink: 1, textAlign: 'right' }}>{h.best?.[tk] || (bn ? 'অপেক্ষমাণ' : 'Pending')}</Text>
                </View>
              ))}
            </Card>
          ) : null}

          {(hubConns?.length ?? 0) === 0 ? <EmptyNote icon="key-outline" text={bn ? 'এখনও কোনো বুদ্ধির চাবি নেই। নিচে যোগ করুন। বিনা খরচের চাবি দিয়ে শুরু করতে পারেন।' : 'No AI key yet. Add one below — a free Gemini or Groq key is a good start.'} /> : null}
          {(hubConns?.length ?? 0) > 1 ? <Text style={{ opacity: 0.75, fontSize: 12 }}>{bn ? 'ওপরে তুললে আগে ব্যবহার হবে, নিচে নামালে পরে।' : 'Move up to use it earlier, down to use it later.'}</Text> : null}
          {(hubConns ?? []).map((c, i) => {
            const st = STATUS[c.status];
            return (
              <Card key={c.id} title={`${bn ? num(i + 1, true) : i + 1}. ${c.label || c.provider}`}>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                  <AppBadge tone={st.tone} label={bn ? st.bn : st.en} />
                  <AppBadge tone={c.tier === 'free' ? 'success' : 'warning'} label={c.tier === 'free' ? (bn ? 'ফ্রি' : 'Free') : (bn ? 'টাকা লাগে' : 'Paid')} />
                  <AppBadge tone="neutral" label={bn ? `আজ ${num(c.used_today, true)}টি` : `${c.used_today} today`} />
                </View>
                <Text style={{ opacity: 0.7, fontSize: 12 }}>{c.hint}{c.checked_at ? ` · ${bn ? 'পরীক্ষা' : 'tested'} ${formatBangladeshDateTime(c.checked_at, language)}` : ''}</Text>
                {c.note ? <Text style={{ color: st.tone === 'danger' ? colors.danger : st.tone === 'success' ? colors.success : st.tone === 'warning' ? colors.warning : colors.textMuted, fontSize: 12, marginTop: 4 }}>{c.note.replace(/^\d+(?=টি (?:বুদ্ধি|মডেল))/, (d) => num(Number(d), bn))}</Text> : null}
                {c.last_error ? <Text style={{ opacity: 0.65, fontSize: 12, marginTop: 2 }}>{bn ? 'শেষ অবস্থা: ' : 'Last error: '}{humanizeAiError(c.last_error, bn)}</Text> : null}
                <ToggleRow label={bn ? 'এই সংযোগ চালু রাখুন' : 'Keep this connection on'} value={c.enabled} onChange={(v) => void act(c.id, () => va.aiPatch(c.id, { enabled: v }))} />
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                  <AppButton variant="secondary" label={bn ? 'পরীক্ষা করুন' : 'Test'} icon="flash-outline" loading={busy === c.id} onPress={() => void act(c.id, () => va.aiTest(c.id), bn ? 'পরীক্ষা হয়েছে' : 'Tested')} />
                  <AppButton variant="secondary" label="↑" accessibilityLabel={bn ? 'ওপরে তুলুন (আগে ব্যবহার হবে)' : 'Move up (used earlier)'} disabled={i === 0} onPress={() => void act(c.id, () => va.aiPatch(c.id, { move: -1 }))} />
                  <AppButton variant="secondary" label="↓" accessibilityLabel={bn ? 'নিচে নামান (পরে ব্যবহার হবে)' : 'Move down (used later)'} disabled={i === (hubConns?.length ?? 0) - 1} onPress={() => void act(c.id, () => va.aiPatch(c.id, { move: 1 }))} />
                  <AppButton variant="secondary" label={c.tier === 'free' ? (bn ? 'টাকার হিসেবে রাখুন' : 'Mark paid') : (bn ? 'ফ্রি হিসেবে রাখুন' : 'Mark free')} onPress={() => void act(c.id, () => va.aiPatch(c.id, { tier: c.tier === 'free' ? 'paid' : 'free' }))} />
                  <AppButton variant="danger" label={bn ? 'মুছুন' : 'Remove'} onPress={() => setDrop(c)} />
                </View>
              </Card>
            );
          })}
          {(hubConns?.length ?? 0) > 0 ? <AppButton variant="secondary" icon="flash" label={bn ? 'সবগুলো একসাথে পরীক্ষা করুন' : 'Test all together'} loading={busy === 'all'} onPress={() => void act('all', () => va.aiTestAll(), bn ? 'সব পরীক্ষা হয়েছে' : 'All tested')} /> : null}

          <Card icon="key-plus" title={bn ? 'নতুন বুদ্ধির চাবি যোগ করুন' : 'Add a new AI key'}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary, marginBottom: 8 }}>
              {bn ? 'সহজ ৩ ধাপ: ১. নিচে ফ্রি সেবা বেছে নিন → ২. লিংকে গিয়ে চাবি কপি করুন → ৩. “পেস্ট করে চালু করুন” চাপুন।' : '3 easy steps: Pick a free service → copy a key → tap “Paste & Connect”.'}
            </Text>
            <ChipGroup<ProviderKey> label={bn ? 'প্রধান ফ্রি সেবা (না জানলে প্রথমটাই রাখুন)' : 'Main free services (keep the first if unsure)'} options={PRIMARY_PROVIDERS} value={provider} labelOf={(p) => (bn ? PROVIDER_NAME[p].bn : PROVIDER_NAME[p].en)} onChange={(p) => { if (p) setProvider(p); }} />
            <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (অন্যান্য ফ্রি ও টাকার চাবি)' : 'Show more services (other free & paid AI)'}>
              <ChipGroup<ProviderKey> label={bn ? 'অন্যান্য ও টাকার সেবা' : 'Other & paid services'} options={EXTRA_PROVIDERS} value={provider} labelOf={(p) => (bn ? PROVIDER_NAME[p].bn : PROVIDER_NAME[p].en)} onChange={(p) => { if (p) setProvider(p); }} />
            </MoreBox>
            {guide ? (
              <View style={{ marginTop: 10, gap: 6 }}>
                <Text style={{ fontWeight: '600' }}>{guide.name} · {guide.tagline}</Text>
                <Text style={{ fontSize: 13, opacity: 0.85 }}>{bn ? 'যা লাগবে: ' : 'You need: '}{guide.needs}</Text>
                {guide.steps.map((s, i) => <Text key={i} style={{ fontSize: 14 }}>{num(i + 1, bn)}. {s}</Text>)}
                {guide.keyHint ? <Text style={{ fontSize: 13, opacity: 0.85 }}>{bn ? 'চাবি চেনার উপায়: ' : 'How to recognise the key: '}{guide.keyHint}</Text> : null}
                <AppButton variant="secondary" icon="open-in-new" label={guide.linkLabel} onPress={() => void Linking.openURL(guide.link).catch(() => showSnackbar(bn ? 'লিংক খোলা গেল না' : 'Could not open the link', 'danger'))} />
              </View>
            ) : provider === 'auto' ? <Text style={{ marginTop: 8, fontSize: 13, opacity: 0.85 }}>{bn ? 'কী করবেন: ওপরে সেবার নাম বাছুন, তাহলে চাবি পাওয়ার ধাপ ও লিংক দেখাবে। তালিকার বিনা খরচের চাবিগুলো সবচেয়ে সহজ।' : 'Pick a service above to see the steps and the link. Gemini or Groq are the easiest free ones.'}</Text> : null}
            <Text style={{ marginTop: 8, marginBottom: 4, fontSize: 12, color: colors.textSecondary }}>{bn ? 'গোপন বুদ্ধির চাবি (লেখার সময় দেখা যাবে না)' : 'Secret AI key (hidden while you type)'}</Text>
            <AppTextInput value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="AIza… / gsk_… / csk-… / hf_…" accessibilityLabel={bn ? 'গোপন বুদ্ধির চাবি' : 'Secret AI key'} style={{ minHeight: 56, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted, color: colors.textPrimary, borderRadius: 18, paddingHorizontal: 14, marginBottom: 8, fontSize: 15 }} />
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <View style={{ flex: 1 }}>
                <AppButton variant="secondary" icon="content-paste" label={bn ? 'শুধু পেস্ট করুন' : 'Paste only'} onPress={() => void Clipboard.getStringAsync().then((v) => setKey(v.trim())).catch(() => {})} />
              </View>
              {!needsUrl && provider !== 'cloudflare' ? (
                <View style={{ flex: 1 }}>
                  <AppButton
                    icon="flash-auto"
                    label={bn ? 'পেস্ট করে চালু করুন' : 'Paste & Connect'}
                    loading={busy === 'add'}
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
                    }}
                  />
                </View>
              ) : null}
            </View>
            {provider === 'cloudflare' ? <Field label={bn ? 'Cloudflare অ্যাকাউন্ট নম্বর (৩২ অক্ষর)' : 'Cloudflare account ID (32 characters)'} value={accountId} onChangeText={(v) => setAccountId(v.trim())} /> : null}
            {needsUrl ? <Field label={bn ? 'ঠিকানা (https:// দিয়ে শুরু)' : 'Address (starts with https://)'} value={baseUrl} onChangeText={(v) => setBaseUrl(v.trim())} placeholder="https://…" /> : null}
            <Field label={bn ? 'নাম (ঐচ্ছিক)' : 'Name (optional)'} value={label} onChangeText={setLabel} />
            <View style={{ marginTop: 10 }}><AppButton label={bn ? 'যোগ করুন ও পরীক্ষা করুন' : 'Add and test'} icon="plus" loading={busy === 'add'} disabled={!canAdd} onPress={() => void act('add', async () => { await va.aiAdd({ key: key.trim(), provider, label: label.trim(), base_url: needsUrl ? baseUrl : undefined, account_id: provider === 'cloudflare' ? accountId : undefined }); setKey(''); setLabel(''); setBaseUrl(''); setAccountId(''); }, bn ? 'যোগ হয়েছে' : 'Added')} /></View>
          </Card>

          <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (টাকার নিয়ম, ফোনের ছোট বুদ্ধি ও পরীক্ষা)' : 'Show more details (paid rule, on-phone small brain & test)'}>
            <Card icon="wallet-outline" title={bn ? 'টাকা লাগে এমন চাবির নিয়ম' : 'Paid AI rule'}>
              <ToggleRow label={bn ? 'ফ্রি শেষ হলে টাকার চাবি ব্যবহার করবে' : 'Use paid AI when free runs out'} hint={bn ? 'বন্ধ থাকলে শুধু ফ্রি চাবি চলবে, টাকা লাগবে না।' : 'Off means free AI only.'} value={h.prefs?.allow_paid ?? false} onChange={(v) => void act('prefs', () => va.aiPrefs({ allow_paid: v }))} />
              {h.prefs?.allow_paid ? <ChipGroup<(typeof CAPS)[number]> label={bn ? 'দিনে সর্বোচ্চ কতবার টাকার চাবি চলবে' : 'Paid use per day, at most'} options={CAPS} value={String(h.prefs?.paid_daily_cap ?? 0) as (typeof CAPS)[number]} labelOf={(c) => num(c, bn)} onChange={(c) => { if (c) void act('prefs', () => va.aiPrefs({ paid_daily_cap: Number(c) })); }} /> : null}
            </Card>

            <OnDeviceCard />

            <Card icon="send-outline" title={bn ? 'এখনই পরীক্ষা করে দেখুন' : 'Try it now'}>
              <Field label="" value={question} onChangeText={setQuestion} placeholder={bn ? 'কিছু জিজ্ঞেস করুন (খালি রাখলে নমুনা প্রশ্ন যাবে)' : 'Ask something (empty sends a sample)'} />
              <View style={{ marginTop: 8 }}><AppButton variant="secondary" icon="send" label={bn ? 'উত্তর দেখুন' : 'Show the answer'} loading={busy === 'try'} onPress={() => void act('try', async () => setAnswer(await va.aiTry('chat', question)))} /></View>
              {answer ? <View style={{ marginTop: 10 }}><Text style={{ lineHeight: 22 }}>{answer.text}</Text>{answer.provider ? <Text style={{ opacity: 0.6, fontSize: 12, marginTop: 4 }}>{bn ? 'উত্তর দিয়েছে: ' : 'Answered by: '}{answer.provider}</Text> : null}</View> : null}
            </Card>
          </MoreBox>
        </>
      ) : null}
      <AppConfirmDialog visible={!!drop} danger icon="trash-can-outline" title={bn ? 'এই সংযোগ সরাবেন?' : 'Remove this connection?'} description={drop ? `${drop.label || drop.provider}` : ''}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'সরান' : 'Remove'} onCancel={() => setDrop(null)} onConfirm={() => { const c = drop; setDrop(null); if (c) void act(c.id, () => va.aiRemove(c.id), bn ? 'সরানো হয়েছে' : 'Removed'); }} />
    </Page>
  );
}

/** ফোনের ছোট AI — পুরো কাজ নিজস্ব পাতায় (routes/ondevice.tsx): ফোন দেখে মডেল বাছাই, এক চাপে নামানো ও চালু। */
function OnDeviceCard() {
  const { bn, colors } = useKit();
  return (
    <Card icon="cellphone" title={bn ? 'ফোনের নিজের সহকারী' : 'On-phone small AI'}>
      <Text style={{ fontSize: 13, lineHeight: 20, color: colors.textPrimary }}>
        {bn ? 'ইন্টারনেট ছাড়াও ফোনের ভেতরে চলে। ফোনের RAM ও জায়গা দেখে নিজেই সেরা ধরন বেছে দেয়।' : 'Runs inside the phone, even offline. Picks the best model for this phone by itself.'}
      </Text>
      <View style={{ marginTop: 8 }}>
        <AppButton icon="download" label={bn ? 'ফোনের নিজের সহকারীর পাতা খুলুন' : 'Open the small AI page'} onPress={() => router.push('/ondevice' as never)} />
      </View>
    </Card>
  );
}
