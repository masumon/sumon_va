import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { Card, useKit } from '../src/ui/AppKit';
import { Page } from '../src/va/Page';
import { deviceMemory, isLlamaAvailable, thermalStatus } from '../modules/va-bridge';
import { PREF_ONDEVICE_ENABLED, writeBoolPref } from '../src/va/localPrefs';
import { HEAT_THERMAL_STOP, downloadProgressBn } from '../src/va/onDevice';
import { MODEL_CATALOG, findModel, modelFits, pickBestModel, sizeLabel, slowNoteBn, whyNotFitBn, type CatalogModel } from '../src/va/localLlm/catalog';
import { downloadAndInstall, removeModel, selectedModelId, setSelectedModelId, verifiedModel } from '../src/va/localLlm/installer';
import { runSelfTest } from '../src/va/localLlm/selfTest';
import { askLocal, closeModel } from '../src/va/localLlm/runtime';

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
  const { bn, colors } = useKit();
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

  useEffect(() => { void refresh(); }, [refresh]);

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
          ? (bn ? `✓ ${m.labelBn} পরীক্ষায় পাস — ফোনের বুদ্ধি যুক্ত হয়েছে` : `✓ ${m.labelEn} passed the test and is connected`)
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
        system: 'তুমি সুমন ভাইয়ের সহকারী। ছোট, ভদ্র, সহজ বাংলায় উত্তর দাও। জানা না থাকলে বানিয়ে বলবে না।',
        user: askText.trim(),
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

  return (
    <Page title={bn ? 'ফোনের নিজের সহকারী' : 'On-phone small AI'} subtitle={bn ? 'ইন্টারনেট ছাড়াও ফোনের ভেতরে চলে' : 'Runs inside the phone, even offline'} back={bn ? 'আরও' : 'More'}>
      {!llama ? (
        <Card icon="information-outline" title={bn ? 'নতুন অ্যাপ লাগবে' : 'New app needed'}>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textPrimary }}>
            {bn ? 'এই অ্যাপে ফোনের নিজের সহকারী চালানোর অংশ নেই। নতুন অ্যাপটি বসালে এখান থেকেই এক চাপে নামানো যাবে।' : 'This app version cannot run the small AI. Install the new app, then download it here with one tap.'}
          </Text>
        </Card>
      ) : null}

      <Card icon="cellphone" title={bn ? 'আপনার ফোন' : 'Your phone'}>
        <Text style={{ fontSize: 13.5, lineHeight: 21, color: colors.textPrimary }}>
          {device
            ? (bn ? `RAM: ${ramGb} GB · খালি জায়গা: ${freeGb} GB` : `RAM: ${(device.totalRam / GB).toFixed(1)} GB · Free space: ${(device.freeStorage / GB).toFixed(1)} GB`)
            : (bn ? 'ফোনের মাপ পড়া যায়নি — সবচেয়ে ছোটটা দেখানো হচ্ছে।' : 'Could not read the phone size — showing the smallest one.')}
        </Text>
      </Card>

      {installed ? (
        <Card icon="check-decagram" title={bn ? 'বসানো আছে ও চালু' : 'Installed and on'}>
          <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary }}>{bn ? installed.model.labelBn : installed.model.labelEn}</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary, marginTop: 4 }}>{bn ? installed.model.goodForBn : installed.model.goodForEn}</Text>
          <Text style={{ fontSize: 13, fontWeight: '700', marginTop: 12, color: colors.textPrimary }}>{bn ? 'চেষ্টা করে দেখুন' : 'Try it'}</Text>
          <AppTextInput
            value={askText}
            onChangeText={setAskText}
            placeholder={bn ? 'যেমন: রহিমকে ভদ্রভাবে বলো কাল মাল আসবে' : 'e.g. tell Rahim politely the goods come tomorrow'}
            multiline
            style={{ minHeight: 70, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 10, marginTop: 6, color: colors.textPrimary }}
          />
          <View style={{ marginTop: 8 }}>
            <AppButton icon="creation" label={thinking ? (bn ? 'লিখছে…' : 'Writing…') : (bn ? 'উত্তর লিখুন' : 'Write answer')} loading={thinking} disabled={!askText.trim() || thinking} onPress={() => void tryIt()} />
          </View>
          {answer ? <Text style={{ fontSize: 14, lineHeight: 22, marginTop: 10, color: colors.textPrimary }}>{answer}</Text> : null}
          <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 8 }}>
            {bn ? 'ফোনের নিজের সহকারীর লেখা শুধু খসড়া — কাউকে নিজে থেকে পাঠায় না। ইন্টারনেট না থাকলে চ্যাটের "সহকারী লেখক" এটা দিয়েই খসড়া বানাবে।' : 'The small AI only drafts — it never sends by itself. Offline, the chat "AI writer" drafts with it.'}
          </Text>
          <View style={{ marginTop: 10 }}>
            <AppButton variant="secondary" icon="trash-can-outline" label={bn ? 'মুছে জায়গা খালি করুন' : 'Remove and free space'} onPress={() => setConfirmDelete(true)} />
          </View>
        </Card>
      ) : null}

      {chosen && (!installed || installed.model.id !== chosen.id) ? (
        <Card icon="download" title={chosenId && chosenId !== best?.id ? (bn ? 'আপনার বাছাই' : 'Your choice') : (bn ? 'আপনার ফোনের জন্য সেরা' : 'Best for your phone')}>
          <Text style={{ fontSize: 15, fontWeight: '800', color: colors.textPrimary }}>{bn ? chosen.labelBn : chosen.labelEn} · {sizeLabel(chosen.exactBytes, bn)}</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary, marginTop: 4 }}>{bn ? chosen.goodForBn : chosen.goodForEn}</Text>
          <View style={{ marginTop: 10 }}>
            <AppButton
              icon="download"
              label={busy
                ? (step === 'check' ? (bn ? 'মিলিয়ে দেখছে…' : 'Checking…') : (bn ? `নামছে… ${progress}` : `Downloading… ${progress}`))
                : (bn ? 'এক চাপে নামান ও চালু করুন' : 'Download and turn on')}
              loading={busy}
              disabled={busy || !llama}
              onPress={() => void install(chosen)}
            />
          </View>
          <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 6 }}>
            {bn ? 'ওয়াই-ফাইয়ে নামানো ভালো। নামানো শেষে ফাইলটি পুরো মিলিয়ে দেখা হয়, তারপর নিজে থেকেই চালু হয়। মাঝপথে থামলে আবার চাপ দিন — নতুন করে নামবে, আগের বসানো ধরন নষ্ট হবে না।' : 'Wi-Fi is best. After download the file is fully checked, then it turns on by itself.'}
          </Text>
        </Card>
      ) : null}

      {!best ? (
        <Card icon="alert-circle-outline" title={bn ? 'এই ফোনে জায়গা বা RAM কম' : 'Not enough space or RAM'}>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textPrimary }}>
            {bn ? 'কোনো ধরনই এখন এই ফোনে ধরবে না। ফোনে কিছু জায়গা খালি করে আবার এই পাতা খুলুন।' : 'No model fits this phone right now. Free some space and open this page again.'}
          </Text>
        </Card>
      ) : null}

      <Card icon="format-list-bulleted" title={bn ? 'সব ধরন — কোনটা কীসের জন্য ভালো' : 'All models — what each is good for'}>
        {MODEL_CATALOG.map((m) => {
          const fit = modelFits(m, device);
          const isBest = best?.id === m.id;
          const isChosen = chosen?.id === m.id;
          const isInstalled = installed?.model.id === m.id;
          return (
            <View key={m.id} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border, opacity: fit.fits ? 1 : 0.6 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary }}>{bn ? m.labelBn : m.labelEn}</Text>
                <Text style={{ fontSize: 12.5, color: colors.textMuted }}>{sizeLabel(m.exactBytes, bn)}</Text>
                {isBest ? <AppBadge tone="success" label={bn ? 'সেরা মিল' : 'Best fit'} /> : null}
                {isInstalled ? <AppBadge tone="neutral" label={bn ? 'বসানো আছে' : 'Installed'} /> : null}
              </View>
              <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.textSecondary, marginTop: 2 }}>{bn ? m.goodForBn : m.goodForEn}</Text>
              {!fit.fits ? <Text style={{ fontSize: 12, color: colors.warning, marginTop: 2 }}>{whyNotFitBn(m, device)}</Text> : null}
              {bn && slowNoteBn(m, device) ? <Text style={{ fontSize: 12, color: colors.warning, marginTop: 2 }}>{slowNoteBn(m, device)}</Text> : null}
              {fit.fits && !isChosen && !isInstalled ? (
                <View style={{ marginTop: 6, alignSelf: 'flex-start' }}>
                  <AppButton variant="secondary" icon="check" label={bn ? 'এটা বেছে নিন' : 'Choose this'} disabled={busy} onPress={() => void choose(m)} />
                </View>
              ) : null}
            </View>
          );
        })}
        <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 6 }}>
          {bn ? 'একসাথে একটাই রাখা হয় — নতুনটা বসলে আগেরটা নিজে থেকে মুছে জায়গা ফেরত দেয়।' : 'Only one is kept — installing a new one removes the old one.'}
        </Text>
      </Card>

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
