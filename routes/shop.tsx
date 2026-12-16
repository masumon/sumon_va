/**
 * "দোকানের খবর" — ABO ওয়েবসাইট থেকে আসা সব খবর এক জায়গায় (মালিকের নির্দেশনা ২০২৬-১২-১৬)।
 * রং: লাল = এখনই দেখুন (টাকা মেলেনি/বড় সমস্যা), হলুদ = সময় পেলে দেখুন, সবুজ = ভালো খবর (অর্ডার/বুকিং)।
 * পাতা খুললে একবারই সংযোগ দেখা হয় (বারবার নয়)। এক সুইচে দোকানের সব অটোমেশন বন্ধ/চালু।
 * চাবি একবার বসালে আর কখনো দেখানো হয় না — শুধু "বসানো আছে" লেখা থাকে।
 */
import { useState } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Card, Field, ToggleRow, useKit } from '../src/ui/AppKit';
import { va, errTone, type AboEvent } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { bd } from '../src/va/bd';

const TONE: Record<string, 'danger' | 'warning' | 'success'> = { red: 'danger', yellow: 'warning', green: 'success' };
const DOT: Record<string, string> = { red: 'এখনই দেখুন', yellow: 'সময় পেলে দেখুন', green: 'ভালো খবর' };

function ago(iso: string | null | undefined): string {
  if (!iso) return 'এখনো হয়নি';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'এইমাত্র';
  if (m < 60) return `${bd(m)} মিনিট আগে`;
  const h = Math.round(m / 60);
  if (h < 24) return `${bd(h)} ঘণ্টা আগে`;
  return `${bd(Math.round(h / 24))} দিন আগে`;
}

const WHAT_BN: Record<string, string> = {
  customer_otp: 'ক্রেতার কোড', payment_sms: 'টাকার SMS', payment_sms_retry: 'টাকার SMS (আবার)', kill_switch: 'সুইচ',
};
const RESULT_BN: Record<string, string> = {
  sent: 'গেছে', failed: 'যায়নি', stopped: 'বন্ধ ছিল', running: 'চালু', matched: 'মিলেছে', unmatched: 'মেলেনি',
  duplicate: 'আগেই গেছে', rejected: 'নেয়নি', disabled: 'ওয়েবসাইটে বন্ধ', unauthorized: 'চাবি মেলেনি', queued: 'অপেক্ষায়',
  no_token: 'চাবি নেই', accepted: 'নিয়েছে', ok: 'হয়েছে', not_yet: 'এখনো চালু হয়নি', refused: 'নেয়নি', not_ready: 'WhatsApp প্রস্তুত নয়',
};

export default function ShopNewsScreen() {
  const { colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const ev = useLoad(() => va.aboEvents(), 'abo-events');
  // one look at the website when the page opens (no timer — owner rule: never poll ABO)
  const link = useLoad(() => va.aboLink(true), 'abo-link');
  const [busy, setBusy] = useState(false);
  const [sms, setSms] = useState('');
  const [act, setAct] = useState('');
  const [filter, setFilter] = useState<'all' | 'red' | 'yellow' | 'green'>('all');
  const L = link.data;
  const items: AboEvent[] = (ev.data?.items ?? []).filter((x) => filter === 'all' || x.color === filter);
  const count = (c: string) => (ev.data?.items ?? []).filter((x) => x.color === c && !x.read).length;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      showSnackbar(ok, 'success');
      await Promise.all([link.reload(), ev.reload()]);
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : 'হলো না — আবার চেষ্টা করুন', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="দোকানের খবর" subtitle="অর্ডার, বুকিং, টাকা মেলানো — ওয়েবসাইট থেকে" back="আরও"
      onRefresh={() => { void ev.reload(); void link.reload(); }} refreshing={ev.loading && !!ev.data}>
      <Status loading={ev.loading && !ev.data} error={ev.data ? null : ev.error} onRetry={ev.reload} retryLabel="আবার চেষ্টা করুন" />

      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {(['red', 'yellow', 'green'] as const).map((c) => (
          <AppButton key={c} variant={filter === c ? 'primary' : 'secondary'} label={`${DOT[c]} (${bd(count(c))})`}
            onPress={() => setFilter(filter === c ? 'all' : c)} />
        ))}
      </View>

      <Card icon="bell-ring-outline" title={filter === 'all' ? 'সব খবর' : DOT[filter]}>
        {items.length === 0 ? (
          <Text style={{ color: colors.textSecondary }}>এখনো কোনো খবর আসেনি। ওয়েবসাইটে নতুন অর্ডার, বুকিং বা টাকার সমস্যা হলে এখানে দেখাবে।</Text>
        ) : items.map((x) => (
          <View key={x.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <AppBadge tone={TONE[x.color] ?? 'neutral'} label={DOT[x.color] ?? 'খবর'} />
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{ago(x.at)}{x.repeats > 1 ? ` · ${bd(x.repeats)} বার` : ''}</Text>
            </View>
            <Text style={{ color: colors.textPrimary, fontWeight: x.read ? '400' : '700' }}>{x.title}</Text>
            {x.body ? <Text style={{ color: colors.textSecondary }}>{x.body}</Text> : null}
          </View>
        ))}
        {(ev.data?.items ?? []).some((x) => !x.read) ? (
          <AppButton variant="secondary" icon="check-all" label="সব দেখা হয়েছে" disabled={busy}
            onPress={() => void run(() => va.aboEventsRead(), 'সব খবর দেখা হয়েছে')} />
        ) : null}
      </Card>

      <Card icon="lan-connect" title="সংযোগের অবস্থা">
        {L ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.textPrimary }}>
              ওয়েবসাইট: {L.reachable === null ? 'দেখা হয়নি' : L.reachable ? '✅ পাওয়া যাচ্ছে' : '⚠️ এখন পাওয়া যাচ্ছে না'}
            </Text>
            <Text style={{ color: colors.textPrimary }}>শেষ খবর এসেছে: {ago(L.last_event_at)}</Text>
            <Text style={{ color: colors.textPrimary }}>
              শেষ টাকার SMS পাঠানো: {ago(L.last_sms_at)}{L.last_sms_text ? ` — ${L.last_sms_text}` : ''}
            </Text>
            {L.waiting_sms > 0 ? <Text style={{ color: colors.warning }}>অপেক্ষায় থাকা SMS: {bd(L.waiting_sms)}টি — নিজে আবার চেষ্টা হবে</Text> : null}
            <Text style={{ color: colors.textPrimary }}>
              শেষ ক্রেতার কোড: {ago(L.last_otp_at)}{L.last_otp_at ? (L.last_otp_ok ? ' — গেছে' : ' — যায়নি') : ''}
            </Text>
            {L.last_action_at ? <Text style={{ color: colors.textPrimary }}>শেষ নির্দেশ: {ago(L.last_action_at)} — {L.last_action_text}</Text> : null}
          </View>
        ) : <Status loading={link.loading} error={link.error} onRetry={link.reload} retryLabel="আবার চেষ্টা করুন" />}
      </Card>

      <Card icon="power" title="দোকানের অটোমেশন">
        <ToggleRow label={L?.stopped ? 'এখন বন্ধ আছে' : 'চালু আছে'}
          hint="বন্ধ করলে ক্রেতার কোড পাঠানো, টাকার SMS পাঠানো আর ওয়েবসাইটে নির্দেশ — সব থেমে যাবে। খবর আসা চলবে।"
          value={!L?.stopped} onChange={(on) => void run(() => va.aboStop(!on), on ? 'দোকানের অটোমেশন চালু হয়েছে' : 'দোকানের অটোমেশন বন্ধ হয়েছে')} />
      </Card>

      <Card icon="key-outline" title="গোপন চাবি">
        <Text style={{ color: colors.textSecondary }}>
          ওয়েবসাইটের ভেতর থেকে চাবি কপি করে এখানে বসান। একবার বসালে আর দেখানো হবে না — শুধু “বসানো আছে” লেখা থাকবে।
        </Text>
        <Text style={{ color: colors.textPrimary }}>টাকার SMS-এর চাবি: {L?.keys.sms ? '✅ বসানো আছে' : 'বসানো হয়নি'}</Text>
        <Field label="টাকার SMS-এর নতুন চাবি" value={sms} onChangeText={setSms} secure placeholder="এখানে বসান" />
        <Text style={{ color: colors.textPrimary }}>ওয়েবসাইটে নির্দেশের চাবি: {L?.keys.actions ? '✅ বসানো আছে' : 'বসানো হয়নি'}</Text>
        <Field label="নির্দেশের নতুন চাবি" value={act} onChangeText={setAct} secure placeholder="এখানে বসান" />
        <AppButton icon="content-save-outline" label="চাবি রাখুন" disabled={busy || (!sms.trim() && !act.trim())}
          onPress={() => void run(async () => {
            await va.aboKeys({ ...(sms.trim() ? { sms_token: sms.trim() } : {}), ...(act.trim() ? { actions_token: act.trim() } : {}) });
            setSms(''); setAct('');
          }, 'চাবি রাখা হয়েছে')} />
      </Card>

      {L?.audit?.length ? (
        <Card icon="history" title="কী কী হয়েছে (শেষ ৩০টি)">
          {L.audit.map((a, i) => (
            <Text key={`${a.at}-${i}`} style={{ color: colors.textSecondary }}>
              {ago(a.at)} · {WHAT_BN[a.what] ?? (a.what.startsWith('action:') ? 'ওয়েবসাইটে নির্দেশ' : 'কাজ')} · {RESULT_BN[a.result] ?? a.result}
            </Text>
          ))}
        </Card>
      ) : null}
    </Page>
  );
}
