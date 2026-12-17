import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { useAppActive } from '../src/va/hooks';
import { num } from '../src/va/bd';
import { getStatus, isFcmWakeAvailable, openAppSettings, openAutostartSettings, openBatterySettings, openBatteryUsageSettings, openVivoBackgroundPowerSettings, setFcmWake } from '../modules/va-bridge';
import { PREF_FCM_WAKE, PREF_VIVO_DONE, readBoolPref, readPref, writeBoolPref, writePref } from '../src/va/localPrefs';
import { VIVO_STEPS, fcmNoteBn, vivoStepDone, type VivoStepKey } from '../src/va/vivoSetup';

/**
 * Phase 10 — Vivo সেটআপ চেকলিস্ট: ফোন ২–৩ দিন না খুলে চলতে Vivo-র ব্যাটারি-সেভারকে
 * হারাতে হয় — কোড দিয়ে হয় না, মালিকের হাতের কাজ। ধাপে ধাপে সহজ বাংলা, যেখানে
 * সিস্টেম সেটিংস খোলা যায় সেখানে "খুলুন" বোতাম। জোর করে কিছু চাওয়া হয় না।
 */
export default function VivoSetupScreen() {
  const { bn, colors, pal } = useKit();
  const db = useSQLiteContext();
  const { showSnackbar } = useAppFeedback();
  const [doneManual, setDoneManual] = useState<VivoStepKey[]>([]);
  const [fcmOn, setFcmOn] = useState(false);
  const appActive = useAppActive();
  // Setup পাতার মতো ২ সেকেন্ডে একবার অবস্থা আবার পড়া হয় — সেটিংস থেকে ফিরে
  // এলে যাচাই-করা ধাপের টিক (ব্যাটারি-ছাড়) সাথে সাথে ঠিক দেখায়।
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!appActive) return undefined;
    const id = setInterval(() => setTick((t) => t + 1), 2000);
    return () => clearInterval(id);
  }, [appActive]);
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
      showSnackbar(bn ? 'এটা এখনো বসানো হয়নি — এই সুইচ এখন কিছু করবে না' : 'This is not set up yet — the switch does nothing for now', 'info');
      return;
    }
    const applied = setFcmWake(on);
    if (on && !applied) {
      showSnackbar(bn ? 'চালু করা যায়নি — এটা এখনো বসানো হয়নি' : 'Could not turn it on — it is not set up yet', 'danger');
      return;
    }
    setFcmOn(on);
    await writeBoolPref(db, PREF_FCM_WAKE, on);
    showSnackbar(on ? (bn ? 'সহকারীর কাছ থেকে জাগানো চালু হয়েছে' : 'Wake from the assistant system enabled') : (bn ? 'সহকারীর কাছ থেকে জাগানো বন্ধ হয়েছে' : 'Wake from the assistant system disabled'), 'success');
  };

  const doneCount = VIVO_STEPS.filter((s) => {
    const auto = vivoStepDone(s.key, bridge);
    return auto === true || (auto === null && doneManual.includes(s.key));
  }).length;
  // হাতে টিক দেওয়া ধাপ যাচাই হয়নি — সেটা যাচাই-করা টিকের মতো দেখানো যাবে না।
  // (৪টি ধাপ ফোন যাচাই করতেই পারে না, তাই "সব প্রস্তুত" শুধু তখনই যখন হাতে টিক
  // দেওয়ার কিছুই বাকি নেই — আর যাচাই-হয়নি সংখ্যাটা ব্যাজেই লেখা থাকে।)
  const manualDoneCount = VIVO_STEPS.filter((s) => vivoStepDone(s.key, bridge) === null && doneManual.includes(s.key)).length;
  const allDone = doneCount === VIVO_STEPS.length;
  const allVerified = allDone && manualDoneCount === 0;

  return (
    <Page title={bn ? 'ফোনের সাজানো (Vivo)' : 'Phone setup (Vivo)'} subtitle={bn ? 'অ্যাপ যাতে বন্ধ না হয়' : 'So the app keeps running'} back={bn ? 'আরও' : 'More'}>
      <Hero icon="cellphone-cog" eyebrow={bn ? 'ফোনের সাজানো' : 'Phone setup'} title={bn ? 'একবার করে নিলেই হবে' : 'Do it once'} subtitle={bn ? 'কী করবেন: নিচের ধাপগুলো একটা একটা করে শেষ করুন, তাহলে অ্যাপ না খুললেও সহকারী চলতে থাকবে।' : 'Finish the steps below one by one, and the assistant keeps working even if you do not open the app.'} />
      <Card title={bn ? `হয়েছে ${num(doneCount, bn)}টি / মোট ${num(VIVO_STEPS.length, bn)}টি` : `${doneCount} of ${VIVO_STEPS.length} done`}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <View style={{ flex: 1, height: 8, borderRadius: 999, backgroundColor: pal.glass, overflow: 'hidden' }}>
            <View style={{ width: `${Math.round((doneCount / VIVO_STEPS.length) * 100)}%`, height: '100%', borderRadius: 999, backgroundColor: allVerified ? colors.success : colors.primary }} />
          </View>
          <AppBadge tone={allVerified ? 'success' : 'warning'} label={allVerified ? (bn ? 'সব প্রস্তুত' : 'All ready') : allDone ? (bn ? `সব টিক · ${num(manualDoneCount, bn)}টি যাচাই হয়নি` : `All ticked · ${manualDoneCount} unverified`) : (bn ? `আর ${num(VIVO_STEPS.length - doneCount, bn)}টি বাকি` : `${VIVO_STEPS.length - doneCount} left`)} />
        </View>
        {allDone && !allVerified ? (
          <Text style={{ marginBottom: 8, fontSize: 12.5, lineHeight: 18, color: colors.warning }}>
            {bn ? 'হাতে টিক দেওয়া ধাপগুলো ফোন নিজে যাচাই করতে পারে না — সেটিংসে গিয়ে একবার দেখে নিন, সত্যিই চালু আছে কি না।' : 'Steps you ticked by hand cannot be checked by the phone — check once in Settings that they are really on.'}
          </Text>
        ) : null}
        <Text style={{ lineHeight: 22, color: colors.textPrimary }}>
          {bn ? 'Vivo ফোন ব্যাটারি বাঁচাতে পেছনে চলা অ্যাপ বন্ধ করে দেয়। নিচের ধাপগুলো করে নিলে ২–৩ দিন অ্যাপ না খুললেও WhatsApp আর SMS চলবে।' : 'Vivo phones kill background apps to save battery. Do these steps once and WhatsApp (assistant path) and SMS keep working for 2–3 days without opening the app.'}
        </Text>
        <Text style={{ marginTop: 6, fontSize: 12.5, color: colors.textMuted }}>
          {bn ? `পেছনে চলা সংযোগ: ${bridge.serviceAlive ? 'চলছে' : 'এখন বন্ধ আছে'}` : `Updating service: ${bridge.serviceAlive ? 'running' : 'stopped — open the app to start updating again'}`}
        </Text>
      </Card>
      {VIVO_STEPS.map((s) => {
        const auto = vivoStepDone(s.key, bridge);
        const done = auto === true || (auto === null && doneManual.includes(s.key));
        return (
          <Card fold key={s.key} icon={done ? 'check-circle-outline' : 'circle-outline'} title={s.titleBn}>
            {s.howBn.map((h, i) => (
              <Text key={i} style={{ fontSize: 13.5, lineHeight: 21, color: colors.textPrimary }}>• {h}</Text>
            ))}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              {s.open === 'vivoPower' ? (
                <AppButton variant="secondary" icon="battery-charging" label={bn ? 'Vivo-র ব্যাটারি পাতা খুলুন' : 'Open Vivo battery page'} onPress={() => {
                  if (!openVivoBackgroundPowerSettings()) showSnackbar(bn ? 'Vivo-র সঠিক পাতা সরাসরি খোলা যায়নি — ব্যাটারি ব্যবহারের পাতা খুলেছে, সেখান থেকে ফিরে সেটিংস → ব্যাটারি → Background power consumption management খুঁজুন' : 'The exact Vivo page could not be opened directly — the battery usage page opened instead', 'info');
                }} />
              ) : s.open === 'autostart' ? (
                <AppButton variant="secondary" icon="cog-outline" label={bn ? 'নিজে চালু হওয়ার পাতা খুলুন' : 'Open autostart page'} onPress={() => {
                  if (!openAutostartSettings()) showSnackbar(bn ? 'নিজে চালু হওয়ার পাতা সরাসরি খোলা যায়নি — অ্যাপের তথ্য খুলেছে, সেখান থেকে ফিরে সেটিংসে “Autostart” খুঁজুন' : 'The autostart page could not be opened directly — app info opened instead', 'info');
                }} />
              ) : s.open === 'batteryUsage' ? (
                <AppButton variant="secondary" icon="battery-charging" label={bn ? 'ব্যাটারি ব্যবহার খুলুন' : 'Open battery usage'} onPress={() => { if (!openBatteryUsageSettings()) showSnackbar(bn ? 'ব্যাটারি ব্যবহারের পাতা খোলা যায়নি' : 'Could not open the battery usage page', 'danger'); }} />
              ) : s.open === 'battery' ? (
                <AppButton variant="secondary" icon="battery-charging" label={bn ? 'ব্যাটারি-ছাড় চান' : 'Request battery exemption'} onPress={() => { if (!openBatterySettings()) showSnackbar(bn ? 'ব্যাটারি-ছাড়ের পাতা খোলা যায়নি' : 'Could not open the battery exemption page', 'danger'); }} />
              ) : s.open === 'app' ? (
                <AppButton variant="secondary" icon="cog-outline" label={bn ? 'অ্যাপের তথ্য খুলুন' : 'Open app info'} onPress={() => { if (!openAppSettings()) showSnackbar(bn ? 'অ্যাপের তথ্যের পাতা খোলা যায়নি' : 'Could not open app info', 'danger'); }} />
              ) : null}
              {auto === null ? (
                <AppButton variant={done ? 'secondary' : 'primary'} label={done ? (bn ? 'করেছি' : 'Done') : (bn ? 'করেছি, টিক দিন' : 'Mark done')} onPress={() => toggleManual(s.key, !done)} />
              ) : (
                <Text style={{ alignSelf: 'center', fontSize: 13, fontWeight: '700', color: done ? colors.success : colors.warning }}>
                  {done ? s.doneLabelBn : (bn ? 'এখনো ছাড় পাওয়া যায়নি — বোতামে খুলে করুন' : 'Not exempt yet — open with the button')}
                </Text>
              )}
            </View>
            {auto === null && done ? (
              <Text style={{ marginTop: 6, fontSize: 12.5, color: colors.textMuted }}>{bn ? 'আপনি টিক দিয়েছেন — ফোন এটা যাচাই করতে পারে না।' : 'Ticked by you — the phone cannot verify this.'}</Text>
            ) : null}
          </Card>
        );
      })}
      <Card fold icon="bell-ring-outline" title={bn ? 'সহকারীর কাছ থেকে ফোন জাগানো' : 'Wake the phone from the assistant system'}>
        {firebaseHere ? (
          <ToggleRow
            label={bn ? 'সহকারীর কাছ থেকে জাগানো চালু' : 'Wake from the assistant system'}
            hint={fcmNoteBn({ switchOn: fcmOn, firebaseConfigured: firebaseHere })}
            value={fcmOn}
            onChange={(v) => void toggleFcm(v)}
          />
        ) : (
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textSecondary }}>
            {bn ? 'শীঘ্রই আসছে — জাগানোর চাবি যুক্ত হলে এখান থেকে চালু করা যাবে। ততদিন ওপরের ব্যাটারি ছাড়গুলো চালু রাখলেই অ্যাপ ঠিকমতো চলবে।' : 'Coming soon — once wake-up keys are added, you can turn this on here.'}
          </Text>
        )}
      </Card>
    </Page>
  );
}
