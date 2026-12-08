import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { num } from '../src/va/bd';
import { getStatus, isFcmWakeAvailable, openAppSettings, openBatterySettings, setFcmWake } from '../modules/va-bridge';
import { PREF_FCM_WAKE, PREF_VIVO_DONE, readBoolPref, readPref, writeBoolPref, writePref } from '../src/va/localPrefs';
import { VIVO_STEPS, fcmNoteBn, vivoStepDone, type VivoStepKey } from '../src/va/vivoSetup';

/**
 * Phase 10 — Vivo সেটআপ চেকলিস্ট: ফোন ২–৩ দিন না খুলে চলতে Vivo-র ব্যাটারি-সেভারকে
 * হারাতে হয় — কোড দিয়ে হয় না, মালিকের হাতের কাজ। ধাপে ধাপে সহজ বাংলা, যেখানে
 * সিস্টেম সেটিংস খোলা যায় সেখানে "খুলুন" বোতাম। জোর করে কিছু চাওয়া হয় না।
 */
export default function VivoSetupScreen() {
  const { bn, colors } = useKit();
  const db = useSQLiteContext();
  const { showSnackbar } = useAppFeedback();
  const [doneManual, setDoneManual] = useState<VivoStepKey[]>([]);
  const [fcmOn, setFcmOn] = useState(false);
  const bridge = getStatus();
  const firebaseHere = isFcmWakeAvailable();

  useEffect(() => {
    let alive = true;
    void readPref(db, PREF_VIVO_DONE).then((v) => {
      if (!alive || !v) return;
      try {
        const arr = JSON.parse(v) as unknown;
        if (Array.isArray(arr)) setDoneManual(arr.filter((x): x is VivoStepKey => typeof x === 'string'));
      } catch { /* ignore */ }
    }).catch(() => {});
    void readBoolPref(db, PREF_FCM_WAKE, false).then((v) => { if (alive) setFcmOn(v); }).catch(() => {});
    return () => { alive = false; };
  }, [db]);

  const toggleManual = (key: VivoStepKey, on: boolean) => {
    const next = on ? [...new Set([...doneManual, key])] : doneManual.filter((k) => k !== key);
    setDoneManual(next);
    void writePref(db, PREF_VIVO_DONE, JSON.stringify(next)).catch(() => {});
  };

  const toggleFcm = async (on: boolean) => {
    if (on && !firebaseHere) {
      showSnackbar(bn ? 'Firebase এখনো বসানো হয়নি — এই সুইচ এখন কিছু করবে না' : 'Firebase is not set up yet — this switch does nothing for now', 'info');
      return;
    }
    const applied = setFcmWake(on);
    if (on && !applied) {
      showSnackbar(bn ? 'চালু করা যায়নি — Firebase এখনো বসানো হয়নি' : 'Could not enable — Firebase is not set up yet', 'danger');
      return;
    }
    setFcmOn(on);
    await writeBoolPref(db, PREF_FCM_WAKE, on);
    showSnackbar(on ? (bn ? 'FCM জাগানো চালু হয়েছে' : 'FCM wake enabled') : (bn ? 'FCM জাগানো বন্ধ হয়েছে' : 'FCM wake disabled'), 'success');
  };

  const doneCount = VIVO_STEPS.filter((s) => {
    const auto = vivoStepDone(s.key, bridge);
    return auto === true || (auto === null && doneManual.includes(s.key));
  }).length;

  return (
    <Page title={bn ? 'ফোন ২–৩ দিন চলবে যেভাবে' : 'Keep the phone running 2–3 days'} subtitle={bn ? 'Vivo সেটিংস — একবার করে নিলেই হয়' : 'Vivo settings — once is enough'}>
      <Card title={bn ? `হয়েছে ${num(doneCount, bn)}টি / মোট ${num(VIVO_STEPS.length, bn)}টি` : `${doneCount} of ${VIVO_STEPS.length} done`}>
        <Text style={{ lineHeight: 22, color: colors.textPrimary }}>
          {bn ? 'Vivo ফোন ব্যাটারি বাঁচাতে সহকারীকে পেছনে মেরে ফেলে। নিচের ধাপগুলো করে নিলে ২–৩ দিন অ্যাপ না খুললেও WhatsApp (সার্ভার-পথে) আর SMS চলবে।' : 'Vivo phones kill background apps to save battery. Do these steps once and WhatsApp (server path) and SMS keep working for 2–3 days without opening the app.'}
        </Text>
        <Text style={{ marginTop: 6, fontSize: 12.5, color: colors.textMuted }}>
          {bn ? `সিঙ্ক সার্ভিস: ${bridge.serviceAlive ? 'চলছে ✓' : 'এখন বন্ধ — অ্যাপ খুলে সিঙ্ক চালু করুন'}` : `Sync service: ${bridge.serviceAlive ? 'running ✓' : 'stopped — open the app to restart sync'}`}
        </Text>
      </Card>
      {VIVO_STEPS.map((s) => {
        const auto = vivoStepDone(s.key, bridge);
        const done = auto === true || (auto === null && doneManual.includes(s.key));
        return (
          <Card key={s.key} title={`${done ? '✓ ' : ''}${s.titleBn}`}>
            {s.howBn.map((h, i) => (
              <Text key={i} style={{ fontSize: 13.5, lineHeight: 21, color: colors.textPrimary }}>• {h}</Text>
            ))}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              {s.open === 'battery' ? (
                <AppButton variant="secondary" icon="battery-charging" label={bn ? 'ব্যাটারি সেটিংস খুলুন' : 'Open battery settings'} onPress={() => { openBatterySettings(); }} />
              ) : s.open === 'app' ? (
                <AppButton variant="secondary" icon="cog-outline" label={bn ? 'অ্যাপের তথ্য খুলুন' : 'Open app info'} onPress={() => { openAppSettings(); }} />
              ) : null}
              {auto === null ? (
                <AppButton variant={done ? 'secondary' : 'primary'} label={done ? (bn ? '✓ করেছি' : '✓ Done') : (bn ? 'করেছি, টিক দিন' : 'Mark done')} onPress={() => toggleManual(s.key, !done)} />
              ) : (
                <Text style={{ alignSelf: 'center', fontSize: 13, fontWeight: '700', color: done ? colors.success : colors.warning }}>
                  {done ? s.doneLabelBn : (bn ? 'এখনো ছাড় পাওয়া যায়নি — বোতামে খুলে করুন' : 'Not exempt yet — open with the button')}
                </Text>
              )}
            </View>
          </Card>
        );
      })}
      <Card title={bn ? 'সার্ভার থেকে ফোন জাগানো (FCM)' : 'Wake the phone from the server (FCM)'}>
        <ToggleRow
          label={bn ? 'FCM দিয়ে জাগানো' : 'Wake via FCM'}
          hint={fcmNoteBn({ switchOn: fcmOn, firebaseConfigured: firebaseHere })}
          value={fcmOn}
          onChange={(v) => void toggleFcm(v)}
        />
        {!firebaseHere ? (
          <Text style={{ fontSize: 12.5, color: colors.textMuted, marginTop: 6 }}>
            {bn ? 'বসাতে লাগবে: Firebase প্রজেক্ট + google-services.json + সার্ভারে FCM চাবি। এটা ফোনে বসানোর কাজ নয় — কম্পিউটারে করতে হবে।' : 'Needs: a Firebase project + google-services.json + the FCM key on the server. That is computer work, not phone work.'}
          </Text>
        ) : null}
      </Card>
    </Page>
  );
}
