import { useState } from 'react';
import { PermissionsAndroid, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppButton } from '../ui/AppSurface';
import { useAppFeedback } from '../ui/AppFeedback';
import { Card, ChipGroup, useKit } from '../ui/AppKit';
import { smsHistory } from '../../modules/va-bridge';
import { errTone, va } from './api';
import { num } from './bd';

const DAYS = ['1', '3', '7', '15', '30', '0'] as const;
type Days = (typeof DAYS)[number];

/** Bring the phone's earlier SMS in as HISTORY (context only: never answered, never alerted; promotions left out; codes masked). */
export function SmsHistoryCard() {
  const { bn, colors } = useKit();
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
    <Card icon="message-text-clock-outline" title={bn ? 'পুরোনো SMS আনুন' : 'Bring in old SMS'}>
      <Text style={{ color: colors.textSecondary, fontSize: 14.5, lineHeight: 22, marginBottom: 10 }}>{bn ? 'কী হবে: ফোনের আগের SMS শুধু ইতিহাস হিসেবে থাকবে। সহকারী এগুলোর উত্তর দেবে না, জরুরি অ্যালার্মও বাজবে না। গোপন কোড লুকানো থাকে, অপারেটর ও দোকানের অফার বাদ যায়। আবার চালালেও একই SMS দুইবার আসবে না।' : 'What happens: earlier SMS are kept as history only. No replies or alarms from them, codes stay hidden, operator and shop offers are left out, and running it again adds nothing twice.'}</Text>
      <ChipGroup<Days> label={bn ? 'কত দিনের SMS আনবেন' : 'How many days of SMS'} options={DAYS} value={days} labelOf={(d) => (d === '0' ? (bn ? 'সব' : 'All') : bn ? `${num(d, true)} দিন` : `${d} days`)} onChange={(d) => { if (d) setDays(d); }} />
      <AppButton icon="download" label={bn ? 'পুরোনো SMS আনুন' : 'Bring in old SMS'} loading={busy} disabled={busy} onPress={() => void run()} />
      {result ? <View style={{ marginTop: 10, borderRadius: 18, padding: 12, backgroundColor: colors.surfaceMuted }}><Text style={{ color: colors.textPrimary, fontSize: 14, lineHeight: 21 }}>{result}</Text></View> : null}
    </Card>
  );
}
