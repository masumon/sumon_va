/**
 * SUMONIX AI — P1–P5 অ্যালার্ট ও নোটিফিকেশন (1:1 with renderAlerts() in docs/new impliment/sumonix-ai-app-final.html).
 * Header + "সব পঠিত", the gold "heads-up test" card (in-app previews; P1 can also ring the phone for real),
 * then every real alert the phone showed as an Android notification card. Kept from the old page:
 * counts that open the inbox lists, "problems right now", open-its-place on tap, clear history.
 * "Read" is a time mark kept on the phone — nothing is deleted by it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import {
  ContextBadge, GlassCard, HeadsUpCard, NocturneButton, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import type { NocturneContext } from '../src/theme/nocturne';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { num } from '../src/va/bd';
import { useHealth } from '../src/va/useHealth';
import { Page } from '../src/va/Page';
import { parseOpenPath } from '../src/va/deepLink';
import { alertHistory, clearAlertHistory, testAlert, type AlertHistoryItem } from '../modules/va-bridge';
import { HelperLinks } from '../src/va/ui/HelperLinks';

const READ_KEY = 'sumonixAlertsReadUntil';
const isUrgent = (a: AlertHistoryItem) => a.zone === 'danger' || /জরুরি|urgent/iu.test(`${a.title} ${a.sub} ${a.target}`);
const isWaiting = (a: AlertHistoryItem) => !isUrgent(a) && /অপেক্ষ|waiting|খসড়া|draft|উত্তর বাকি/iu.test(`${a.title} ${a.text} ${a.sub} ${a.target}`);
const prioOf = (a: AlertHistoryItem) => (isUrgent(a) ? 'P1' : a.zone === 'warning' || a.target === 'p2' ? 'P2' : isWaiting(a) ? 'P3' : 'P4');
const toneOf = (a: AlertHistoryItem): NocturneContext => (isUrgent(a) ? 'danger' : a.zone === 'warning' ? 'gold' : isWaiting(a) ? 'gold' : 'emerald');

type Preview = { tone: NocturneContext; channel: string; title: string; body: string; act: string; go: string; priv: boolean; prio: string };

export default function AlertsScreen() {
  const { bn, pal, ctx } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const db = useSQLiteContext();
  const { issues, reload } = useHealth();
  const [items, setItems] = useState<AlertHistoryItem[]>([]);
  const [readUntil, setReadUntil] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = useCallback(() => { setItems([...alertHistory()].sort((a, b) => b.at - a.at)); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    void db.getFirstAsync<{ value: string }>('SELECT value FROM app_preferences WHERE key = ?', READ_KEY)
      .then((r) => setReadUntil(Number(r?.value) || 0)).catch(() => undefined);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [db]);

  const markAllRead = () => {
    const at = Date.now();
    setReadUntil(at);
    void db.runAsync('INSERT INTO app_preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', READ_KEY, String(at)).catch(() => undefined);
    showSnackbar(bn ? 'সব অ্যালার্ট পঠিত হয়েছে' : 'All alerts marked read', 'success');
  };
  const showPreview = (p: Preview) => {
    setPreview(p);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setPreview(null), 6000);
  };

  // Every alert opens its place: the destination stamped on it (validated, never an arbitrary route),
  // else the page a phone-made problem is about, else the right inbox list (never a dead tap).
  const open = (a: AlertHistoryItem) => {
    const dest = parseOpenPath(a.open);
    if (dest) { router.push(dest as never); return; }
    if (a.id === 'problem-401') { router.push('/login' as never); return; }
    if (a.id.startsWith('problem-')) { router.push('/health' as never); return; }
    if (a.id.startsWith('owner-wa-sms-')) { router.push('/setup' as never); return; }
    router.push({ pathname: '/inbox', params: { view: a.target === 'p1' ? 'urgent' : 'waiting' } } as never);
  };

  const urgentN = items.filter(isUrgent).length;
  const waitingN = items.filter(isWaiting).length;
  const unread = items.filter((a) => a.at > readUntil).length;
  const count = (val: number, label: string, tone: NocturneContext | 'default', go?: () => void) => (
    <GlassCard tone={tone} onPress={go} style={{ flex: 1, alignItems: 'center', paddingVertical: 10 }}>
      <Text style={[s.stat, { color: tone === 'danger' && val ? ctx.danger.hi : pal.textPrimary }]}>{bn ? num(val, true) : val}</Text>
      <Text style={[s.meta, { color: pal.textSecondary }]}>{label}</Text>
    </GlassCard>
  );

  return (
    <Page title={bn ? 'অ্যালার্ট' : 'Alerts'} hideHeader onRefresh={() => { reload(); load(); }}>
      <View style={s.row}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.h2, { color: pal.textPrimary }]}>{bn ? 'জরুরি খবর ও নোটিফিকেশন' : 'Urgent alerts & notifications'}</Text>
          <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'Nocturne Glass টোকেন ও VISIBILITY_PRIVATE সুরক্ষা।' : 'Private words stay hidden on the lock screen.'}</Text>
        </View>
        <NocturneButton variant="secondary" size="sm" label={bn ? 'সব পঠিত' : 'Mark read'} onPress={markAllRead} />
      </View>

      {preview ? (
        <HeadsUpCard tone={preview.tone} metaLeft={preview.channel} metaRight={bn ? 'এখনই' : 'now'} title={preview.title} body={preview.body}
          actionLabel={preview.act} onAction={() => { setPreview(null); router.push(preview.go as never); }}
          secondLabel={bn ? 'বন্ধ করুন' : 'Close'} onSecond={() => setPreview(null)} isPrivate={preview.priv} priorityBadge={preview.prio} />
      ) : null}

      <GlassCard tone="gold" style={{ gap: 7 }}>
        <Text style={[s.goldHead, { color: '#FBBF24' }]}>▶ {bn ? 'নোটিফিকেশন দেখতে কেমন, পরীক্ষা করুন' : 'Test how a heads-up notification looks'}</Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <NocturneButton variant="danger" size="sm" label={bn ? 'মা — খুব জরুরি' : 'Mother — very urgent'} style={{ flexGrow: 1 }}
            onPress={() => showPreview({ tone: 'danger', channel: bn ? 'SUMONIX • পরিবার, খুব জরুরি' : 'SUMONIX • family, very urgent', title: bn ? 'মা দ্রুত কল করতে বলেছেন' : 'Mother asked you to call quickly', body: bn ? 'সংবেদনশীল স্বাস্থ্য বার্তা — AI চিকিৎসা পরামর্শ দেয়নি।' : 'Sensitive health message — the AI gave no medical advice.', act: bn ? 'ইনবক্স খুলুন' : 'Open inbox', go: '/inbox?view=urgent', priv: true, prio: 'P1' })} />
          <NocturneButton variant="gold" size="sm" label={bn ? 'ABO পেমেন্ট — জরুরি' : 'ABO payment — urgent'} style={{ flexGrow: 1 }}
            onPress={() => showPreview({ tone: 'gold', channel: 'ABO ENTERPRISE • Approval', title: bn ? 'পেমেন্ট স্ক্রিনশট যাচাই (#ABO-2041)' : 'Payment screenshot check (#ABO-2041)', body: bn ? 'করিম স্টোর ৳৪,৫০০ স্ক্রিনশট দিয়েছেন — যাচাই করে Paid করুন।' : 'Karim Store sent a ৳4,500 screenshot — verify, then mark Paid.', act: bn ? 'ABO খুলুন' : 'Open ABO', go: '/shop', priv: false, prio: 'P2' })} />
          <NocturneButton variant="ocean" size="sm" label="Lock Private" style={{ flexGrow: 1 }}
            onPress={() => showPreview({ tone: 'ocean', channel: bn ? 'SUMONIX • লক-স্ক্রিন (Redacted)' : 'SUMONIX • lock screen (Redacted)', title: bn ? 'নতুন ব্যক্তিগত / পারিবারিক বার্তা' : 'New private / family message', body: bn ? 'লক-স্ক্রিনে ব্যক্তিগত বিবরণ গোপন রাখা হয়েছে। আনলক করে দেখুন।' : 'Details hidden on the lock screen. Unlock to see.', act: bn ? 'আনলক' : 'Unlock', go: '/', priv: true, prio: 'PRIVATE' })} />
        </View>
        <NocturneButton variant="secondary" size="sm" icon="bell" label={bn ? 'ফোনে আসল জরুরি অ্যালার্ম বাজিয়ে দেখুন' : 'Ring the real urgent alarm on the phone'}
          onPress={() => { testAlert(); showSnackbar(bn ? 'অ্যালার্ম বাজানো হয়েছে' : 'Alarm sent', 'info'); setTimeout(load, 800); }} />
      </GlassCard>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {count(urgentN, bn ? 'জরুরি' : 'Urgent', urgentN ? 'danger' : 'default', () => router.push({ pathname: '/inbox', params: { view: 'urgent' } } as never))}
        {count(waitingN, bn ? 'অপেক্ষমাণ' : 'Waiting', 'default', () => router.push({ pathname: '/inbox', params: { view: 'waiting' } } as never))}
        {count(unread, bn ? 'না-পড়া' : 'Unread', 'default')}
      </View>

      <Text style={[s.section, { color: pal.textPrimary }]}>{bn ? 'এখনকার সমস্যা' : 'Problems right now'}</Text>
      {issues.length === 0 ? <GlassCard tone="emerald"><Text style={[s.body, { color: pal.textPrimary }]}>{bn ? 'এখন কোনো সমস্যা নেই' : 'No problems right now'}</Text></GlassCard> : null}
      {issues.map((i) => {
        const tone: NocturneContext = i.severity === 'critical' ? 'danger' : i.severity === 'warn' ? 'gold' : 'ocean';
        const word = i.severity === 'critical' ? (bn ? 'গুরুতর' : 'Serious') : i.severity === 'warn' ? (bn ? 'সতর্কতা' : 'Warning') : (bn ? 'তথ্য' : 'Info');
        return (
          <GlassCard key={i.key} tone={tone} onPress={() => router.push('/health' as never)} accessibilityLabel={`${word}: ${bn ? i.bn : i.en}`}>
            <View style={s.row}>
              <Text style={[s.item, { color: pal.textPrimary }]}>{bn ? i.bn : i.en}</Text>
              <ContextBadge tone={tone} label={word} />
            </View>
            <Text style={[s.body, { color: pal.textSecondary, marginTop: 4 }]}>{bn ? i.whyBn : i.whyEn}</Text>
          </GlassCard>
        );
      })}

      <View style={[s.row, { marginTop: 6 }]}>
        <Text style={[s.section, { color: pal.textPrimary }]}>{bn ? 'আগের খবর' : 'Past news'}</Text>
        {items.length > 0 ? <NocturneButton variant="ghost" size="sm" label={bn ? 'সব মুছুন' : 'Clear all'} onPress={() => setConfirm(true)} /> : null}
      </View>
      {items.length === 0 ? <GlassCard><Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'এখনও কোনো খবর আসেনি' : 'No news yet'}</Text></GlassCard> : null}
      <View style={{ gap: 9 }}>
        {items.map((a) => (
          <Pressable key={`${a.id}-${a.at}`} accessibilityRole="button" accessibilityLabel={`${a.title}. ${a.text}`} onPress={() => open(a)}>
            <HeadsUpCard
              tone={toneOf(a)}
              metaLeft={[prioOf(a), a.sub].filter(Boolean).join(' • ')}
              metaRight={formatBangladeshDateTime(new Date(a.at), bn ? 'bn' : 'en')}
              title={a.title}
              body={a.text || (bn ? 'খুলে দেখুন' : 'Open to see')}
              actionLabel={bn ? 'খুলুন →' : 'Open →'}
              onAction={() => open(a)}
              priorityBadge={a.at > readUntil ? (bn ? 'নতুন' : 'New') : undefined}
              read={a.at <= readUntil}
            />
          </Pressable>
        ))}
      </View>

      <AppConfirmDialog visible={confirm} danger icon="trash-can-outline" title={bn ? 'সব খবরের তালিকা মুছবেন?' : 'Clear the news list?'} description={bn ? 'শুধু এই তালিকা মুছবে। বার্তাগুলো যেমন আছে তেমনই থাকবে।' : 'Only this list is cleared. Your messages stay as they are.'}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'মুছুন' : 'Clear'} onCancel={() => setConfirm(false)}
        onConfirm={() => { setConfirm(false); const ok = clearAlertHistory(); load(); showSnackbar(ok ? (bn ? 'মোছা হয়েছে' : 'Cleared') : (bn ? 'মোছা যায়নি' : 'Could not clear'), ok ? 'success' : 'info'); }} />
      <HelperLinks group="alerts" here="/alerts" />
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  h2: { fontSize: 18, lineHeight: 26, fontFamily: fonts.displayBold },
  section: { fontSize: 15, lineHeight: 22, fontFamily: fonts.displayBold },
  goldHead: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold },
  item: { flex: 1, fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold },
  body: { fontSize: 11.8, lineHeight: 17, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.medium },
  stat: { fontSize: 20, lineHeight: 26, fontFamily: fonts.bold },
});
