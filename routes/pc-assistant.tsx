import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import { Page } from '../src/va/Page';
import { Pill, useKitColors } from '../src/va/ui/Kit';
import { useLiveDictation } from '../src/va/useLiveDictation';
import { VoiceDictateBar } from '../src/va/VoiceDictateBar';
import { speakBriefing } from '../modules/va-bridge';
import { useSQLiteContext } from 'expo-sqlite';
import { PcError, PcOffline, errorText, pcPanel } from '../src/va/pc';
import { localAnswer } from '../src/va/localLlm/draft';
import { startPcmRecording, type PcmRecording } from '../src/va/pcmRecorder';
import { ApprovalCard, OfflineBanner, useApprovals, useBn, usePcStatus } from '../src/va/pcKit';

type Msg = { id: string; who: 'me' | 'pc' | 'err'; text: string };
const MAX_VOICE_SEC = 60;

const EXAMPLES = ['ডেস্কটপে কী কী ফাইল আছে?', 'Chrome খুলে আজকের খবর দেখাও', 'পিসির মেমরি কত ব্যবহার হচ্ছে?', 'Downloads ফোল্ডারের পুরোনো zip গুলো দেখাও'];

/**
 * "🎤 সহকারীকে বলুন": write or speak an instruction; the assistant on the PC (which sees the PC screen) answers.
 * All thinking happens on the PC. Work that changes something comes back as an approval card right here.
 */
export default function PcAssistantScreen() {
  const { bn, t } = useBn();
  const { pal, ctx } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const { pc, online } = usePcStatus();
  const [text, setText] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const db = useSQLiteContext();
  const [busy, setBusy] = useState(false);
  const list = useRef<FlatList<Msg>>(null);
  const approvals = useApprovals('pending', online);
  const dictation = useLiveDictation({ bn, text, setText, onNotice: (m) => showSnackbar(m, 'info') });
  const recRef = useRef<PcmRecording | null>(null);
  const [recSec, setRecSec] = useState<number | null>(null);  // null = not recording
  const recording = recSec !== null;

  const send = useCallback(async (raw?: string) => {
    const q = (raw ?? text).trim();
    if (!q || busy) return;
    if (dictation.listening) dictation.stop();
    setText('');
    setBusy(true);
    setMsgs((m) => [...m, { id: `${Date.now()}q`, who: 'me', text: q }]);
    try {
      const r = await pcPanel.ask(q);
      setMsgs((m) => [...m, { id: `${Date.now()}a`, who: 'pc', text: r.reply || t('(কোনো উত্তর আসেনি)', '(no answer)') }]);
      approvals.reload();  // a change the assistant asked for shows up below as a card
    } catch (e) {
      setMsgs((m) => [...m, { id: `${Date.now()}e`, who: 'err', text: errorText(e) }]);
      // PC unreachable or too slow: the phone's own AI (if installed and proven) still answers in words.
      // It never runs anything on the PC, and says so.
      if (e instanceof PcOffline || (e instanceof PcError && (e.status === 408 || e.status >= 500))) {
        const local = await localAnswer(db, q).catch(() => null);
        if (local) {
          setMsgs((m) => [...m, { id: `${Date.now()}l`, who: 'pc', text: `${local}\n\n${t('(পিসি পাওয়া যায়নি — ফোনের নিজের AI উত্তর দিয়েছে; পিসিতে কোনো কাজ চালানো হয়নি।)', '(PC not reachable — answered by the phone\'s own AI; nothing ran on the PC.)')}` }]);
        }
      }
    } finally {
      setBusy(false);
      setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
    }
  }, [text, busy, dictation, approvals, t, db]);

  /** Real voice: the phone records (its own mic, as WAV), the PC's AI listens to it. */
  const voiceStop = useCallback(async (sendIt: boolean) => {
    const r = recRef.current;
    recRef.current = null;
    setRecSec(null);
    const uri = r ? await r.stop(sendIt) : null;
    if (!sendIt) return;
    if (!uri) { showSnackbar(t('কিছু শোনা যায়নি, আবার বলুন', 'Nothing heard, try again'), 'warning'); return; }
    setBusy(true);
    setMsgs((m) => [...m, { id: `${Date.now()}q`, who: 'me', text: t('🎙 কণ্ঠে নির্দেশ', '🎙 Voice instruction') }]);
    try {
      const res = await pcPanel.askVoice({ uri, mime: 'audio/wav' });
      setMsgs((m) => [...m, { id: `${Date.now()}a`, who: 'pc', text: res.reply || t('(কোনো উত্তর আসেনি)', '(no answer)') }]);
      approvals.reload();
    } catch (e) {
      setMsgs((m) => [...m, { id: `${Date.now()}e`, who: 'err', text: errorText(e) }]);
    } finally {
      setBusy(false);
      setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
    }
  }, [approvals, showSnackbar, t]);
  const voiceStart = async () => {
    if (busy || recRef.current) return;
    if (dictation.listening) dictation.stop();
    const r = await startPcmRecording((sec) => setRecSec(sec));
    if (!r) { showSnackbar(t('মাইক চালু করা গেল না। মাইকের অনুমতি দিন।', 'Could not start the microphone'), 'warning'); return; }
    recRef.current = r;
    setRecSec(0);
  };
  // never longer than a minute
  useEffect(() => { if (recSec !== null && recSec >= MAX_VOICE_SEC) void voiceStop(true); }, [recSec, voiceStop]);
  // leaving the page stops the microphone
  useEffect(() => () => { void recRef.current?.stop(false); recRef.current = null; }, []);

  const listen = (s: string) => { void speakBriefing(s).then((ok) => { if (!ok) showSnackbar(t('ফোনে পড়ে শোনানো গেল না', 'Could not read it aloud'), 'warning'); }); };

  const pending = approvals.items ?? [];

  return (
    <Page title={t('সহকারীকে বলুন', 'Tell the assistant')} subtitle={t('পিসির সহকারী পর্দা দেখে কাজ করে', 'The PC assistant sees the screen and acts')} scroll={false}>
      <View style={{ flex: 1, gap: 10 }}>
        <OfflineBanner pc={pc} />
        <FlatList
          ref={list}
          style={{ flex: 1 }}
          data={msgs}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ gap: 8, paddingBottom: 8 }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={
            <View style={{ gap: 8, paddingVertical: 12 }}>
              <Text style={{ color: pal.textSecondary, lineHeight: 21 }}>
                {t('পিসিকে যা করতে চান লিখুন বা মাইক চেপে বলুন। যেমন:', 'Write or say what the PC should do. For example:')}
              </Text>
              {EXAMPLES.map((e) => (
                <Pill key={e} tone="soft" icon="lightbulb-outline" label={e} disabled={!online || busy} onPress={() => void send(e)} />
              ))}
            </View>
          }
          renderItem={({ item }) => (
            <View style={{ alignSelf: item.who === 'me' ? 'flex-end' : 'flex-start', maxWidth: '88%', gap: 6 }}>
              <View style={{
                padding: 12, borderRadius: 16, borderWidth: 1,
                borderColor: item.who === 'err' ? 'rgba(248,113,113,0.45)' : item.who === 'me' ? ctx.emerald.border : pal.glassBorder,
                backgroundColor: item.who === 'me' ? ctx.emerald.soft : pal.glassDeep,
              }}>
                <Text style={{ color: pal.textPrimary, lineHeight: 22 }} selectable>{item.who === 'err' ? `⚠️ ${item.text}` : item.text}</Text>
              </View>
              {item.who === 'pc' ? <Pill tone="soft" icon="volume-high" label={t('শুনুন', 'Listen')} onPress={() => listen(item.text)} /> : null}
            </View>
          )}
          ListFooterComponent={
            <View style={{ gap: 8 }}>
              {busy ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }} accessibilityLiveRegion="polite">
                  <ActivityIndicator color={pal.textSecondary} />
                  <Text style={{ color: pal.textSecondary }}>{t('সহকারী পিসিতে কাজ করছে… (এক মিনিট পর্যন্ত লাগতে পারে)', 'Working on the PC… (up to a minute)')}</Text>
                </View>
              ) : null}
              {pending.length ? (
                <Text style={{ color: pal.textSecondary, marginTop: 4 }}>{t('আপনার অনুমতির অপেক্ষায়:', 'Waiting for your permission:')}</Text>
              ) : null}
              {pending.map((a) => (
                <ApprovalCard key={a.id} item={a} disabled={!online} onChanged={(m, ok) => { showSnackbar(m, ok ? 'success' : 'danger'); approvals.reload(); }} />
              ))}
            </View>
          }
        />
        {recording ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(248,113,113,0.5)', backgroundColor: pal.glassDeep }} accessibilityLiveRegion="polite">
            <Text style={{ flex: 1, color: pal.textPrimary }}>
              🔴 {t('বলুন… ', 'Speak… ')}{Math.floor(recSec ?? 0)}s / {MAX_VOICE_SEC}s
            </Text>
            <Pill tone="neutral" icon="close" label={t('বাতিল', 'Cancel')} onPress={() => void voiceStop(false)} />
            <Pill tone="primary" icon="send" label={t('পাঠান', 'Send')} onPress={() => void voiceStop(true)} />
          </View>
        ) : null}
        {dictation.listening ? (
          <VoiceDictateBar bn={bn} level={dictation.level} elapsedSec={dictation.elapsedSec} onStop={dictation.stop} onCancel={dictation.cancel} />
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, padding: 5, borderRadius: 18, borderWidth: 1, borderColor: dictation.listening ? ctx.emerald.border : pal.glassBorder, backgroundColor: pal.glassDeep }}>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            editable={!busy}
            placeholder={dictation.listening ? t('বলুন, লেখা নিজে উঠছে…', 'Speak, words appear…') : t('পিসিকে কী করতে বলবেন?', 'What should the PC do?')}
            placeholderTextColor={pal.textMuted}
            accessibilityLabel={t('সহকারীর জন্য নির্দেশ', 'Instruction for the assistant')}
            style={{ flex: 1, minHeight: 44, maxHeight: 120, paddingHorizontal: 10, paddingVertical: 10, color: pal.textPrimary, fontSize: 14, fontFamily: fonts.medium }}
          />
          <Pill tone="neutral" icon={dictation.listening ? 'close' : 'microphone-outline'} label=""
            accessibilityLabel={dictation.listening ? t('শোনা বন্ধ করুন', 'Stop listening') : t('বলুন, লেখা হয়ে যাবে', 'Dictate as text')}
            disabled={busy || recording} onPress={() => (dictation.listening ? dictation.stop() : dictation.start())} />
          <Pill tone="neutral" icon="account-voice" label=""
            accessibilityLabel={t('কণ্ঠে নির্দেশ পাঠান', 'Send a voice instruction')}
            disabled={!online || busy || recording} onPress={() => void voiceStart()} />
          <Pill tone="primary" icon="send" label="" accessibilityLabel={t('পাঠান', 'Send')} loading={busy} disabled={!online || !text.trim() || busy} onPress={() => void send()} />
        </View>
      </View>
    </Page>
  );
}
