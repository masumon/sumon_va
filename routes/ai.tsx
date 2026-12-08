import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSQLiteContext } from 'expo-sqlite';
import { File, Paths } from 'expo-file-system';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { Card, ChipGroup, EmptyNote, Field, ToggleRow, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va, VaError, type HubConn } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero, HeroStat } from '../src/va/Hero';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { guideOf } from '../src/va/aiGuides';
import { isLlamaAvailable, thermalStatus } from '../modules/va-bridge';
import { PREF_ONDEVICE_ENABLED, readBoolPref, writeBoolPref } from '../src/va/localPrefs';
import { HEAT_THERMAL_STOP, NARROW_TASK_BN, ON_DEVICE_MODEL, describeOnDeviceState, downloadProgressBn, onDeviceState } from '../src/va/onDevice';

const PROVIDERS = ['auto', 'gemini', 'groq', 'cerebras', 'sambanova', 'openrouter', 'zai', 'llm7', 'siliconflow', 'ovh', 'opencode', 'chutes', 'huggingface', 'github', 'mistral', 'nvidia', 'cloudflare', 'cohere', 'vercel', 'openai', 'anthropic', 'deepseek', 'xai', 'local', 'custom'] as const;
const PROVIDER_NAME: Record<(typeof PROVIDERS)[number], { bn: string; en: string }> = {
  auto: { bn: 'স্বয়ংক্রিয় (সব চাবি চিনবে)', en: 'Automatic (auto)' },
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
  github: { bn: 'GitHub Models (বন্ধ হয়ে গেছে)', en: 'GitHub Models (Closed)' },
  mistral: { bn: 'Mistral (ফ্রি)', en: 'Mistral (Free)' },
  nvidia: { bn: 'NVIDIA (ফ্রি)', en: 'NVIDIA (Free)' },
  cloudflare: { bn: 'Cloudflare (ফ্রি)', en: 'Cloudflare (Free)' },
  cohere: { bn: 'Cohere (ফ্রি)', en: 'Cohere (Free)' },
  vercel: { bn: 'Vercel (ফ্রি)', en: 'Vercel (Free)' },
  openai: { bn: 'ChatGPT (পেইড)', en: 'ChatGPT (Paid)' },
  deepseek: { bn: 'DeepSeek (পেইড)', en: 'DeepSeek (Paid)' },
  anthropic: { bn: 'Claude (পেইড)', en: 'Claude (Paid)' },
  xai: { bn: 'Grok (পেইড)', en: 'Grok (Paid)' },
  local: { bn: 'নিজের কম্পিউটার', en: 'Own computer' },
  custom: { bn: 'অন্য (ঠিকানাসহ)', en: 'Other (with URL)' },
};
const CAPS = ['0', '20', '50', '100', '300'] as const;
const STATUS: Record<HubConn['status'], { bn: string; en: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  ok: { bn: 'চলছে ✓', en: 'Working ✓', tone: 'success' }, limit: { bn: 'এই মুহূর্তে সীমা শেষ', en: 'Limit reached for now', tone: 'warning' },
  bad: { bn: 'চলছে না', en: 'Not working', tone: 'danger' }, error: { bn: 'ত্রুটি', en: 'Error', tone: 'danger' }, new: { bn: 'পরীক্ষা বাকি', en: 'Not tested', tone: 'neutral' },
};

/** AI connections, as in the admin: add keys, test them, set the order (free before paid), and try a real answer. */
export default function AiScreen() {
  const { bn, language, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const hub = useLoad(() => va.aiHub(), 'ai-hub', 60000);
  const [provider, setProvider] = useState<(typeof PROVIDERS)[number]>('auto');
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [accountId, setAccountId] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<{ text: string; provider?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drop, setDrop] = useState<HubConn | null>(null);
  const h = hub.data;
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
    <Page title={bn ? 'AI সংযোগ' : 'AI connections'} subtitle={bn ? 'সব AI কী এক জায়গায়। আগে ফ্রি, পরে পেইড' : 'All AI keys in one place — free first, paid after'} onRefresh={hub.reload} refreshing={hub.loading && !!h}>
      <Status loading={hub.loading && !h} error={h ? null : hub.error} onRetry={hub.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {busy && slow ? <Text style={{ opacity: 0.8, textAlign: 'center' }}>{bn ? 'সময় লাগছে, একটু অপেক্ষা করুন…' : 'Taking a while, please wait…'}</Text> : null}
      {h ? (
        <>
          <Hero icon="brain" title={h.working ? (bn ? `${num(h.working, true)}টি AI চলছে ✓` : `${h.working} AI working ✓`) : (bn ? 'কোনো AI চলছে না' : 'No AI working')} subtitle={bn ? 'সহকারী, অনুবাদ ও লেখায় এগুলোই কাজ করে' : 'The assistant, translation and writing use these'}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <HeroStat value={formatBangladeshNumber(h.today.count, language)} label={bn ? 'আজকের ব্যবহার' : 'Used today'} />
              <HeroStat value={formatBangladeshNumber(h.today.paid, language)} label={bn ? 'পেইড ব্যবহার' : 'Paid use'} />
              <HeroStat value={formatBangladeshNumber(h.connections.length, language)} label={bn ? 'সংযোগ' : 'Connections'} />
            </View>
          </Hero>
          {h.last_error?.text ? <Card title={bn ? 'শেষ সমস্যা' : 'Last problem'}><Text style={{ opacity: 0.85 }}>{h.last_error.text}</Text></Card> : null}

          {h.connections.length > 0 && h.best ? (
            <Card icon="auto-fix" title={bn ? 'কোন কাজে কোন AI এখন সেরা (স্বয়ংক্রিয় নির্বাচন)' : 'Best AI per task (auto-failover)'}>
              <Text style={{ fontSize: 12.5, color: colors.textSecondary, marginBottom: 6 }}>
                {bn ? 'একটি AI-এর সীমা শেষ হলে বা বন্ধ থাকলে সাথে সাথে পরের AI কাজ করবে। প্রতি ২০ মিনিটে স্বয়ংক্রিয় স্বাস্থ্য যাচাই হয়।' : 'If one AI hits a limit or fails, the next takes over automatically. Health is checked every 20 minutes.'}
              </Text>
              {([
                ['chat', bn ? '💬 দ্রুত উত্তর ও চ্যাট' : '💬 Fast chat'],
                ['writing', bn ? '✍️ বাংলা খসড়া লেখা' : '✍️ Writing drafts'],
                ['vision', bn ? '📷 ছবি ও ভয়েস বোঝা' : '📷 Photo & voice'],
                ['translate', bn ? '🌐 অনুবাদ ও ভাষা' : '🌐 Translation'],
                ['json', bn ? '🧠 বার্তা ও কাজ বিশ্লেষণ' : '🧠 Message analysis'],
              ] as const).map(([tk, lbl]) => (
                <View key={tk} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.border }}>
                  <Text style={{ fontSize: 12.5, color: colors.textPrimary }}>{lbl}</Text>
                  <Text numberOfLines={1} style={{ fontSize: 12, color: colors.primary, flexShrink: 1, textAlign: 'right' }}>{h.best?.[tk] || (bn ? 'অপেক্ষমাণ' : 'Pending')}</Text>
                </View>
              ))}
            </Card>
          ) : null}

          {h.connections.length === 0 ? <EmptyNote icon="key-outline" text={bn ? 'এখনও কোনো AI কী নেই। নিচে যোগ করুন। Gemini বা Groq-এর ফ্রি কী দিয়ে শুরু করতে পারেন।' : 'No AI key yet. Add one below (a free Gemini or Groq key is a good start).'} /> : null}
          <OnDeviceCard />
          {h.connections.length > 1 ? <Text style={{ opacity: 0.75, fontSize: 12 }}>{bn ? '↑ ওপরে তুললে আগে ব্যবহার হবে, ↓ নামালে পরে।' : '↑ moves a connection earlier in the order, ↓ later.'}</Text> : null}
          {h.connections.map((c, i) => {
            const st = STATUS[c.status];
            return (
              <Card key={c.id} title={`${bn ? num(i + 1, true) : i + 1}. ${c.label || c.provider}`}>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                  <AppBadge tone={st.tone} label={bn ? st.bn : st.en} />
                  <AppBadge tone={c.tier === 'free' ? 'success' : 'warning'} label={c.tier === 'free' ? (bn ? 'ফ্রি' : 'Free') : (bn ? 'পেইড' : 'Paid')} />
                  <AppBadge tone="neutral" label={bn ? `আজ ${num(c.used_today, true)}টি` : `${c.used_today} today`} />
                </View>
                <Text style={{ opacity: 0.7, fontSize: 12 }}>{c.hint}{c.checked_at ? ` · ${bn ? 'পরীক্ষা' : 'tested'} ${formatBangladeshDateTime(c.checked_at, language)}` : ''}</Text>
                {c.note ? <Text style={{ color: st.tone === 'danger' ? colors.danger : st.tone === 'success' ? colors.success : st.tone === 'warning' ? colors.warning : colors.textMuted, fontSize: 12, marginTop: 4 }}>{c.note.replace(/^\d+(?=টি মডেল)/, (d) => num(Number(d), bn))}</Text> : null}
                {c.last_error ? <Text style={{ opacity: 0.55, fontSize: 12, marginTop: 2 }}>{bn ? 'শেষ ভুল: ' : 'Last error: '}{c.last_error}</Text> : null}
                <ToggleRow label={bn ? 'চালু' : 'Enabled'} value={c.enabled} onChange={(v) => void act(c.id, () => va.aiPatch(c.id, { enabled: v }))} />
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                  <AppButton variant="secondary" label={bn ? 'পরীক্ষা' : 'Test'} icon="flash-outline" loading={busy === c.id} onPress={() => void act(c.id, () => va.aiTest(c.id), bn ? 'পরীক্ষা হয়েছে' : 'Tested')} />
                  <AppButton variant="secondary" label="↑" accessibilityLabel={bn ? 'ওপরে তুলুন (আগে ব্যবহার হবে)' : 'Move up (used earlier)'} disabled={i === 0} onPress={() => void act(c.id, () => va.aiPatch(c.id, { move: -1 }))} />
                  <AppButton variant="secondary" label="↓" accessibilityLabel={bn ? 'নিচে নামান (পরে ব্যবহার হবে)' : 'Move down (used later)'} disabled={i === h.connections.length - 1} onPress={() => void act(c.id, () => va.aiPatch(c.id, { move: 1 }))} />
                  <AppButton variant="secondary" label={c.tier === 'free' ? (bn ? 'পেইড হিসেবে রাখুন' : 'Mark paid') : (bn ? 'ফ্রি হিসেবে রাখুন' : 'Mark free')} onPress={() => void act(c.id, () => va.aiPatch(c.id, { tier: c.tier === 'free' ? 'paid' : 'free' }))} />
                  <AppButton variant="danger" label={bn ? 'মুছুন' : 'Remove'} onPress={() => setDrop(c)} />
                </View>
              </Card>
            );
          })}
          {h.connections.length > 0 ? <AppButton variant="secondary" icon="flash" label={bn ? 'সবগুলো একসাথে পরীক্ষা' : 'Test all'} loading={busy === 'all'} onPress={() => void act('all', () => va.aiTestAll(), bn ? 'সব পরীক্ষা হয়েছে' : 'All tested')} /> : null}

          <Card title={bn ? 'নতুন AI কী যোগ করুন' : 'Add an AI key'}>
            <ChipGroup<(typeof PROVIDERS)[number]> label={bn ? 'কোন সেবা (না জানলে “auto”)' : 'Provider (“auto” if unsure)'} options={PROVIDERS} value={provider} labelOf={(p) => (bn ? PROVIDER_NAME[p].bn : PROVIDER_NAME[p].en)} onChange={(p) => { if (p) setProvider(p); }} />
            {guide ? (
              <View style={{ marginTop: 10, gap: 6 }}>
                <Text style={{ fontWeight: '600' }}>{guide.name} · {guide.tagline}</Text>
                <Text style={{ fontSize: 13, opacity: 0.85 }}>{bn ? 'যা লাগবে: ' : 'You need: '}{guide.needs}</Text>
                {guide.steps.map((s, i) => <Text key={i} style={{ fontSize: 14 }}>{num(i + 1, bn)}. {s}</Text>)}
                {guide.keyHint ? <Text style={{ fontSize: 13, opacity: 0.85 }}>{bn ? 'কী চেনার উপায়: ' : 'The key: '}{guide.keyHint}</Text> : null}
                <AppButton variant="secondary" icon="open-in-new" label={guide.linkLabel} onPress={() => void Linking.openURL(guide.link).catch(() => showSnackbar(bn ? 'লিংক খোলা গেল না' : 'Could not open the link', 'danger'))} />
              </View>
            ) : provider === 'auto' ? <Text style={{ marginTop: 8, fontSize: 13, opacity: 0.85 }}>{bn ? 'কোন সেবার কী নেবেন জানতে ওপরে নাম বাছুন: নির্দেশনা ও লিংক দেখাবে। ফ্রি-র জন্য Gemini বা Groq সবচেয়ে সহজ।' : 'Pick a provider above to see the steps and the link. Gemini or Groq are the easiest free ones.'}</Text> : null}
            <Text style={{ marginTop: 8, marginBottom: 4, fontSize: 12, color: colors.textSecondary }}>{bn ? 'গোপন AI চাবি (দেখা যাবে না)' : 'Secret AI Key (hidden)'}</Text>
            <AppTextInput value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="AIza… / gsk_… / csk-… / hf_…" style={{ minHeight: 50, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted, color: colors.textPrimary, borderRadius: 12, paddingHorizontal: 12, marginBottom: 8 }} />
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <View style={{ flex: 1 }}>
                <AppButton variant="secondary" icon="content-paste" label={bn ? 'শুধু পেস্ট' : 'Paste only'} onPress={() => void Clipboard.getStringAsync().then((v) => setKey(v.trim())).catch(() => {})} />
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
                          showSnackbar(bn ? 'আগে ওপরের লিংক থেকে ফ্রি চাবি কপি করুন' : 'Copy a key first', 'info');
                          return;
                        }
                        setKey(pasted);
                        void act('add', async () => {
                          await va.aiAdd({ key: pasted, provider, label: label.trim() });
                          setKey('');
                          setLabel('');
                        }, bn ? '✓ নতুন AI চাবি যুক্ত ও পরীক্ষা সম্পন্ন' : '✓ AI key added & tested');
                      }).catch(() => {});
                    }}
                  />
                </View>
              ) : null}
            </View>
            {provider === 'cloudflare' ? <Field label={bn ? 'Cloudflare Account ID (৩২ অক্ষর, ড্যাশবোর্ডের ডান পাশে)' : 'Cloudflare Account ID (32 characters, right side of the dashboard)'} value={accountId} onChangeText={(v) => setAccountId(v.trim())} /> : null}
            {needsUrl ? <Field label={bn ? 'ঠিকানা (https:// দিয়ে শুরু)' : 'Address (starts with https://)'} value={baseUrl} onChangeText={(v) => setBaseUrl(v.trim())} placeholder="https://…" /> : null}
            <Field label={bn ? 'নাম (ঐচ্ছিক)' : 'Name (optional)'} value={label} onChangeText={setLabel} />
            <View style={{ marginTop: 10 }}><AppButton label={bn ? 'যোগ করুন ও পরীক্ষা করুন' : 'Add and test'} icon="plus" loading={busy === 'add'} disabled={!canAdd} onPress={() => void act('add', async () => { await va.aiAdd({ key: key.trim(), provider, label: label.trim(), base_url: needsUrl ? baseUrl : undefined, account_id: provider === 'cloudflare' ? accountId : undefined }); setKey(''); setLabel(''); setBaseUrl(''); setAccountId(''); }, bn ? 'যোগ হয়েছে' : 'Added')} /></View>
          </Card>

          <Card title={bn ? 'পেইড AI-এর নিয়ম' : 'Paid AI rule'}>
            <ToggleRow label={bn ? 'ফ্রি শেষ হলে পেইড ব্যবহার করবে' : 'Use paid when free runs out'} hint={bn ? 'বন্ধ থাকলে শুধু ফ্রি AI চলবে।' : 'Off = free AI only.'} value={h.prefs.allow_paid} onChange={(v) => void act('prefs', () => va.aiPrefs({ allow_paid: v }))} />
            {h.prefs.allow_paid ? <ChipGroup<(typeof CAPS)[number]> label={bn ? 'দিনে সর্বোচ্চ পেইড ব্যবহার' : 'Paid cap per day'} options={CAPS} value={String(h.prefs.paid_daily_cap) as (typeof CAPS)[number]} labelOf={(c) => num(c, bn)} onChange={(c) => { if (c) void act('prefs', () => va.aiPrefs({ paid_daily_cap: Number(c) })); }} /> : null}
          </Card>

          <Card title={bn ? 'এখনই চেষ্টা করে দেখুন' : 'Try it now'}>
            <Field label="" value={question} onChangeText={setQuestion} placeholder={bn ? 'কিছু জিজ্ঞেস করুন (খালি রাখলে একটা নমুনা প্রশ্ন যাবে)' : 'Ask something (empty = sample)'} />
            <View style={{ marginTop: 8 }}><AppButton variant="secondary" icon="send" label={bn ? 'উত্তর দেখি' : 'Show answer'} loading={busy === 'try'} onPress={() => void act('try', async () => setAnswer(await va.aiTry('chat', question)))} /></View>
            {answer ? <View style={{ marginTop: 10 }}><Text style={{ lineHeight: 22 }}>{answer.text}</Text>{answer.provider ? <Text style={{ opacity: 0.6, fontSize: 12, marginTop: 4 }}>{bn ? 'উত্তর দিয়েছে: ' : 'Answered by: '}{answer.provider}</Text> : null}</View> : null}
          </Card>
        </>
      ) : null}
      <AppConfirmDialog visible={!!drop} danger icon="trash-can-outline" title={bn ? 'এই সংযোগ সরাবেন?' : 'Remove this connection?'} description={drop ? `${drop.label || drop.provider}` : ''}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'সরান' : 'Remove'} onCancel={() => setDrop(null)} onConfirm={() => { const c = drop; setDrop(null); if (c) void act(c.id, () => va.aiRemove(c.id), bn ? 'সরানো হয়েছে' : 'Removed'); }} />
    </Page>
  );
}

/**
 * Phase 5 — ফোনের ছোট মডেল (পরীক্ষামূলক)। মডেল APK-তে নেই — প্রথম চালুতে ডাউনলোড
 * (প্রায় ৪৮৪ MB), সুইচের পেছনে, ডিফল্টে বন্ধ। শুধু সংকীর্ণ কাজ (বিষয় বাছাই,
 * তারিখ/টাকা বের করা, ছোট সারাংশ) — চূড়ান্ত উত্তর কখনো লেখে না। বাংলা/সিলেটি
 * মান যাচাই হয়নি — তাই সবসময় "পরীক্ষামূলক" লেখা থাকে।
 *
 * llama.rn নেটিভ মডিউল এই বিল্ডে নেই (isLlamaAvailable() false) — ডাউনলোড বোতাম
 * তাই বন্ধ থাকে; মডিউল বসলে (PC বিল্ডে npm i llama.rn + prebuild) তখনই চালু হবে।
 */
function OnDeviceCard() {
  const { bn, colors } = useKit();
  const db = useSQLiteContext();
  const { showSnackbar } = useAppFeedback();
  const [enabled, setEnabled] = useState(false);
  const [fileExists, setFileExists] = useState(() => { try { return new File(Paths.document, ON_DEVICE_MODEL.fileName).exists; } catch { return false; } });
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState('');
  const [thermal] = useState(() => thermalStatus());
  const [failed, setFailed] = useState(false);
  const llama = isLlamaAvailable();

  useEffect(() => {
    let alive = true;
    void readBoolPref(db, PREF_ONDEVICE_ENABLED, false).then((v) => { if (alive) setEnabled(v); }).catch(() => {});
    return () => { alive = false; };
  }, [db]);

  const state = onDeviceState({ llamaAvailable: llama, enabled, fileExists, downloading, hot: thermal >= HEAT_THERMAL_STOP, error: failed });

  const toggle = async (on: boolean) => {
    if (on && !llama) {
      showSnackbar(bn ? 'এই ফোনের অ্যাপে ছোট মডেলের অংশ নেই — কম্পিউটারে বিল্ডে বসাতে হবে' : 'Small model is not in this build — it must be added in a computer build', 'info');
      return;
    }
    setEnabled(on);
    await writeBoolPref(db, PREF_ONDEVICE_ENABLED, on);
  };

  const download = async () => {
    if (!llama || downloading) return;
    setDownloading(true);
    setFailed(false);
    setProgress('');
    try {
      await File.downloadFileAsync(ON_DEVICE_MODEL.url, new File(Paths.document, ON_DEVICE_MODEL.fileName), {
        idempotent: true,
        onProgress: ({ bytesWritten, totalBytes }) => setProgress(downloadProgressBn(bytesWritten, totalBytes > 0 ? totalBytes : ON_DEVICE_MODEL.bytes)),
      });
      setFileExists(true);
      showSnackbar(bn ? '✓ ফোনের ছোট মডেল নামানো হয়েছে' : '✓ On-phone model downloaded', 'success');
    } catch (e) {
      setFailed(true);
      showSnackbar(e instanceof Error ? e.message : (bn ? 'মডেল নামানো যায়নি — ইন্টারনেট দেখে আবার চেষ্টা করুন' : 'Download failed — check internet and retry'), 'danger');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card icon="cellphone" title={bn ? 'ফোনের ছোট মডেল (পরীক্ষামূলক)' : 'On-phone small model (experimental)'}>
      <Text style={{ fontSize: 13, lineHeight: 20, color: colors.textPrimary }}>
        {bn
          ? 'ইন্টারনেট বা ক্লাউড AI ছাড়াই ফোনে ছোট কাজ করবে — শুধু বিষয় বাছাই, তারিখ/টাকার অঙ্ক বের করা আর ছোট সারাংশ। চূড়ান্ত উত্তর কখনো লেখে না। বাংলা/সিলেটি কতটা ভালো বুঝবে, তা এখনো পরীক্ষা হয়নি।'
          : 'Works on the phone without internet or cloud AI — only topic sorting, date/money extraction and short summaries. It never writes the final reply. Bangla/Sylheti quality is unverified.'}
      </Text>
      <Text style={{ fontSize: 13, fontWeight: '700', marginTop: 8, color: state === 'ready' ? colors.success : state === 'hot' ? colors.warning : colors.textPrimary }}>
        {describeOnDeviceState(state, bn)}
      </Text>
      {Object.entries(NARROW_TASK_BN).map(([k, label]) => (
        <Text key={k} style={{ fontSize: 12.5, color: colors.textSecondary }}>• {label}</Text>
      ))}
      <View style={{ marginTop: 10 }}>
        <ToggleRow
          label={bn ? 'ফোনের ছোট মডেল চালু' : 'On-phone model on'}
          hint={llama ? (bn ? 'বন্ধ থাকলে সব কাজ ক্লাউড AI-ই করবে।' : 'Off = cloud AI does everything.') : (bn ? 'এই বিল্ডে ছোট মডেলের অংশ নেই — কম্পিউটারে বিল্ডে llama.rn বসাতে হবে।' : 'Small model is not in this build — llama.rn must be added in a computer build.')}
          value={enabled}
          onChange={(v) => void toggle(v)}
        />
      </View>
      {llama && enabled && !fileExists ? (
        <View style={{ marginTop: 8 }}>
          <AppButton
            icon="download"
            label={downloading ? (bn ? `নামছে… ${progress}` : `Downloading… ${progress}`) : (bn ? `মডেল নামান (${ON_DEVICE_MODEL.sizeBn})` : `Download model (${ON_DEVICE_MODEL.sizeBn})`)}
            loading={downloading}
            disabled={downloading}
            onPress={() => void download()}
          />
          <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 6 }}>
            {bn ? 'ওয়াই-ফাইয়ে নামানো ভালো। মডেল ফোনেই থাকবে, APK বড় হবে না।' : 'Wi-Fi is best. The model stays on the phone; the APK does not grow.'}
          </Text>
        </View>
      ) : null}
      {thermal >= HEAT_THERMAL_STOP ? (
        <Text style={{ fontSize: 12.5, color: colors.warning, marginTop: 6 }}>
          {bn ? 'ফোন গরম — ছোট মডেল আপাতত থেমে আছে, ঠান্ডা হলে আবার চলবে।' : 'Phone is hot — the small model is paused until it cools down.'}
        </Text>
      ) : null}
    </Card>
  );
}
