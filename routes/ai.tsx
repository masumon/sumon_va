import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSQLiteContext } from 'expo-sqlite';
import { File, Paths } from 'expo-file-system';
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
import { isLlamaAvailable, thermalStatus } from '../modules/va-bridge';
import { PREF_ONDEVICE_ENABLED, modelRecordStore, readBoolPref, writeBoolPref } from '../src/va/localPrefs';
import { HEAT_THERMAL_STOP, NARROW_TASK_BN, ON_DEVICE_MODEL, describeOnDeviceState, downloadProgressBn, onDeviceState } from '../src/va/onDevice';
import { isPinnedManifest } from '../src/va/localLlm/manifest';
import type { ModelInstallRecord } from '../src/va/localLlm/modelStore';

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
  llm7: { bn: 'LLM7 (ফ্রি)', en: 'LLM7 (Free)' },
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
  if (/402|insufficient\s*balance|credit|billing/i.test(raw)) return 'এই AI-এর জমা টাকা শেষ হয়েছে (নতুন চাবি বা টাকা জমা লাগবে)।';
  if (/429|rate\s*limit|quota|resource_exhausted|too many/i.test(raw)) return 'এই মুহূর্তে ফ্রি সীমা শেষ — কিছুক্ষণ বিশ্রাম শেষে নিজেই আবার চালু হবে।';
  if (/401|403|invalid.*key|unauthorized|forbidden/i.test(raw)) return 'AI চাবিটি সঠিক নয় বা মেয়াদ শেষ — নতুন চাবি বসান।';
  if (/timeout|timed out|network|connect/i.test(raw)) return 'বাইরের AI সেবায় পৌঁছাতে দেরি হয়েছে — একটু পর আবার চেষ্টা হবে।';
  if (/provider returned error/i.test(raw)) return 'বাইরের AI সেবায় সাময়িক ব্যস্ততা চলছে — অন্য AI দিয়ে কাজ চলছে।';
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
      ? `AI অবস্থা: ${num(workingCount, true)}টি চলছে${limitCount > 0 ? ` · ${num(limitCount, true)}টি বিশ্রামে` : ''} · মোট ${num(hubConns.length, true)}টি${typeof h.today?.count === 'number' ? ` · আজ ${num(h.today.count, true)}বার` : ''}`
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
    <Page title={bn ? 'AI সংযোগ (চাবি)' : 'AI connection (keys)'} subtitle={bn ? 'সহকারীর বুদ্ধির সংযোগ — চাবি লুকানো থাকে' : 'The assistant’s brain — keys stay hidden'} back={bn ? 'আরও সেটিং' : 'More settings'} onRefresh={hub.reload} refreshing={hub.loading && !!h}>
      <Status loading={hub.loading && !h} error={h ? null : hub.error} onRetry={hub.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {busy && slow ? <Text style={{ opacity: 0.8, textAlign: 'center' }}>{bn ? 'সময় লাগছে, একটু অপেক্ষা করুন…' : 'Taking a while, please wait…'}</Text> : null}
      {h ? (
        <>
          <Hero icon="brain" eyebrow={bn ? 'AI সংযোগ' : 'AI connection'} title={workingCount ? (bn ? `${num(workingCount, true)}টি AI সচল আছে` : `${workingCount} AI working`) : workingCount === 0 ? (bn ? 'কোনো AI চলছে না' : 'No AI working') : (bn ? 'AI অবস্থা জানা যায়নি' : 'AI status unknown')} subtitle={bn ? 'একটা ব্যস্ত হলে সহকারী নিজে অন্যটায় চলে যাবে। চাবি এখানে দেখানো হয় না।' : 'If one is busy, the assistant moves to the next by itself. Keys are never shown here.'}>
            <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
              <HeroStat value={formatBangladeshNumber(h.today?.count ?? 0, language)} label={bn ? 'আজকের ব্যবহার' : 'Used today'} />
              <HeroStat value={formatBangladeshNumber(h.today?.paid ?? 0, language)} label={bn ? 'টাকা দিয়ে ব্যবহার' : 'Paid use'} />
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
            <Text style={{ color: colors.textSecondary, fontSize: 14.5, lineHeight: 22 }}>{bn ? 'নিচে প্রতিটি সংযোগের অবস্থা দেখুন। নতুন চাবি যোগ করতে হলে সবার নিচের “নতুন AI চাবি যোগ করুন” অংশে যান — ধাপে ধাপে বলা আছে।' : 'See each connection below. To add a new key, use “Add a new AI key” at the bottom — every step is explained.'}</Text>
          </Card>
          {h.last_error?.text ? <Card icon="alert-circle-outline" title={bn ? 'শেষ সমস্যা' : 'Last problem'}><Text style={{ opacity: 0.85 }}>{humanizeAiError(h.last_error.text, bn)}</Text></Card> : null}

          {hubConns && hubConns.length > 0 && h.best ? (
            <Card icon="auto-fix" title={bn ? 'কোন কাজে কোন AI এখন সেরা' : 'Best AI for each job'}>
              <Text style={{ fontSize: 12.5, color: colors.textSecondary, marginBottom: 6 }}>
                {bn ? 'একটি AI-এর সীমা শেষ হলে বা বন্ধ থাকলে সঙ্গে সঙ্গে পরের AI কাজ করবে। প্রতি ২০ মিনিটে নিজে থেকেই পরীক্ষা হয়।' : 'If one AI hits a limit or fails, the next takes over automatically. It is checked every 20 minutes.'}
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

          {(hubConns?.length ?? 0) === 0 ? <EmptyNote icon="key-outline" text={bn ? 'এখনও কোনো AI চাবি নেই। নিচে যোগ করুন। Gemini বা Groq-এর ফ্রি চাবি দিয়ে শুরু করতে পারেন।' : 'No AI key yet. Add one below — a free Gemini or Groq key is a good start.'} /> : null}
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

          <Card icon="key-plus" title={bn ? 'নতুন AI চাবি যোগ করুন' : 'Add a new AI key'}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary, marginBottom: 8 }}>
              {bn ? 'সহজ ৩ ধাপ: ১. নিচে ফ্রি সেবা বেছে নিন → ২. লিংকে গিয়ে চাবি কপি করুন → ৩. “পেস্ট করে চালু করুন” চাপুন।' : '3 easy steps: Pick a free service → copy a key → tap “Paste & Connect”.'}
            </Text>
            <ChipGroup<ProviderKey> label={bn ? 'প্রধান ফ্রি সেবা (না জানলে প্রথমটাই রাখুন)' : 'Main free services (keep the first if unsure)'} options={PRIMARY_PROVIDERS} value={provider} labelOf={(p) => (bn ? PROVIDER_NAME[p].bn : PROVIDER_NAME[p].en)} onChange={(p) => { if (p) setProvider(p); }} />
            <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (অন্যান্য ফ্রি ও টাকার AI)' : 'Show more services (other free & paid AI)'}>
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
            ) : provider === 'auto' ? <Text style={{ marginTop: 8, fontSize: 13, opacity: 0.85 }}>{bn ? 'কী করবেন: ওপরে সেবার নাম বাছুন, তাহলে চাবি পাওয়ার ধাপ ও লিংক দেখাবে। ফ্রি-র জন্য Gemini বা Groq সবচেয়ে সহজ।' : 'Pick a service above to see the steps and the link. Gemini or Groq are the easiest free ones.'}</Text> : null}
            <Text style={{ marginTop: 8, marginBottom: 4, fontSize: 12, color: colors.textSecondary }}>{bn ? 'গোপন AI চাবি (লেখার সময় দেখা যাবে না)' : 'Secret AI key (hidden while you type)'}</Text>
            <AppTextInput value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="AIza… / gsk_… / csk-… / hf_…" accessibilityLabel={bn ? 'গোপন AI চাবি' : 'Secret AI key'} style={{ minHeight: 56, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted, color: colors.textPrimary, borderRadius: 18, paddingHorizontal: 14, marginBottom: 8, fontSize: 15 }} />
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
                        }, bn ? 'নতুন AI চাবি যুক্ত হয়েছে ও পরীক্ষা শেষ' : 'New AI key added and tested');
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
            <Card icon="wallet-outline" title={bn ? 'টাকা লাগে এমন AI-এর নিয়ম' : 'Paid AI rule'}>
              <ToggleRow label={bn ? 'ফ্রি শেষ হলে টাকার AI ব্যবহার করবে' : 'Use paid AI when free runs out'} hint={bn ? 'বন্ধ থাকলে শুধু ফ্রি AI চলবে, টাকা লাগবে না।' : 'Off means free AI only.'} value={h.prefs?.allow_paid ?? false} onChange={(v) => void act('prefs', () => va.aiPrefs({ allow_paid: v }))} />
              {h.prefs?.allow_paid ? <ChipGroup<(typeof CAPS)[number]> label={bn ? 'দিনে সর্বোচ্চ কতবার টাকার AI চলবে' : 'Paid use per day, at most'} options={CAPS} value={String(h.prefs?.paid_daily_cap ?? 0) as (typeof CAPS)[number]} labelOf={(c) => num(c, bn)} onChange={(c) => { if (c) void act('prefs', () => va.aiPrefs({ paid_daily_cap: Number(c) })); }} /> : null}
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

/**
 * ফোনের ছোট মডেল (পরীক্ষামূলক) — সৎ অবস্থা শুধু।
 *
 * ফাইল ফোনে থাকলেই মডেল "তৈরি" নয়: pinned manifest (নির্দিষ্ট সংস্করণ +
 * exact আকার + SHA-256) বসানো না থাকলে অবস্থা `blocked`, যাচাইয়ের রেকর্ড
 * না মিললে `verifying`, রেকর্ড মিললেও সর্বোচ্চ `shadow` (shadow মূল্যায়ন
 * পাসের প্রমাণ এই পর্দায় নেই, তাই `ready` কখনো দেখানো হয় না)।
 * Pinned manifest + নেটিভ runtime দুটোই না থাকলে সুইচ ও ডাউনলোড বন্ধ।
 * এই মডেল ভয়েস/ছবি বোঝে না — শুধু সংকীর্ণ লেখার কাজের জন্য ভাবা।
 */
function modelFileInfo(): { exists: boolean; size: number; staged: boolean } {
  try {
    const f = new File(Paths.document, ON_DEVICE_MODEL.fileName);
    const part = new File(Paths.document, `${ON_DEVICE_MODEL.fileName}.part`);
    return { exists: f.exists, size: f.size ?? 0, staged: part.exists };
  } catch {
    return { exists: false, size: 0, staged: false };
  }
}

function OnDeviceCard() {
  const { bn, colors } = useKit();
  const db = useSQLiteContext();
  const { showSnackbar } = useAppFeedback();
  const [enabled, setEnabled] = useState(false);
  const [fileInfo, setFileInfo] = useState(modelFileInfo);
  const [record, setRecord] = useState<ModelInstallRecord | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState('');
  const [thermal] = useState(() => thermalStatus());
  const [failed, setFailed] = useState(false);
  const llama = isLlamaAvailable();
  const pinned = isPinnedManifest(ON_DEVICE_MODEL);
  // সুইচ/ডাউনলোডের শর্ত দুটোই: যাচাই করা pinned manifest + নেটিভ runtime।
  const canUse = llama && pinned;

  useEffect(() => {
    let alive = true;
    void readBoolPref(db, PREF_ONDEVICE_ENABLED, false).then((v) => { if (alive) setEnabled(v); }).catch(() => {});
    void modelRecordStore(db).read().then((r) => { if (alive) setRecord(r); }).catch(() => {});
    return () => { alive = false; };
  }, [db]);

  // যাচাইয়ের রেকর্ড pinned manifest-এর সঙ্গে পুরোপুরি মিললে তবেই "verified";
  // ফাইলের আকারও exact মিলতে হবে। তবু shadow-এর বেশি নয় (ওপরে দেখুন)।
  const recordMatches = pinned && record !== null
    && record.modelId === ON_DEVICE_MODEL.id
    && record.fileName === ON_DEVICE_MODEL.fileName
    && record.revision === ON_DEVICE_MODEL.revision
    && record.exactBytes === ON_DEVICE_MODEL.exactBytes
    && record.sha256 === ON_DEVICE_MODEL.sha256
    && fileInfo.exists
    && fileInfo.size === ON_DEVICE_MODEL.exactBytes;

  const state = !llama
    ? 'unavailable' as const
    : !pinned
      ? 'blocked' as const
      : onDeviceState({
        llamaAvailable: llama,
        enabled,
        fileExists: fileInfo.exists,
        downloading,
        hot: thermal >= HEAT_THERMAL_STOP,
        error: failed,
        manifestPinned: pinned,
        verifying: fileInfo.staged && !recordMatches,
        verified: recordMatches,
        shadowPassed: false,
      });

  const blockedWhy = !llama
    ? (bn ? 'এই অ্যাপে ফোনের ছোট বুদ্ধির অংশ এখনো বসানো হয়নি' : 'The on-phone small brain part is not in this app yet')
    : (bn ? 'যাচাই করা বুদ্ধির তথ্য এখনো বসানো হয়নি, তাই ছোট বুদ্ধি চালু করা যাবে না' : 'Checked small-brain details are not set yet, so the small brain cannot be turned on');

  const toggle = async (on: boolean) => {
    if (!canUse) {
      // বন্ধ সুইচ: অবস্থা বদলায় না, সংরক্ষিত পছন্দও ছোঁয়া হয় না।
      showSnackbar(blockedWhy, 'info');
      return;
    }
    setEnabled(on);
    await writeBoolPref(db, PREF_ONDEVICE_ENABLED, on);
  };

  const download = async () => {
    const url = ON_DEVICE_MODEL.url;
    const exactBytes = ON_DEVICE_MODEL.exactBytes;
    if (!canUse || !enabled || downloading || !url || exactBytes === null) return;
    setDownloading(true);
    setFailed(false);
    setProgress('');
    const part = new File(Paths.document, `${ON_DEVICE_MODEL.fileName}.part`);
    try {
      // শুধু staging ফাইলে নামে — যাচাই (exact আকার/GGUF/SHA-256) শেষ না
      // হওয়া পর্যন্ত আসল জায়গায় বসে না, ব্যবহারও হয় না।
      await File.downloadFileAsync(url, part, {
        idempotent: true,
        onProgress: ({ bytesWritten, totalBytes }) => setProgress(downloadProgressBn(bytesWritten, totalBytes > 0 ? totalBytes : exactBytes)),
      });
      setFileInfo(modelFileInfo());
      showSnackbar(bn ? 'ছোট বুদ্ধি নামানো হয়েছে — যাচাই শেষ না হওয়া পর্যন্ত ব্যবহার হবে না' : 'Small brain downloaded — it will not be used until checking finishes', 'info');
    } catch (e) {
      try { if (part.exists) part.delete(); } catch { /* ignore */ }
      setFileInfo(modelFileInfo());
      setFailed(true);
      showSnackbar(e instanceof Error ? e.message : (bn ? 'ছোট বুদ্ধি নামানো যায়নি — ইন্টারনেট দেখে আবার চেষ্টা করুন' : 'Download failed — check internet and retry'), 'danger');
    } finally {
      setDownloading(false);
    }
  };

  const sizeLabel = ON_DEVICE_MODEL.exactBytes !== null ? `${num(Math.round(ON_DEVICE_MODEL.exactBytes / (1024 * 1024)), bn)} MB` : null;
  const canDownload = canUse && enabled && !downloading && !recordMatches;
  const stateNote = state === 'blocked'
    ? (bn ? 'যাচাই করা বুদ্ধির তথ্য (নির্দিষ্ট সংস্করণ, ঠিক আকার ও যাচাইয়ের সংকেত) বসানো হয়নি — তাই নামানো ও সুইচ দুটোই বন্ধ। ফোনে কোনো ফাইল থাকলেও তা ব্যবহার হবে না।' : 'Checked small-brain details (fixed version, exact size and safety check) are not set — download and the switch stay off. Any file already on the phone will not be used.')
    : state === 'unavailable'
      ? (bn ? 'এই অ্যাপে ছোট বুদ্ধি চালানোর অংশ নেই — নামানো ও সুইচ বন্ধ।' : 'This version has no small-brain part — download and the switch stay off.')
      : state === 'verifying'
        ? (bn ? 'ফাইল আছে, কিন্তু যাচাই শেষ হয়নি — বুদ্ধিটি এখনো তৈরি নয়, ব্যবহারও হচ্ছে না।' : 'A file is present but checking has not finished — the small brain is not ready and is not being used.')
        : state === 'shadow'
          ? (bn ? 'যাচাইয়ের রেকর্ড মিলেছে, তবু এটি শুধু পরীক্ষামূলক (নীরব পরীক্ষা) — উত্তর পাঠায় না, তৈরি বলে ধরা হয় না।' : 'The checking record matches, but this is quiet testing only — it sends no replies and is not counted as ready.')
          : null;

  return (
    <Card icon="cellphone" title={bn ? 'ফোনের ছোট বুদ্ধি (পরীক্ষামূলক)' : 'On-phone small brain (testing)'}>
      <Text style={{ fontSize: 13, lineHeight: 20, color: colors.textPrimary }}>
        {bn
          ? 'চালু হলে শুধু সংকীর্ণ লেখার কাজে সাহায্য করবে — বিষয় বাছাই, তারিখ/টাকার অঙ্ক বের করা আর ছোট সারাংশ। চূড়ান্ত উত্তর কখনো লেখে না, আর ভয়েস বা ছবি ফোনে বোঝার কাজ এই বুদ্ধি করে না। বাংলা/সিলেটি কতটা ভালো বুঝবে, তা এখনো পরীক্ষা হয়নি।'
          : 'If enabled, it only helps with narrow text jobs — topic sorting, date/money extraction and short summaries. It never writes the final reply, and it does not understand voice or photos on the phone. Bangla/Sylheti quality is unverified.'}
      </Text>
      <Text style={{ fontSize: 13, fontWeight: '700', marginTop: 8, color: state === 'hot' ? colors.warning : colors.textPrimary }}>
        {describeOnDeviceState(state, bn)}
      </Text>
      {stateNote ? <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.textSecondary, marginTop: 4 }}>{stateNote}</Text> : null}
      {Object.entries(NARROW_TASK_BN).map(([k, label]) => (
        <Text key={k} style={{ fontSize: 12.5, color: colors.textSecondary }}>• {label}</Text>
      ))}
      <View style={{ marginTop: 10 }}>
        <ToggleRow
          label={bn ? 'ফোনের ছোট বুদ্ধি চালু' : 'On-phone small brain on'}
          hint={canUse ? (bn ? 'বন্ধ থাকলে সব কাজ ইন্টারনেটের AI-ই করবে।' : 'Off = internet AI does everything.') : blockedWhy}
          value={canUse && enabled}
          onChange={(v) => void toggle(v)}
        />
      </View>
      <View style={{ marginTop: 8 }}>
        <AppButton
          icon="download"
          label={downloading
            ? (bn ? `নামছে… ${progress}` : `Downloading… ${progress}`)
            : sizeLabel
              ? (bn ? `ছোট বুদ্ধি নামান (${sizeLabel})` : `Download small brain (${sizeLabel})`)
              : (bn ? 'ছোট বুদ্ধি নামান (এখন বন্ধ)' : 'Download small brain (unavailable yet)')}
          loading={downloading}
          disabled={!canDownload}
          onPress={() => void download()}
        />
        <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 6 }}>
          {canDownload
            ? (bn ? 'ওয়াই-ফাইয়ে নামানো ভালো। নামানোর পর যাচাই শেষ না হলে ছোট বুদ্ধি ব্যবহার হবে না।' : 'Wi-Fi is best. After downloading, the small brain is not used until checking finishes.')
            : recordMatches
              ? (bn ? 'যাচাইয়ের রেকর্ড মিলেছে — আবার নামানোর দরকার নেই।' : 'Checking record matches — no need to download again.')
              : (bn ? 'যাচাই করা বুদ্ধির তথ্য ও ফোনের অংশ দুটোই তৈরি হলে নামানো চালু হবে।' : 'Download turns on only when checked small-brain details and the phone part are both ready.')}
        </Text>
      </View>
      {thermal >= HEAT_THERMAL_STOP ? (
        <Text style={{ fontSize: 12.5, color: colors.warning, marginTop: 6 }}>
          {bn ? 'ফোন গরম — ছোট বুদ্ধি আপাতত থেমে আছে, ঠান্ডা হলে আবার চলবে।' : 'Phone is hot — the small brain is paused until it cools down.'}
        </Text>
      ) : null}
    </Card>
  );
}
