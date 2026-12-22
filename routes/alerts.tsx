/**
 * SUMONIX AI — P1–P5 অ্যালার্ট ও নোটিফিকেশন (1:1 with renderAlerts() in docs/new impliment/sumonix-ai-app-final.html).
 * Header + "সব পঠিত", the gold "heads-up test" card (in-app previews; P1 can also ring the phone for real),
 * then every real alert the phone showed as an Android notification card. Kept from the old page:
 * counts that open the inbox lists, "problems right now", open-its-place on tap, clear history.
 * "Read" is a time mark kept on the phone — nothing is deleted by it.
 */
import { useCallback, useEffect, useState } from 'react';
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
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';

const READ_KEY = 'sumonixAlertsReadUntil';
// #56: the alarm test ("পরীক্ষা: এভাবেই জরুরি বার্তা বাজবে") is not real news — shown, never counted as urgent
const isTest = (a: AlertHistoryItem) => a.id?.startsWith('test-') || /^পরীক্ষা:/u.test(a.text ?? '');
const isUrgent = (a: AlertHistoryItem) => !isTest(a) && (a.zone === 'danger' || /জরুরি|urgent/iu.test(`${a.title} ${a.sub} ${a.target}`));
const isWaiting = (a: AlertHistoryItem) => !isTest(a) && !isUrgent(a) && /অপেক্ষ|waiting|খসড়া|draft|উত্তর বাকি/iu.test(`${a.title} ${a.text} ${a.sub} ${a.target}`);
const prioOf = (a: AlertHistoryItem, bn: boolean) =>
  isTest(a) ? (bn ? 'পরীক্ষা' : 'Test')
    : isUrgent(a) ? (bn ? 'জরুরি' : 'Urgent')
    : a.zone === 'warning' || a.target === 'p2' ? (bn ? 'গুরুত্বপূর্ণ' : 'Important')
    : isWaiting(a) ? (bn ? 'অপেক্ষমাণ' : 'Waiting')
    : (bn ? 'খবর' : 'Info');
const cleanAlertText = (v?: string | null) =>
  (v ?? '')
    .replace(/[✅⏸️⏸]/gu, '')
    .replace(/\bP[1-5]\b\s*[•·:\-–—]?\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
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
  const load = useCallback(() => { setItems([...alertHistory()].sort((a, b) => b.at - a.at)); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    void db.getFirstAsync<{ value: string }>('SELECT value FROM app_preferences WHERE key = ?', READ_KEY)
      .then((r) => setReadUntil(Number(r?.value) || 0)).catch(() => undefined);
  }, [db]);

  const markAllRead = () => {
    const at = Date.now();
    setReadUntil(at);
    void db.runAsync('INSERT INTO app_preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', READ_KEY, String(at)).catch(() => undefined);
    showSnackbar(bn ? 'সব অ্যালার্ট পঠিত হয়েছে' : 'All alerts marked read', 'success');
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

  // Owner audit 2026-12-22: these tiles counted old alerts ("জরুরি ৭") but opened the live inbox list (0 people).
  // They now show the same live numbers as the bell and the inbox they open.
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const urgentN = ov.data ? (ov.data.urgent_total ?? ov.data.urgent) : 0;
  const waitingN = ov.data?.waiting ?? 0;
  const unread = items.filter((a) => a.at > readUntil).length;
  const count = (val: number, label: string, tone: NocturneContext | 'default', go?: () => void) => (
    <View style={{ flex: 1 }}>
      <GlassCard tone={tone} onPress={go} style={{ alignItems: 'center', paddingVertical: 10 }}>
        <Text style={[s.stat, { color: tone === 'danger' && val ? ctx.danger.hi : pal.textPrimary }]}>{bn ? num(val, true) : val}</Text>
        <Text style={[s.meta, { color: pal.textSecondary }]}>{label}</Text>
      </GlassCard>
    </View>
  );

  return (
    <Page title={bn ? 'অ্যালার্ট' : 'Alerts'} hideHeader onRefresh={() => { reload(); load(); }}>
      <View style={s.row}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.h2, { color: pal.textPrimary }]}>{bn ? 'সব খবর এক জায়গায়' : 'Urgent alerts & notifications'}</Text>
          <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'গোপন কথা তালা-পর্দায় লুকানো থাকে।' : 'Private words stay hidden on the lock screen.'}</Text>
        </View>
        <NocturneButton variant="secondary" size="sm" label={bn ? 'সব পঠিত' : 'Mark read'} onPress={markAllRead} />
      </View>

      {preview ? (
        <HeadsUpCard tone={preview.tone} metaLeft={preview.channel} metaRight={bn ? 'এখনই' : 'now'} title={preview.title} body={preview.body}
          actionLabel={preview.act} onAction={() => { setPreview(null); router.push(preview.go as never); }}
          secondLabel={bn ? 'বন্ধ করুন' : 'Close'} onSecond={() => setPreview(null)} isPrivate={preview.priv} priorityBadge={preview.prio} />
      ) : null}

      <GlassCard tone="gold" style={{ gap: 7 }}>
        <Text style={[s.goldHead, { color: ctx.gold.hi }]}>{bn ? 'অ্যালার্ম ঠিক বাজে কিনা দেখুন' : 'Check that the alarm rings'}</Text>
        <NocturneButton variant="secondary" size="sm" icon="bell" label={bn ? 'ফোনে আসল জরুরি অ্যালার্ম বাজিয়ে দেখুন' : 'Ring the real urgent alarm on the phone'}
          onPress={() => { testAlert(); showSnackbar(bn ? 'অ্যালার্ম বাজানো হয়েছে' : 'Alarm sent', 'info'); setTimeout(load, 800); }} />
      </GlassCard>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {count(urgentN, bn ? 'জরুরি' : 'Urgent', urgentN ? 'danger' : 'default', () => router.push({ pathname: '/inbox', params: { view: 'urgent' } } as never))}
        {count(waitingN, bn ? 'উত্তর বাকি' : 'Waiting', 'default', () => router.push({ pathname: '/inbox', params: { view: 'waiting' } } as never))}
        {count(unread, bn ? 'না-পড়া খবর' : 'Unread news', 'default')}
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
        {items.map((a) => {
          const title = cleanAlertText(a.title) || (bn ? 'খবর' : 'Alert');
          const sub = cleanAlertText(a.sub);
          const body = cleanAlertText(a.text) || (bn ? 'খুলে দেখুন' : 'Open to see');
          return (
            <Pressable key={`${a.id}-${a.at}`} accessibilityRole="button" accessibilityLabel={`${title}. ${body}`} onPress={() => open(a)}>
              <HeadsUpCard
                tone={toneOf(a)}
                metaLeft={[prioOf(a, bn), sub].filter(Boolean).join(' • ')}
                metaRight={formatBangladeshDateTime(new Date(a.at), bn ? 'bn' : 'en')}
                title={title}
                body={body}
                actionLabel={bn ? 'খুলুন →' : 'Open →'}
                onAction={() => open(a)}
                priorityBadge={a.at > readUntil ? (bn ? 'নতুন' : 'New') : undefined}
                read={a.at <= readUntil}
              />
            </Pressable>
          );
        })}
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
