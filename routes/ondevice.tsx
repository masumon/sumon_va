import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { useKit } from '../src/ui/AppKit';
import { fonts } from '../src/theme';
import { GlassInput, Pill, RoundIcon, Section, Tag, useKitColors } from '../src/va/ui/Kit';
import { Page } from '../src/va/Page';
import { deviceMemory, isLlamaAvailable, thermalStatus } from '../modules/va-bridge';
import { PREF_ONDEVICE_ENABLED, writeBoolPref } from '../src/va/localPrefs';
import { HEAT_THERMAL_STOP, downloadProgressBn } from '../src/va/onDevice';
import { MODEL_CATALOG, findModel, modelFits, pickBestModel, sizeLabel, slowNoteBn, whyNotFitBn, type CatalogModel } from '../src/va/localLlm/catalog';
import { downloadAndInstall, removeModel, selectedModelId, setSelectedModelId, verifiedModel } from '../src/va/localLlm/installer';
import { runSelfTest } from '../src/va/localLlm/selfTest';
import { askLocal, closeModel } from '../src/va/localLlm/runtime';
import { OWNER_EXAMPLES, frameTryText, ownerSystemWithDate } from '../src/va/localLlm/prompts';

const GB = 1024 * 1024 * 1024;
const bnNum = (s: string) => s.replace(/[0-9]/g, (c) => '০১২৩৪৫৬৭৮৯'[Number(c)] ?? c);

/** ইনস্টলের ব্যর্থতার কারণ — সহজ বাংলায়, কোনো কারিগরি শব্দ ছাড়া। */
function installFailBn(code: string): string {
  if (code === 'size-mismatch' || code === 'file-missing') return 'পুরো ফাইল নামেনি — ইন্টারনেট দেখে আবার চাপুন।';
  if (code === 'sha256-mismatch' || code === 'gguf-invalid' || code === 'hash-invalid') return 'নামানো ফাইলটি ঠিক নেই, তাই বসানো হয়নি — আবার চাপুন।';
  if (code === 'hash-failed' || code === 'read-failed') return 'ফাইলটি মিলিয়ে দেখা যায়নি — ফোন আবার চালু করে চেষ্টা করুন।';
  return 'বসানো যায়নি — আবার চেষ্টা করুন।';
}

export default function OnDeviceScreen() {
  const { bn } = useKit();
  const k = useKitColors();
  const { pal, ctx } = k;
  const db = useSQLiteContext();
  const { showSnackbar } = useAppFeedback();
  const device = useMemo(() => deviceMemory(), []);
  const llama = isLlamaAvailable();
  const best = useMemo(() => pickBestModel(device), [device]);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [installed, setInstalled] = useState<{ model: CatalogModel; uri: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [step, setStep] = useState<'idle' | 'download' | 'check'>('idle');
  const [askText, setAskText] = useState('');
  const [answer, setAnswer] = useState('');
  const [thinking, setThinking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const refresh = useCallback(async () => {
    const [sel, ver] = await Promise.all([selectedModelId(db).catch(() => null), verifiedModel(db).catch(() => null)]);
    setInstalled(ver);
    setChosenId(ver?.model.id ?? (findModel(sel) ? sel : null));
  }, [db]);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  const chosen = findModel(chosenId) ?? best;

  const install = async (m: CatalogModel) => {
    if (busy) return;
    if (!modelFits(m, device).fits) {
      showSnackbar(whyNotFitBn(m, device) ?? '', 'danger');
      return;
    }
    setBusy(true);
    setStep('download');
    setProgress('');
    try {
      await closeModel();
      const res = await downloadAndInstall(db, m, ({ written, total }) => setProgress(downloadProgressBn(written, total)));
      setStep('check');
      if (res.ok) {
        // Real test on the phone first: connected automatically only when it truly answers right.
        setProgress(bn ? 'সত্যি কাজ করে কি না পরীক্ষা হচ্ছে…' : 'Testing that it really answers…');
        const t = await runSelfTest(db);
        showSnackbar(t.ok
          ? (bn ? `${m.labelBn} পরীক্ষায় পাস — ফোনের বুদ্ধি যুক্ত হয়েছে` : `${m.labelEn} passed the test and is connected`)
          : (bn ? `${t.whyBn}। আবার নামিয়ে দেখুন।` : 'The phone brain did not pass the test, so it was not connected.'), t.ok ? 'success' : 'danger');
      } else {
        showSnackbar(installFailBn(res.code), 'danger');
      }
    } catch {
      showSnackbar(bn ? 'নামানো যায়নি — ইন্টারনেট দেখে আবার চাপুন। আগের বসানো ধরন যেমন ছিল তেমনই আছে।' : 'Download failed — check internet and tap again.', 'danger');
    } finally {
      setBusy(false);
      setStep('idle');
      setProgress('');
      await refresh();
    }
  };

  const choose = async (m: CatalogModel) => {
    setChosenId(m.id);
    await setSelectedModelId(db, m.id);
  };

  const tryIt = async () => {
    if (!installed || !askText.trim() || thinking) return;
    if (thermalStatus() >= HEAT_THERMAL_STOP) {
      showSnackbar(bn ? 'ফোন গরম — একটু ঠান্ডা হলে আবার চেষ্টা করুন।' : 'Phone is hot — try again when it cools.', 'info');
      return;
    }
    setThinking(true);
    setAnswer('');
    const started = Date.now();
    try {
      const text = await askLocal(installed.model, installed.uri, device?.cores ?? 4, {
        // the same instructions + examples the real chat draft uses, plus today's date so date questions work offline too
        system: ownerSystemWithDate(), examples: OWNER_EXAMPLES, temperature: 0.3, user: frameTryText(askText),
      });
      const secs = Math.max(1, Math.round((Date.now() - started) / 1000));
      const took = bn ? `\n\n(সময় লেগেছে ${bnNum(String(secs))} সেকেন্ড)` : `\n\n(took ${secs} s)`;
      setAnswer((text || (bn ? '(কোনো উত্তর আসেনি — আবার চেষ্টা করুন)' : '(no answer — try again)')) + took);
    } catch {
      setAnswer(bn ? 'ফোনের নিজের সহকারী এই মুহূর্তে উত্তর দিতে পারেনি — আবার চেষ্টা করুন।' : 'The small AI could not answer right now — try again.');
    } finally {
      setThinking(false);
    }
  };

  const doDelete = async () => {
    setConfirmDelete(false);
    await closeModel();
    await removeModel(db);
    await writeBoolPref(db, PREF_ONDEVICE_ENABLED, false);
    showSnackbar(bn ? 'ফোনের নিজের সহকারী মুছে জায়গা খালি করা হয়েছে' : 'Small AI removed', 'success');
    await refresh();
  };

  const ramGb = device ? bnNum((device.totalRam / GB).toFixed(1)) : null;
  const freeGb = device ? bnNum((device.freeStorage / GB).toFixed(1)) : null;
  const ink = { color: pal.textPrimary };
  const sub2 = { color: pal.textSecondary };
  const muted = { color: pal.textMuted };

  return (
    <Page title={bn ? 'ফোনের নিজের সহকারী' : 'On-phone small AI'} subtitle={bn ? 'ইন্টারনেট ছাড়াও ফোনের ভেতরে চলে' : 'Runs inside the phone, even offline'} back={bn ? 'আরও' : 'More'}>
      <View style={{ gap: 12 }}>
        {!llama ? (
          <Section tone="gold" icon="information-outline" title={bn ? 'নতুন অ্যাপ লাগবে' : 'New app needed'}
            hint={bn ? 'এই অ্যাপে ফোনের নিজের সহকারী চালানোর অংশ নেই। নতুন অ্যাপটি বসালে এখান থেকেই এক চাপে নামানো যাবে।' : 'This app version cannot run the small AI. Install the new app, then download it here with one tap.'} />
        ) : null}

        <View style={st.statRow}>
          {[
            { icon: 'memory' as const, label: bn ? 'মেমোরি' : 'Memory', value: device ? `${ramGb} GB` : '—', tone: 'ocean' as const },
            { icon: 'harddisk' as const, label: bn ? 'খালি জায়গা' : 'Free space', value: device ? `${freeGb} GB` : '—', tone: 'emerald' as const },
            { icon: installed ? 'check-decagram' as const : 'download-circle-outline' as const, label: bn ? 'অবস্থা' : 'State', value: installed ? (bn ? 'চালু' : 'On') : (bn ? 'বসানো নেই' : 'Not set'), tone: installed ? 'emerald' as const : 'gold' as const },
          ].map((t) => (
            <View key={t.label} style={[st.stat, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
              <View style={[st.statIcon, { backgroundColor: ctx[t.tone].soft, borderColor: ctx[t.tone].border }]}>
                <MaterialCommunityIcons name={t.icon} size={19} color={ctx[t.tone].base} />
              </View>
              <Text style={[st.statValue, ink]} numberOfLines={1}>{t.value}</Text>
              <Text style={[st.statLabel, muted]} numberOfLines={1}>{t.label}</Text>
            </View>
          ))}
        </View>
        {!device ? <Text style={[st.note, muted]}>{bn ? 'ফোনের মাপ পড়া যায়নি — সবচেয়ে ছোটটা দেখানো হচ্ছে।' : 'Could not read the phone size — showing the smallest one.'}</Text> : null}

        {installed ? (
          <Section tone="emerald" icon="check-decagram" title={bn ? 'বসানো আছে ও চালু' : 'Installed and on'}>
            <View style={st.rowHead}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[st.name, ink]}>{bn ? installed.model.labelBn : installed.model.labelEn}</Text>
                <Text style={[st.body, sub2]}>{bn ? installed.model.goodForBn : installed.model.goodForEn}</Text>
              </View>
              <RoundIcon icon="trash-can-outline" tone="danger" size={40} accessibilityLabel={bn ? 'মুছে জায়গা খালি করুন' : 'Remove and free space'} onPress={() => setConfirmDelete(true)} />
            </View>
            <View style={[st.divider, { backgroundColor: pal.glassBorder }]} />
            <View style={st.rowHead}>
              <MaterialCommunityIcons name="creation" size={18} color={ctx.gold.base} />
              <Text style={[st.label, ink]}>{bn ? 'চেষ্টা করে দেখুন' : 'Try it'}</Text>
            </View>
            <GlassInput value={askText} onChangeText={setAskText} multiline
              placeholder={bn ? 'যেমন: রহিমকে ভদ্রভাবে বলো কাল মাল আসবে' : 'e.g. tell Rahim politely the goods come tomorrow'} />
            <Pill tone="primary" icon="creation" label={thinking ? (bn ? 'লিখছে…' : 'Writing…') : (bn ? 'উত্তর লিখুন' : 'Write answer')}
              loading={thinking} disabled={!askText.trim() || thinking} onPress={() => void tryIt()} />
            {answer ? (
              <View style={[st.answer, { backgroundColor: ctx.gold.soft, borderColor: ctx.gold.border }]}>
                <Text style={[st.answerText, ink]}>{answer}</Text>
              </View>
            ) : null}
            <View style={st.rowHead}>
              <MaterialCommunityIcons name="shield-check-outline" size={15} color={pal.textMuted} />
              <Text style={[st.note, muted, { flex: 1 }]}>
                {bn ? 'এর লেখা শুধু খসড়া — কাউকে নিজে থেকে পাঠায় না। ইন্টারনেট না থাকলে চ্যাটের "লিখে দিক" এটা দিয়েই খসড়া বানাবে।' : 'The small AI only drafts — it never sends by itself. Offline, the chat writer drafts with it.'}
              </Text>
            </View>
          </Section>
        ) : null}

        {chosen && (!installed || installed.model.id !== chosen.id) ? (
          <Section tone="gold" icon="download" title={chosenId && chosenId !== best?.id ? (bn ? 'আপনার বাছাই' : 'Your choice') : (bn ? 'আপনার ফোনের জন্য সেরা' : 'Best for your phone')}>
            <View style={st.rowHead}>
              <Text style={[st.name, ink, { flex: 1 }]}>{bn ? chosen.labelBn : chosen.labelEn}</Text>
              <Tag icon="weight" label={sizeLabel(chosen.exactBytes, bn)} tone="gold" />
            </View>
            <Text style={[st.body, sub2]}>{bn ? chosen.goodForBn : chosen.goodForEn}</Text>
            <Pill tone="gold" icon="download"
              label={busy
                ? (step === 'check' ? (bn ? 'মিলিয়ে দেখছে…' : 'Checking…') : (bn ? `নামছে… ${progress}` : `Downloading… ${progress}`))
                : (bn ? 'এক চাপে নামান ও চালু করুন' : 'Download and turn on')}
              loading={busy} disabled={busy || !llama} onPress={() => void install(chosen)} />
            <View style={st.rowHead}>
              <MaterialCommunityIcons name="wifi" size={15} color={pal.textMuted} />
              <Text style={[st.note, muted, { flex: 1 }]}>
                {bn ? 'ওয়াই-ফাইয়ে নামানো ভালো। নামানো শেষে পুরো মিলিয়ে দেখা হয়, তারপর সত্যি পরীক্ষা হয় — পাস করলেই নিজে থেকে চালু হয়। মাঝপথে থামলে আবার চাপ দিন।' : 'Wi-Fi is best. After download it is checked and tested, then it turns on by itself.'}
              </Text>
            </View>
          </Section>
        ) : null}

        {!best ? (
          <Section tone="danger" icon="alert-circle-outline" title={bn ? 'এই ফোনে জায়গা বা মেমোরি কম' : 'Not enough space or memory'}
            hint={bn ? 'কোনো ধরনই এখন এই ফোনে ধরবে না। ফোনে কিছু জায়গা খালি করে আবার এই পাতা খুলুন।' : 'No model fits this phone right now. Free some space and open this page again.'} />
        ) : null}

        <Section fold icon="format-list-bulleted" title={bn ? 'সব ধরন — কোনটা কীসের জন্য ভালো' : 'All models — what each is good for'}
          hint={bn ? 'একসাথে একটাই রাখা হয় — নতুনটা বসলে আগেরটা নিজে থেকে মুছে জায়গা ফেরত দেয়।' : 'Only one is kept — installing a new one removes the old one.'}>
          {MODEL_CATALOG.map((m) => {
            const fit = modelFits(m, device);
            const isBest = best?.id === m.id;
            const isChosen = chosen?.id === m.id;
            const isInstalled = installed?.model.id === m.id;
            const slow = bn ? slowNoteBn(m, device) : null;
            return (
              <View key={m.id} style={[st.model, { borderColor: isChosen ? ctx.emerald.border : pal.glassBorder, backgroundColor: isChosen ? ctx.emerald.soft : pal.glass, opacity: fit.fits ? 1 : 0.6 }]}>
                <View style={st.rowHead}>
                  <View style={[st.modelIcon, { backgroundColor: ctx.ocean.soft, borderColor: ctx.ocean.border }]}>
                    <MaterialCommunityIcons name={isInstalled ? 'check-decagram' : 'brain'} size={18} color={isInstalled ? ctx.emerald.base : ctx.ocean.base} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[st.label, ink]}>{bn ? m.labelBn : m.labelEn}</Text>
                    <Text style={[st.note, muted]}>{sizeLabel(m.exactBytes, bn)}</Text>
                  </View>
                  {fit.fits && !isChosen && !isInstalled ? (
                    <RoundIcon icon="check" tone="soft" size={38} disabled={busy} accessibilityLabel={bn ? 'এটা বেছে নিন' : 'Choose this'} onPress={() => void choose(m)} />
                  ) : null}
                </View>
                {isBest || isInstalled ? (
                  <View style={st.chips}>
                    {isBest ? <Tag icon="star" label={bn ? 'সেরা মিল' : 'Best fit'} tone="emerald" /> : null}
                    {isInstalled ? <Tag icon="check" label={bn ? 'বসানো আছে' : 'Installed'} tone="ocean" /> : null}
                  </View>
                ) : null}
                <Text style={[st.body, sub2]}>{bn ? m.goodForBn : m.goodForEn}</Text>
                {!fit.fits ? <Text style={[st.note, { color: ctx.gold.base }]}>{whyNotFitBn(m, device)}</Text> : null}
                {slow ? <Text style={[st.note, { color: ctx.gold.base }]}>{slow}</Text> : null}
              </View>
            );
          })}
        </Section>
      </View>

      <AppConfirmDialog
        visible={confirmDelete}
        danger
        icon="trash-can-outline"
        title={bn ? 'ফোনের নিজের সহকারী মুছবেন?' : 'Remove the small AI?'}
        description={bn ? 'পরে আবার এক চাপে নামানো যাবে।' : 'You can download it again later with one tap.'}
        cancelLabel={bn ? 'না' : 'No'}
        confirmLabel={bn ? 'মুছুন' : 'Remove'}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void doDelete()}
      />
    </Page>
  );
}

const st = StyleSheet.create({
  statRow: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 18, borderWidth: 1 },
  statIcon: { width: 38, height: 38, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 15, lineHeight: 21, fontFamily: fonts.displayBold },
  statLabel: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 15.5, lineHeight: 22, fontFamily: fonts.displayBold },
  label: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  body: { fontSize: 13, lineHeight: 20, fontFamily: fonts.regular },
  note: { fontSize: 12, lineHeight: 18, fontFamily: fonts.medium },
  divider: { height: 1, marginVertical: 2 },
  answer: { borderRadius: 14, borderWidth: 1, padding: 12 },
  answerText: { fontSize: 14, lineHeight: 22, fontFamily: fonts.regular },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  model: { borderRadius: 16, borderWidth: 1, padding: 12, gap: 6 },
  modelIcon: { width: 36, height: 36, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
