import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { ContextBadge, HeroBento, NocturneSwitch } from '../src/ui/nocturne/NocturnePrimitives';
import { Pill, Section, useKitColors } from '../src/va/ui/Kit';
import { fonts } from '../src/theme';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { useAppActive } from '../src/va/hooks';
import { num } from '../src/va/bd';
import { getStatus, isFcmWakeAvailable, openAppSettings, openAutostartSettings, openBatterySettings, openBatteryUsageSettings, openVivoBackgroundPowerSettings, setFcmWake } from '../modules/va-bridge';
import { PREF_FCM_WAKE, PREF_VIVO_DONE, readBoolPref, readPref, writeBoolPref, writePref } from '../src/va/localPrefs';
import { VIVO_STEPS, fcmNoteBn, vivoStepDone, type VivoStepKey } from '../src/va/vivoSetup';

/**
 * Vivo সেটআপ চেকলিস্ট (Nocturne Kit): ফোন ২–৩ দিন না খুলে চলতে Vivo-র ব্যাটারি-সেভার
 * ঠিক করার সহজ বাংলা গাইড + Firebase Push Wake সুইচ।
 */
export default function VivoSetupScreen() {
  const { bn } = useKit();
  const { pal, ctx } = useKitColors();
  const db = useSQLiteContext();
  const { showSnackbar } = useAppFeedback();
  const [doneManual, setDoneManual] = useState<VivoStepKey[]>([]);
  const [fcmOn, setFcmOn] = useState(false);
  const appActive = useAppActive();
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
      showSnackbar(bn ? 'এটা এখনো বসানো হয়নি — এই সুইচ এখন কিছু করবে না' : 'This is not set up yet', 'info');
      return;
    }
    const applied = setFcmWake(on);
    if (on && !applied) {
      showSnackbar(bn ? 'চালু করা যায়নি — এটা এখনো বসানো হয়নি' : 'Could not turn it on', 'danger');
      return;
    }
    setFcmOn(on);
    await writeBoolPref(db, PREF_FCM_WAKE, on);
    showSnackbar(on ? (bn ? 'সহকারীর কাছ থেকে জাগানো চালু হয়েছে' : 'Wake from assistant enabled') : (bn ? 'সহকারীর কাছ থেকে জাগানো বন্ধ হয়েছে' : 'Wake from assistant disabled'), 'success');
  };

  const doneCount = VIVO_STEPS.filter((st) => {
    const auto = vivoStepDone(st.key, bridge);
    return auto === true || (auto === null && doneManual.includes(st.key));
  }).length;
  const manualDoneCount = VIVO_STEPS.filter((st) => vivoStepDone(st.key, bridge) === null && doneManual.includes(st.key)).length;
  const allDone = doneCount === VIVO_STEPS.length;
  const allVerified = allDone && manualDoneCount === 0;
  const pct = Math.round((doneCount / VIVO_STEPS.length) * 100);

  return (
    <Page title={bn ? 'ফোন ঠিক রাখা (Vivo)' : 'Phone setup (Vivo)'} subtitle={bn ? 'অ্যাপ যাতে বন্ধ না হয়' : 'So the app keeps running'} back={bn ? 'আরও' : 'More'}>
      <HeroBento style={{ gap: 10 }}>
        <View style={s.row}>
          <View style={[s.heroIcon, { backgroundColor: ctx.emerald.soft, borderColor: ctx.emerald.border }]}>
            <AppIcon name="cellphone-cog" size={22} color={ctx.emerald.hi} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[s.heroTitle, { color: pal.textPrimary }]}>{bn ? 'একবার করে নিলেই হবে' : 'Do it once'}</Text>
            <Text style={[s.hint, { color: pal.textSecondary }]}>
              {bn ? `হয়েছে ${num(doneCount, true)}টি / মোট ${num(VIVO_STEPS.length, true)}টি` : `${doneCount} of ${VIVO_STEPS.length} done`}
            </Text>
            {/* the status badge sits under the title (beside it, it squeezed the title into a narrow column) */}
            <View style={{ flexDirection: 'row', marginTop: 6 }}>
              <ContextBadge
                tone={allVerified ? 'emerald' : 'gold'}
                label={allVerified ? (bn ? 'সব প্রস্তুত' : 'All ready') : allDone ? (bn ? `সব করা হয়েছে (${num(manualDoneCount, true)}টি আপনার নিজের টিকে)` : `All ticked · ${manualDoneCount} unverified`) : (bn ? `আর ${num(VIVO_STEPS.length - doneCount, true)}টি বাকি` : `${VIVO_STEPS.length - doneCount} left`)}
              />
            </View>
          </View>
        </View>
        <View style={[s.barTrack, { backgroundColor: pal.glass }]}>
          <View style={[s.barFill, { width: `${pct}%`, backgroundColor: allVerified ? ctx.emerald.base : ctx.gold.base }]} />
        </View>
        <Text style={[s.body, { color: pal.textSecondary }]}>
          {bn ? 'Vivo ফোন ব্যাটারি বাঁচাতে পেছনে চলা অ্যাপ বন্ধ করে দেয়। নিচের ধাপগুলো করে নিলে ২–৩ দিন অ্যাপ না খুললেও WhatsApp-এর বার্তা ঠিকমতো আসবে।' : 'Vivo phones stop background apps to save battery. Complete these steps once so WhatsApp and SMS keep running.'}
        </Text>
        <View style={s.row}>
          <AppIcon name={bridge.serviceAlive ? 'check-circle-outline' : 'alert-circle-outline'} size={15} color={bridge.serviceAlive ? ctx.emerald.hi : ctx.gold.hi} />
          <Text style={[s.hint, { color: bridge.serviceAlive ? ctx.emerald.hi : ctx.gold.hi }]}>
            {bn ? `পেছনে চলা সংযোগ: ${bridge.serviceAlive ? 'চলছে' : 'এখন বন্ধ আছে'}` : `Background service: ${bridge.serviceAlive ? 'running' : 'stopped'}`}
          </Text>
        </View>
      </HeroBento>

      {VIVO_STEPS.map((st) => {
        const auto = vivoStepDone(st.key, bridge);
        const done = auto === true || (auto === null && doneManual.includes(st.key));
        return (
          <Section
            fold
            key={st.key}
            tone={done ? 'emerald' : undefined}
            icon={done ? 'check-circle-outline' : 'circle-outline'}
            title={st.titleBn}
          >
            {st.howBn.map((h, i) => (
              <View key={i} style={s.bulletRow}>
                <View style={[s.dot, { backgroundColor: done ? ctx.emerald.base : pal.textMuted }]} />
                <Text style={[s.body, { color: pal.textPrimary, flex: 1 }]}>{h}</Text>
              </View>
            ))}
            <View style={s.btnRow}>
              {st.open === 'vivoPower' ? (
                <Pill tone="neutral" icon="battery-charging" label={bn ? 'Vivo-র ব্যাটারি পাতা খুলুন' : 'Open Vivo battery page'} onPress={() => {
                  if (!openVivoBackgroundPowerSettings()) showSnackbar(bn ? 'ব্যাটারি ব্যবহারের পাতা খুলেছে — সেখান থেকে Background power management খুঁজুন' : 'Battery usage page opened instead', 'info');
                }} />
              ) : st.open === 'autostart' ? (
                <Pill tone="neutral" icon="cog-outline" label={bn ? 'নিজে চালু হওয়ার পাতা খুলুন' : 'Open autostart page'} onPress={() => {
                  if (!openAutostartSettings()) showSnackbar(bn ? 'অ্যাপের তথ্য খুলেছে — সেখান থেকে Autostart খুঁজুন' : 'App info opened instead', 'info');
                }} />
              ) : st.open === 'batteryUsage' ? (
                <Pill tone="neutral" icon="battery-charging" label={bn ? 'ব্যাটারি ব্যবহার খুলুন' : 'Open battery usage'} onPress={() => { if (!openBatteryUsageSettings()) showSnackbar(bn ? 'ব্যাটারি ব্যবহারের পাতা খোলা যায়নি' : 'Could not open battery usage', 'danger'); }} />
              ) : st.open === 'battery' ? (
                <Pill tone="neutral" icon="battery-charging" label={bn ? 'ব্যাটারি-ছাড় চান' : 'Request battery exemption'} onPress={() => { if (!openBatterySettings()) showSnackbar(bn ? 'ব্যাটারি-ছাড়ের পাতা খোলা যায়নি' : 'Could not open battery settings', 'danger'); }} />
              ) : st.open === 'app' ? (
                <Pill tone="neutral" icon="cog-outline" label={bn ? 'অ্যাপের তথ্য খুলুন' : 'Open app info'} onPress={() => { if (!openAppSettings()) showSnackbar(bn ? 'অ্যাপের তথ্যের পাতা খোলা যায়নি' : 'Could not open app info', 'danger'); }} />
              ) : null}
              {auto === null ? (
                <Pill tone={done ? 'soft' : 'primary'} icon={done ? 'check' : 'check-circle-outline'} label={done ? (bn ? 'করেছি' : 'Done') : (bn ? 'করেছি, টিক দিন' : 'Mark done')} onPress={() => toggleManual(st.key, !done)} />
              ) : (
                <ContextBadge tone={done ? 'emerald' : 'gold'} label={done ? st.doneLabelBn : (bn ? 'এখনো ছাড় পাওয়া যায়নি' : 'Not exempt yet')} />
              )}
            </View>
            {auto === null && done ? (
              <Text style={[s.hint, { color: pal.textMuted }]}>{bn ? 'আপনি টিক দিয়েছেন — ফোন এটা নিজে যাচাই করতে পারে না।' : 'Ticked by you — the phone cannot verify this automatically.'}</Text>
            ) : null}
          </Section>
        );
      })}

      <Section fold="open" tone={firebaseHere ? 'emerald' : 'ocean'} icon="bell-ring-outline" title={bn ? 'সহকারীর কাছ থেকে ফোন জাগানো' : 'Wake phone from assistant (Firebase)'}>
        {firebaseHere ? (
          <View style={s.row}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={[s.itemTitle, { color: pal.textPrimary }]}>{bn ? 'সহকারীর কাছ থেকে জাগানো চালু' : 'Wake from assistant system'}</Text>
              <Text style={[s.hint, { color: pal.textSecondary }]}>{fcmNoteBn({ switchOn: fcmOn, firebaseConfigured: firebaseHere })}</Text>
            </View>
            <NocturneSwitch value={fcmOn} onChange={(v) => void toggleFcm(v)} accessibilityLabel={bn ? 'সহকারীর কাছ থেকে জাগানো চালু' : 'Wake from assistant system'} />
          </View>
        ) : (
          <Text style={[s.body, { color: pal.textSecondary }]}>
            {bn ? 'জাগানোর চাবি যুক্ত হলে এখান থেকে চালু করা যাবে। ততদিন ওপরের ব্যাটারি ছাড়গুলো চালু রাখলেই অ্যাপ ঠিকমতো চলবে।' : 'Once wake-up keys are added, you can turn this on here.'}
          </Text>
        )}
      </Section>
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroIcon: { width: 42, height: 42, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontSize: 17, lineHeight: 23, fontFamily: fonts.displayBold },
  itemTitle: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  body: { fontSize: 13, lineHeight: 20, fontFamily: fonts.medium },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: fonts.medium },
  barTrack: { height: 8, borderRadius: 999, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 7 },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 4 },
});
