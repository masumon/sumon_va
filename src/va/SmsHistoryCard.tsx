import { useState } from 'react';
import { PermissionsAndroid, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useAppFeedback } from '../ui/AppFeedback';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts } from '../theme';
import { Choices, Pill, useKitColors } from './ui/Kit';
import { smsHistory } from '../../modules/va-bridge';
import { errTone, va } from './api';
import { num } from './bd';

const DAYS = ['1', '3', '7', '15', '30', '0'] as const;
type Days = (typeof DAYS)[number];

/** Bring the phone's earlier SMS in as HISTORY (context only: never answered, never alerted; promotions left out; codes masked). */
export function SmsHistoryCard() {
  const { bn } = useNocturnePalette();
  const { pal, ctx, soft } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const [days, setDays] = useState<Days>('7');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const run = async () => {
    setBusy(true); setResult(null);
    try {
      const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_SMS);
      if (ok !== PermissionsAndroid.RESULTS.GRANTED) { showSnackbar(bn ? 'পুরোনো SMS পড়ার অনুমতি দেওয়া হয়নি' : 'Permission to read old SMS was not given', 'info'); return; }
      const { rows, error } = await smsHistory(Number(days));
      if (error) { showSnackbar(bn ? 'SMS পড়া যায়নি। আবার চেষ্টা করুন' : 'Could not read SMS. Please try again', 'danger'); return; }
      if (!rows.length) { setResult(bn ? 'এই সময়ের মধ্যে কোনো SMS পাওয়া যায়নি' : 'No SMS in this period'); return; }
      const r = await va.smsImport(rows, Number(days));
      setResult(bn ? `ফোনে পাওয়া: ${num(r.found, true)}, নতুন রাখা: ${num(r.imported, true)} (${num(r.people, true)} জন), আগেই ছিল: ${num(r.duplicates, true)}, প্রচার বাদ: ${num(r.promotions_left_out, true)}`
        : `Found ${r.found}, kept ${r.imported} (${r.people} people), already there ${r.duplicates}, promotions left out ${r.promotions_left_out}`);
    } catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  return (
    <View style={[s.box, { backgroundColor: soft, borderColor: pal.glassBorder }]}>
      <View style={s.head}>
        <View style={[s.icon, { backgroundColor: ctx.ocean.soft, borderColor: ctx.ocean.border }]}>
          <AppIcon name="message-text-clock-outline" size={18} color={ctx.ocean.base} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.title, { color: pal.textPrimary }]}>{bn ? 'পুরোনো SMS আনুন' : 'Bring in old SMS'}</Text>
          <Text style={[s.hint, { color: pal.textMuted }]}>{bn ? 'শুধু ইতিহাস হিসেবে থাকবে — উত্তর বা অ্যালার্ম যাবে না' : 'History only — no replies or alarms'}</Text>
        </View>
      </View>
      <Text style={[s.body, { color: pal.textSecondary }]}>
        {bn ? 'গোপন কোড লুকানো থাকে, অপারেটর ও দোকানের অফার বাদ যায়। আবার চালালেও একই SMS দুইবার আসবে না।'
          : 'Codes stay hidden, operator and shop offers are left out, and running it again adds nothing twice.'}
      </Text>
      <View style={{ gap: 6 }}>
        <Text style={[s.label, { color: pal.textSecondary }]}>{bn ? 'কত দিনের SMS আনবেন' : 'How many days of SMS'}</Text>
        <Choices<Days>
          options={DAYS}
          value={days}
          labelOf={(d) => (d === '0' ? (bn ? 'সব' : 'All') : bn ? `${num(d, true)} দিন` : `${d} days`)}
          onChange={setDays}
        />
      </View>
      <Pill tone="neutral" icon="message-arrow-left-outline" label={bn ? 'পুরোনো SMS আনুন' : 'Bring in old SMS'} loading={busy} disabled={busy} onPress={() => void run()} />
      {result ? (
        <View style={[s.res, { backgroundColor: pal.glassDeep, borderColor: pal.glassBorder }]}>
          <Text style={[s.body, { color: pal.textPrimary }]}>{result}</Text>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderRadius: 16, borderWidth: 1, padding: 12, gap: 9 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 36, height: 36, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  label: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.semibold },
  body: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium },
  hint: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium },
  res: { borderRadius: 12, borderWidth: 1, padding: 10 },
});
