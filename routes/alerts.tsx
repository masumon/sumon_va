import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { num } from '../src/va/bd';
import { useHealth } from '../src/va/useHealth';
import { Page } from '../src/va/Page';
import { parseOpenPath } from '../src/va/deepLink';
import { alertHistory, clearAlertHistory, type AlertHistoryItem } from '../modules/va-bridge';

const SEV = {
  critical: { tone: 'danger' as const, bn: 'গুরুতর', en: 'Serious', icon: 'alert-circle' as const },
  warn: { tone: 'warning' as const, bn: 'সতর্কতা', en: 'Warning', icon: 'alert' as const },
  info: { tone: 'neutral' as const, bn: 'তথ্য', en: 'Info', icon: 'information-outline' as const },
};
const isUrgent = (a: AlertHistoryItem) => /জরুরি|urgent/iu.test(`${a.title} ${a.sub} ${a.target}`);
const isWaiting = (a: AlertHistoryItem) => !isUrgent(a) && /অপেক্ষ|waiting|খসড়া|draft|উত্তর বাকি/iu.test(`${a.title} ${a.text} ${a.sub} ${a.target}`);

/** The notification centre: what is wrong right now, and below it everything the phone has alerted about. */
export default function AlertsScreen() {
  const { bn, colors, language } = useKit();
  const { showSnackbar } = useAppFeedback();
  const { issues, reload } = useHealth();
  const [items, setItems] = useState<AlertHistoryItem[]>([]);
  const [confirm, setConfirm] = useState(false);
  const load = useCallback(() => { setItems([...alertHistory()].sort((a, b) => b.at - a.at)); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Every alert opens its place: the destination stamped on it (its chat,
  // tasks, digest, … — validated, never an arbitrary route), else the page
  // a phone-made problem is about, else the right inbox list (never a dead tap).
  const open = (a: AlertHistoryItem) => {
    const dest = parseOpenPath(a.open);
    if (dest) { router.push(dest as never); return; }
    if (a.id === 'problem-401') { router.push('/login' as never); return; }
    if (a.id.startsWith('problem-')) { router.push('/health' as never); return; }
    if (a.id.startsWith('owner-wa-sms-')) { router.push('/setup' as never); return; }
    router.push({ pathname: '/inbox', params: { view: a.target === 'p1' ? 'urgent' : 'waiting' } } as never);
  };

  const groups = [
    { key: 'urgent', bn: 'জরুরি', en: 'Urgent', items: items.filter(isUrgent) },
    { key: 'waiting', bn: 'অপেক্ষমাণ', en: 'Waiting', items: items.filter(isWaiting) },
    { key: 'general', bn: 'সাধারণ', en: 'General', items: items.filter((a) => !isUrgent(a) && !isWaiting(a)) },
  ];
  const renderAlert = (a: AlertHistoryItem) => {
    const urgent = isUrgent(a);
    return (
      <Pressable key={`${a.id}-${a.at}`} accessibilityRole="button" accessibilityLabel={`${a.title}. ${a.text}`} onPress={() => open(a)}
        style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1, padding: 16, minHeight: 72, borderRadius: 26, borderWidth: urgent ? 2 : 1, borderColor: urgent ? colors.danger : colors.border, backgroundColor: colors.surface, gap: 4 })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppIcon name={urgent ? 'alert-octagon-outline' : 'bell-outline'} size={22} color={urgent ? colors.danger : colors.textMuted} />
          <Text numberOfLines={2} style={{ flex: 1, fontWeight: '700', fontSize: 15, color: urgent ? colors.danger : colors.textPrimary }}>{a.title}</Text>
          {urgent ? <AppBadge tone="danger" label={bn ? 'জরুরি' : 'Urgent'} /> : null}
        </View>
        {a.text ? <Text numberOfLines={3} style={{ color: colors.textSecondary, lineHeight: 21 }}>{a.text}</Text> : null}
        <Text style={{ color: colors.textMuted, fontSize: 12.5 }}>{[a.sub, formatBangladeshDateTime(new Date(a.at), language)].filter(Boolean).join(' · ')}</Text>
      </Pressable>
    );
  };

  return (
    <Page title={bn ? 'বিজ্ঞপ্তি' : 'Notifications'} subtitle={bn ? 'জরুরি খবর আগে, তারপর অপেক্ষমাণ ও সাধারণ' : 'Urgent first, then waiting and general'} onRefresh={() => { reload(); load(); }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {groups.map((g) => {
          const box = { flex: 1, minHeight: 68, justifyContent: 'center', alignItems: 'center', padding: 10, borderRadius: 20, backgroundColor: g.key === 'urgent' && g.items.length ? colors.surfaceMuted : colors.surface, borderWidth: 1, borderColor: g.key === 'urgent' && g.items.length ? colors.danger : colors.border } as const;
          const inner = (
            <>
              <Text style={{ fontSize: 22, fontWeight: '800', color: g.key === 'urgent' && g.items.length ? colors.danger : colors.textPrimary }}>{num(g.items.length, bn)}</Text>
              <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textSecondary }}>{bn ? g.bn : g.en}</Text>
            </>
          );
          // জরুরি / অপেক্ষমাণ বাক্সে চাপলে বার্তার বাক্সের সেই তালিকা খোলে।
          return g.key === 'urgent' || g.key === 'waiting' ? (
            <Pressable key={g.key} accessibilityRole="button" accessibilityLabel={`${bn ? g.bn : g.en} ${num(g.items.length, bn)}`} onPress={() => router.push({ pathname: '/inbox', params: { view: g.key } } as never)} style={({ pressed }) => [box, pressed && { opacity: 0.75 }]}>
              {inner}
            </Pressable>
          ) : (
            <View key={g.key} style={box}>{inner}</View>
          );
        })}
      </View>
      <Text style={{ fontWeight: '800', fontSize: 17, color: colors.textPrimary }}>{bn ? 'এখনকার সমস্যা' : 'Problems right now'}</Text>
      {issues.length === 0 ? <EmptyNote icon="check-circle-outline" text={bn ? 'এখন কোনো সমস্যা নেই ✓' : 'No problems right now ✓'} /> : null}
      {issues.map((i) => {
        const s = SEV[i.severity];
        const tint = i.severity === 'critical' ? colors.danger : i.severity === 'warn' ? colors.warning : colors.info;
        return (
          <Pressable key={i.key} accessibilityRole="button" accessibilityLabel={`${bn ? s.bn : s.en}: ${bn ? i.bn : i.en}`} onPress={() => router.push('/health' as never)} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <AppIcon name={s.icon} size={24} color={tint} />
                <Text style={{ flex: 1, fontWeight: '700', color: colors.textPrimary }}>{bn ? i.bn : i.en}</Text>
                <AppBadge tone={s.tone} label={bn ? s.bn : s.en} />
              </View>
              <Text style={{ marginTop: 6, color: colors.textSecondary, lineHeight: 21 }}>{bn ? i.whyBn : i.whyEn}</Text>
            </Card>
          </Pressable>
        );
      })}

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
        <Text style={{ fontWeight: '800', fontSize: 17, color: colors.textPrimary }}>{bn ? 'আগের খবর' : 'Past news'}</Text>
        {items.length > 0 ? <AppButton variant="secondary" icon="trash-can-outline" label={bn ? 'সব মুছুন' : 'Clear all'} onPress={() => setConfirm(true)} /> : null}
      </View>
      {items.length === 0 ? <EmptyNote icon="bell-outline" text={bn ? 'এখনও কোনো খবর আসেনি' : 'No news yet'} /> : null}
      {groups.filter((g) => g.items.length > 0).map((g) => (
        <View key={g.key} style={{ gap: 10 }}>
          <Text style={{ fontWeight: '800', fontSize: 16, color: g.key === 'urgent' ? colors.danger : colors.textPrimary }}>{bn ? `${g.bn} (${num(g.items.length, bn)})` : `${g.en} (${g.items.length})`}</Text>
          {g.items.map(renderAlert)}
        </View>
      ))}

      <AppConfirmDialog visible={confirm} danger icon="trash-can-outline" title={bn ? 'সব খবরের তালিকা মুছবেন?' : 'Clear the news list?'} description={bn ? 'শুধু এই তালিকা মুছবে। বার্তাগুলো যেমন আছে তেমনই থাকবে।' : 'Only this list is cleared. Your messages stay as they are.'}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'মুছুন' : 'Clear'} onCancel={() => setConfirm(false)}
        onConfirm={() => { setConfirm(false); const ok = clearAlertHistory(); load(); showSnackbar(ok ? (bn ? 'মোছা হয়েছে' : 'Cleared') : (bn ? 'মোছা যায়নি' : 'Could not clear'), ok ? 'success' : 'info'); }} />
    </Page>
  );
}
