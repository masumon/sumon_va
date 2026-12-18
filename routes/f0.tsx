import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import type { IconName } from '../src/ui/AppIcon';
import { AppIcon } from '../src/ui/AppIcon';
import { useAppPreferences } from '../src/app/AppPreferences';
import { ContextBadge, GlassCard, HonestStatusBadge, NocturneButton, NocturneIconButton, NocturneSheet, NocturneSwitch, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import { va, errTone, type F0Result } from '../src/va/api';
import { Page } from '../src/va/Page';
import { useAppActive, useLoad } from '../src/va/hooks';
import { CHANNEL, MESSAGE_STATUS } from '../src/va/labels';
import { readMediaUri, readSharedMedia, type SharedMediaResult } from '../modules/va-bridge';
import { VoiceConversationModal } from '../src/va/VoiceConversation';
import { useLiveDictation } from '../src/va/useLiveDictation';
import { VoiceDictateBar } from '../src/va/VoiceDictateBar';
import { useSQLiteContext } from 'expo-sqlite';
import { isReachError, localAnswer } from '../src/va/localLlm/draft';

function outcome(r: unknown, bn: boolean): { text: string; ok: boolean } | null {
  const m = r && typeof r === 'object' ? (r as { status?: string; error?: string | null }) : {};
  const label = m.status ? MESSAGE_STATUS[m.status as keyof typeof MESSAGE_STATUS] : undefined;
  if (!label) return null;
  const text = bn ? label.bn : label.en;
  const failed = m.status === 'failed' || m.status === 'skipped';
  return { text: failed && m.error ? `${text}: ${m.error}` : text, ok: !failed };
}

const QUICK: readonly { bn: string; en: string; cmd: string; icon: IconName }[] = [
  { bn: 'মিসড কল', en: 'Missed calls', cmd: 'মিসড কল', icon: 'phone-missed' },
  { bn: 'কার উত্তর বাকি', en: 'Who is waiting', cmd: 'কার উত্তর বাকি', icon: 'message-reply-text-outline' },
  { bn: 'আমার কাজ', en: 'My tasks', cmd: 'আমার কাজ', icon: 'checkbox-marked-circle-outline' },
  { bn: 'জরুরি', en: 'Urgent', cmd: 'জরুরি', icon: 'alert-octagon-outline' },
  { bn: 'খসড়া', en: 'Drafts', cmd: 'খসড়া', icon: 'file-document-edit-outline' },
  { bn: 'কী পাঠানো হলো', en: 'What was sent', cmd: 'কী কী পাঠানো হয়েছে', icon: 'send-check-outline' },
  { bn: 'সহকারীর অবস্থা', en: 'Status', cmd: 'সহকারীর অবস্থা', icon: 'robot-outline' },
  { bn: 'নিয়ম', en: 'Rules', cmd: 'নিয়ম', icon: 'shield-check-outline' },
  { bn: 'সব বার্তা সাজাও', en: 'Organize messages', cmd: 'সব বার্তা সাজাও', icon: 'auto-fix' },
  { bn: 'সব স্প্যাম মুছো', en: 'Clean spam', cmd: 'সব স্প্যাম মুছো', icon: 'delete-sweep-outline' },
  { bn: 'কাজ সাজাও', en: 'Organize work', cmd: 'কাজ সাজাও', icon: 'checkbox-multiple-marked-outline' },
  { bn: 'WhatsApp রিপোর্ট', en: 'WhatsApp Report', cmd: 'রিপোর্ট পাঠাও', icon: 'whatsapp' },
];

function ExpandableAnswer({ text, bn, bodyStyle, linkColor }: { text: string; bn: boolean; bodyStyle: object; linkColor: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 220;
  return (
    <View style={{ gap: 4 }}>
      <Text numberOfLines={long && !open ? 5 : undefined} style={bodyStyle}>{text}</Text>
      {long ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8} onPress={() => setOpen((v) => !v)} style={{ alignSelf: 'flex-start' }}>
          <Text style={{ fontSize: 11.5, fontFamily: fonts.bold, color: linkColor }}>
            {open ? (bn ? 'ছোট করে দেখুন ▴' : 'Show less ▴') : (bn ? 'পুরোটা পড়ুন ▾' : 'Read more ▾')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export default function F0Screen() {
  const { language } = useAppPreferences();
  const bn = language === 'bn';
  const { pal, ctx } = useNocturnePalette();
  const router = useRouter();
  const db = useSQLiteContext();
  const params = useLocalSearchParams<{ cmd?: string; pick?: string; voice?: string }>();
  const { showSnackbar } = useAppFeedback();
  const [text, setText] = useState(params.cmd ?? '');
  useEffect(() => {
    if (!params.cmd) return undefined;
    const cmd = params.cmd;
    const t = setTimeout(() => { setText(cmd); }, 0);
    return () => clearTimeout(t);
  }, [params.cmd]);
  const [asked, setAsked] = useState('');
  const [res, setRes] = useState<F0Result | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config');
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const localCtx = ov.data ? {
    status: ov.data.status_now?.label,
    waiting: ov.data.waiting,
    urgent: ov.data.urgent_total ?? ov.data.urgent,
    tasksOpen: ov.data.tasks_open,
    drafts: ov.data.drafts,
  } : undefined;
  const auto = !!cfg.data?.config.f0?.auto_send;
  const setAuto = async (v: boolean) => {
    try {
      await va.saveAssistantConfig({ f0: { auto_send: v } });
      await cfg.reload();
      showSnackbar(
        v ? (bn ? 'বললেই বার্তা নিজে চলে যাবে' : 'Messages will send themselves')
          : (bn ? 'পাঠানোর আগে আপনাকে দেখাবে' : 'Shows you before sending'),
        'success'
      );
    } catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };
  const [past, setPast] = useState<{ q: string; a: string }[]>([]);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const dictation = useLiveDictation({
    bn,
    text,
    setText,
    onNotice: (msg) => showSnackbar(msg, 'info'),
  });
  // Centre bottom-nav button arrives as /f0?voice=1 — open the voice conversation at once.
  const voiceSeenRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (params.voice === '1' && voiceSeenRef.current !== params.voice) {
      voiceSeenRef.current = params.voice;
      setVoiceOpen(true);
    }
    if (params.voice !== '1') voiceSeenRef.current = undefined;
  }, [params.voice]);
  const appActive = useAppActive();

  const handleMedia = useCallback(async (m: SharedMediaResult, label: string) => {
    if (!m.ok || !m.dataB64 || !m.mime) {
      showSnackbar(m.error || (bn ? 'ফাইলটি পড়া যায়নি' : 'Could not read file'), 'danger');
      return;
    }
    setBusy(true); setResult(null);
    setAsked(label);
    try {
      const r = await va.analyzeMedia(m.mime, m.dataB64, m.name ?? '');
      const fullAns = r.suggested_reply
        ? `${r.summary}\n\nপ্রস্তাবিত কৌশলী উত্তর${r.pattern ? ` (${r.pattern})` : ''}:\n${r.suggested_reply}`
        : r.summary;
      setRes({ intent: 'system', answer: fullAns, items: [], choices: [], draft: null });
    } catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  }, [bn, showSnackbar]);

  useEffect(() => {
    if (!appActive) return;
    void readSharedMedia().then((m) => {
      if (m) void handleMedia(m, bn ? `শেয়ার করা ফাইল${m.name ? `: ${m.name}` : ''}` : `Shared file${m.name ? `: ${m.name}` : ''}`);
    });
  }, [appActive, bn, handleMedia]);

  const pickMedia = useCallback(async (kind?: 'audio' | 'image' | 'video') => {
    try {
      const types = kind === 'audio' ? ['audio/*'] : kind === 'image' ? ['image/*'] : kind === 'video' ? ['video/*'] : ['audio/*', 'image/*', 'video/*'];
      const picked = await DocumentPicker.getDocumentAsync({ type: types, copyToCacheDirectory: true });
      if (picked.canceled || !picked.assets?.length) return;
      const asset = picked.assets[0]!;
      const m = await readMediaUri(asset.uri, asset.mimeType ?? '');
      await handleMedia({ ...m, name: asset.name || m.name }, bn ? `ফাইল: ${asset.name || 'ভয়েস/ছবি/ভিডিও'}` : `File: ${asset.name || 'file'}`);
    } catch (e) { showSnackbar(e instanceof Error ? e.message : '', 'danger'); }
  }, [bn, handleMedia, showSnackbar]);

  const pickSeenRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (params.pick && params.pick !== pickSeenRef.current) {
      pickSeenRef.current = params.pick;
      const k = params.pick === 'audio' || params.pick === 'image' || params.pick === 'video' ? params.pick : undefined;
      void pickMedia(k);
    }
  }, [params.pick, pickMedia]);

  const send = async (cmd: string) => {
    setBusy(true); setResult(null);
    try {
      let r = await va.f0Command(cmd);
      if (r.intent === 'ai_busy' || r.intent === 'unknown') {
        // Online brains all busy/unsure: the phone's own brain (Gemma 1B) catches it automatically with cached app context.
        const local = await localAnswer(db, cmd, localCtx).catch(() => null);
        if (local) r = { ...r, intent: 'ai_answer', answer: (bn ? 'ফোনের লোকাল AI: ' : 'On-phone AI: ') + local };
      }
      if (res?.answer && asked) setPast((p) => [...p.slice(-5), { q: asked, a: res.answer }]);
      setRes(r); setBody(r.draft?.body ?? ''); setText('');
      if (r.sent) setResult(outcome(r.sent, bn));
    } catch (e) {
      // No internet / slow: the phone's own assistant answers if it is installed and on (one fails, the other catches).
      const local = isReachError(e) ? await localAnswer(db, cmd, localCtx).catch(() => null) : null;
      if (local) {
        setRes({ intent: 'ai_answer', answer: (bn ? 'ইন্টারনেট ছাড়া ফোনের সহকারী বলছে: ' : 'Offline answer: ') + local, items: [], choices: [], draft: null });
        setText('');
      } else showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    }
    finally { setBusy(false); }
  };

  const approve = async () => {
    if (!res?.draft) return;
    const d = res.draft;
    setBusy(true);
    try {
      const edited = body.trim() !== d.body.trim() ? body.trim() : undefined;
      const r = await va.approve(d.id, edited);
      setResult(outcome(r, bn) ?? { text: bn ? 'পাঠানোর জন্য দেওয়া হয়েছে। পৌঁছাল কি না বার্তার বাক্সে ওই মানুষের পাতায় দেখা যাবে।' : 'Handed over for sending.', ok: true });
      setRes({ ...res, draft: null });
    } catch (e) { setResult({ text: e instanceof Error ? e.message : '', ok: false }); }
    finally { setBusy(false); }
  };

  const discard = async () => {
    if (!res?.draft) return;
    setBusy(true);
    try {
      const r = await va.discard(res.draft.id);
      setResult(outcome(r, bn) ?? { text: bn ? 'ঠিক আছে, বার্তাটা পাঠানো হবে না।' : 'OK, the message will not be sent.', ok: true });
      setRes({ ...res, draft: null });
    } catch (e) { setResult({ text: e instanceof Error ? e.message : '', ok: false }); }
    finally { setBusy(false); }
  };

  const openContact = (id: string) => router.push({ pathname: '/contact', params: { id } } as never);
  const d = res?.draft ?? null;

  const bubbleUser = { alignSelf: 'flex-end' as const, maxWidth: '86%' as const, paddingHorizontal: 13, paddingVertical: 9, borderRadius: 18, borderBottomRightRadius: 6, backgroundColor: ctx.emerald.base };
  const bubbleIn = { alignSelf: 'flex-start' as const, maxWidth: '94%' as const, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 18, borderBottomLeftRadius: 6, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep };
  const bodyText = { fontSize: 13, lineHeight: 20, fontFamily: fonts.medium, color: pal.textPrimary };
  const metaText = { fontSize: 10, fontFamily: fonts.medium, color: pal.textMuted, marginTop: 4 };

  return (
    <Page title={bn ? 'সহকারীকে বলুন' : 'Tell the assistant'} hideHeader>
      {/* Unified 1-tap Voice Assistant Card: opens the single seamless live voice experience */}
      <GlassCard
        tone="emerald"
        onPress={() => setVoiceOpen(true)}
        accessibilityLabel={bn ? 'সরাসরি কথা বলুন — এক ট্যাপে ভয়েস সহকারী খুলুন' : 'Talk live — open voice assistant'}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 13 }}
      >
        <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: ctx.emerald.base }}>
          <AppIcon name="microphone" size={22} color="#FFFFFF" />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: 14, fontFamily: fonts.displayBold, color: pal.textPrimary }}>
            {bn ? 'সরাসরি কথা বলুন · একক ভয়েস সহকারী' : 'Talk Live · Unified Voice Assistant'}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 11.5, fontFamily: fonts.medium, color: pal.textSecondary }}>
            {bn ? 'সিলেটি, বাংলা বা English — ট্যাপ করলেই শুনবে ও উত্তর বলবে' : 'Sylheti, Bangla or English — tap once to talk naturally'}
          </Text>
        </View>
        <ContextBadge tone="emerald" label={bn ? 'কথা বলুন ›' : 'Talk ›'} />
      </GlassCard>

      {/* Settings row: Telegram bot + send-by-itself switch */}
      <GlassCard style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 12.5, fontFamily: fonts.bold, color: pal.textPrimary }}>
            {auto ? (bn ? 'বললেই নিজে পাঠাবে' : 'Sends by itself') : (bn ? 'পাঠানোর আগে আপনাকে দেখাবে' : 'Shows you first')}
          </Text>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://t.me/SumonVA_bot').catch(() => showSnackbar(bn ? 'Telegram অ্যাপ খোলা যায়নি' : 'Could not open Telegram', 'danger'))}>
            <Text style={{ fontSize: 11, fontFamily: fonts.semibold, color: ctx.ocean.hi }}>Telegram: @SumonVA_bot ›</Text>
          </Pressable>
        </View>
        <NocturneSwitch value={auto} onChange={(v) => void setAuto(v)} accessibilityLabel={bn ? 'নিজে পাঠাবে' : 'Send by itself'} />
      </GlassCard>

      {/* Chat stream */}
      <View style={{ gap: 8, minHeight: 120 }}>
        {!res && past.length === 0 ? (
          <View style={bubbleIn}>
            <Text style={bodyText}>
              {bn ? 'আসসালামু আলাইকুম ভাই! সিলেটি, বাংলা বা English-এ কও — মিসড কল, কার উত্তর বাকি, কাজ, দোকান — যা লাগে আমি দেখি।' : 'Hello! Ask in Sylheti, Bangla or English — missed calls, who is waiting, tasks, shop.'}
            </Text>
            <Text style={metaText}>{bn ? 'সহকারী' : 'Assistant'}</Text>
          </View>
        ) : null}
        {past.map((pp, i) => (
          <View key={i} style={{ gap: 6 }}>
            <View style={bubbleUser}><Text style={[bodyText, { color: '#FFFFFF' }]}>{pp.q}</Text></View>
            <View style={bubbleIn}><ExpandableAnswer text={pp.a} bn={bn} bodyStyle={bodyText} linkColor={ctx.emerald.hi} /></View>
          </View>
        ))}
        {res && asked ? (
          <View style={bubbleUser}><Text style={[bodyText, { color: '#FFFFFF', fontFamily: fonts.bold }]}>{asked}</Text></View>
        ) : null}
        {busy ? (
          <View style={bubbleIn}><Text style={[bodyText, { color: pal.textMuted }]}>{bn ? 'ভাবছি…' : 'Thinking…'}</Text></View>
        ) : null}
        {res ? (
          <View style={[bubbleIn, { gap: 4 }]}>
            {res.answer ? <ExpandableAnswer text={res.answer} bn={bn} bodyStyle={bodyText} linkColor={ctx.emerald.hi} /> : null}
            {res.items.map((it, i) => (
              <Pressable
                key={i}
                accessibilityRole={it.contact_id ? 'button' : 'text'}
                accessibilityLabel={it.subtitle ? `${it.title}, ${it.subtitle}` : it.title}
                disabled={!it.contact_id}
                onPress={() => { if (it.contact_id) openContact(it.contact_id); }}
                style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: pal.glassBorder }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12.5, fontFamily: fonts.bold, color: pal.textPrimary }}>{it.title}</Text>
                  {it.subtitle ? <Text style={{ fontSize: 11, fontFamily: fonts.medium, color: pal.textMuted }}>{it.subtitle}</Text> : null}
                </View>
                {it.contact_id ? <Text style={{ color: ctx.emerald.hi, fontFamily: fonts.bold }}>›</Text> : null}
              </Pressable>
            ))}
            {res.choices.length > 0 ? (
              <View style={{ gap: 6, marginTop: 6 }}>
                <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: pal.textPrimary }}>{bn ? 'কার কথা বলছেন? একজনকে বাছুন' : 'Who do you mean? Pick one'}</Text>
                {res.choices.map((c) => (
                  <NocturneButton key={c.contact_id} size="sm" variant="secondary" label={c.label} disabled={busy} onPress={() => void send(`${asked} #${c.contact_id}`)} />
                ))}
              </View>
            ) : null}
            <Text style={metaText}>
              {res.intent === 'ai_answer'
                ? (bn ? 'সহকারী • ক্লাউড AI / ফোনের AI' : 'Assistant • AI')
                : res.intent === 'brain_fallback'
                  ? (bn ? 'সহকারী • ব্রেইন ও ডাটাবেজ' : 'Assistant • Brain & DB')
                  : (bn ? 'সহকারী • যাচাই করা তথ্য' : 'Assistant • Checked facts')}
            </Text>
          </View>
        ) : null}
      </View>

      {d ? (
        <GlassCard tone="gold" style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Text style={{ fontSize: 13.5, fontFamily: fonts.displayBold, color: pal.textPrimary }}>{bn ? 'পাঠানোর আগে দেখে নিন — ' : 'Check before sending — '}{d.to}</Text>
            <ContextBadge tone="muted" label={(bn ? CHANNEL[d.channel as keyof typeof CHANNEL]?.bn : CHANNEL[d.channel as keyof typeof CHANNEL]?.en) ?? d.channel} />
            <HonestStatusBadge status="Awaiting Approval" />
          </View>
          {d.warnings.map((w, i) => (
            <Text key={i} style={{ fontSize: 12, lineHeight: 18, fontFamily: fonts.semibold, color: ctx.gold.hi }}>⚠ {w}</Text>
          ))}
          <TextInput
            value={body}
            onChangeText={setBody}
            multiline
            accessibilityLabel={bn ? 'বার্তা (বদলাতে পারেন)' : 'Message (you can edit)'}
            style={{ minHeight: 80, maxHeight: 200, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep, color: pal.textPrimary, fontSize: 13, fontFamily: fonts.medium, textAlignVertical: 'top' }}
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <NocturneButton style={{ flex: 1 }} size="sm" variant="primary" icon="send" label={busy ? (bn ? 'পাঠাচ্ছি…' : 'Sending…') : (bn ? 'অনুমোদন দিয়ে পাঠান' : 'Approve & send')} disabled={busy || !body.trim()} onPress={() => void approve()} />
            <NocturneButton size="sm" variant="danger" label={bn ? 'বাতিল' : 'Discard'} disabled={busy} onPress={() => void discard()} />
          </View>
        </GlassCard>
      ) : null}

      {result ? (
        <GlassCard tone={result.ok ? 'emerald' : 'danger'}>
          <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.semibold, color: result.ok ? pal.textPrimary : ctx.danger.hi }}>
            {result.ok ? (bn ? 'কী হলো: ' : 'What happened: ') : (bn ? 'হয়নি: ' : 'Did not work: ')}{result.text}
          </Text>
        </GlassCard>
      ) : null}

      {/* HTML .composer: zero-scroll 3 pinned quick prompts + "আরও ▾" sheet + box */}
      <GlassCard style={{ gap: 8, padding: 10 }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {QUICK.slice(0, 3).map((q) => (
            <Pressable
              key={q.cmd}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => { if (busy) return; setText(q.cmd); setAsked(q.cmd); void send(q.cmd); }}
              style={({ pressed }) => [{
                flex: 1, minHeight: 34, paddingHorizontal: 6, borderRadius: 10, borderWidth: 1,
                borderColor: pal.glassBorder, backgroundColor: pal.glass,
                alignItems: 'center', justifyContent: 'center',
                opacity: busy ? 0.45 : pressed ? 0.78 : 1,
              }]}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} style={{ fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold, color: pal.textSecondary }}>
                {bn ? q.bn : q.en}
              </Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'আরও দ্রুত কমান্ড দেখুন' : 'More quick commands'}
            disabled={busy}
            onPress={() => setQuickOpen(true)}
            style={({ pressed }) => [{
              minHeight: 34, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1,
              borderColor: ctx.emerald.border, backgroundColor: ctx.emerald.soft,
              alignItems: 'center', justifyContent: 'center',
              opacity: busy ? 0.45 : pressed ? 0.78 : 1,
            }]}
          >
            <Text style={{ fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold, color: ctx.emerald.hi }}>
              {bn ? 'আরও ▾' : 'More ▾'}
            </Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {([
            { k: 'audio' as const, bn: 'ভয়েস নোট', en: 'Voice' },
            { k: 'image' as const, bn: 'রসিদ/ছবি', en: 'Photo' },
            { k: 'video' as const, bn: 'ভিডিও', en: 'Video' },
          ]).map((m) => (
            <NocturneButton key={m.k} size="sm" variant="ghost" style={{ flex: 1 }} disabled={busy} label={bn ? m.bn : m.en} onPress={() => void pickMedia(m.k)} />
          ))}
        </View>
        {dictation.listening ? (
          <VoiceDictateBar
            bn={bn}
            level={dictation.level}
            elapsedSec={dictation.elapsedSec}
            onStop={dictation.stop}
            onCancel={dictation.cancel}
          />
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, padding: 5, borderRadius: 18, borderWidth: 1, borderColor: dictation.listening ? ctx.emerald.border : pal.glassBorder, backgroundColor: pal.glassDeep }}>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            placeholder={dictation.listening ? (bn ? 'বলুন, লেখা অটো উঠছে…' : 'Speak, words appear live…') : (bn ? 'সিলেটি, বাংলা বা English-এ কও…' : 'Ask in Sylheti, Bangla or English…')}
            placeholderTextColor={pal.textMuted}
            style={{ flex: 1, minHeight: 42, maxHeight: 120, paddingHorizontal: 10, paddingVertical: 9, color: pal.textPrimary, fontSize: 13, fontFamily: fonts.medium }}
          />
          <NocturneIconButton
            icon={dictation.listening ? 'close' : 'mic'}
            color={dictation.listening ? '#EF4444' : undefined}
            borderColor={dictation.listening ? 'rgba(239, 68, 68, 0.45)' : undefined}
            accessibilityLabel={dictation.listening ? (bn ? 'শোনা বন্ধ করুন' : 'Stop listening') : (bn ? 'মুখে বলে লিখুন' : 'Dictate live')}
            onPress={() => {
              if (busy) return;
              if (dictation.listening) dictation.stop();
              else void dictation.start();
            }}
          />
          <NocturneIconButton icon="plus" accessibilityLabel={bn ? 'ভয়েস, ছবি বা ভিডিও বাছুন' : 'Pick voice, photo or video'} onPress={() => { if (!busy) void pickMedia(); }} />
          <NocturneButton size="sm" variant="primary" icon="send" label="" disabled={!text.trim() || busy} onPress={() => { if (dictation.listening) dictation.stop(); const t = text.trim(); setAsked(t); void send(t); }} />
        </View>
      </GlassCard>
      <VoiceConversationModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
      <NocturneSheet
        visible={quickOpen}
        onClose={() => setQuickOpen(false)}
        title={bn ? 'দ্রুত কমান্ড বাছুন' : 'Quick commands'}
        subtitle={bn ? 'এক ট্যাপেই সহকারী কাজ করবে' : 'Tap any command to run'}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 18 }}>
          {QUICK.map((q) => (
            <Pressable
              key={q.cmd}
              accessibilityRole="button"
              onPress={() => {
                setQuickOpen(false);
                if (busy) return;
                setText(q.cmd);
                setAsked(q.cmd);
                void send(q.cmd);
              }}
              style={({ pressed }) => [{
                flexBasis: '48%', flexGrow: 1, minHeight: 44, paddingHorizontal: 12, paddingVertical: 10,
                borderRadius: 13, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glass,
                justifyContent: 'center', opacity: pressed ? 0.78 : 1,
              }]}
            >
              <Text numberOfLines={1} style={{ fontSize: 13, lineHeight: 18, fontFamily: fonts.bold, color: pal.textPrimary }}>
                {bn ? q.bn : q.en}
              </Text>
            </Pressable>
          ))}
        </View>
      </NocturneSheet>
    </Page>
  );
}
