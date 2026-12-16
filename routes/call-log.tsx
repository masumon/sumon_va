import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { AppBadge } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, ChipGroup, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero } from '../src/va/Hero';
import { Page, Status } from '../src/va/Page';

const CH_BN: Record<string, string> = {
  notif: 'ফোনের অ্যাপ',
  sms: 'সিম কল',
  whatsapp: 'WhatsApp Business (Co Existence)',
  telegram: 'Telegram',
  call: 'সিম কল',
};

type Filter = 'all' | 'missed' | 'answered';

/** কলের হিসাব: who called, who was missed, and how long each answered call lasted. Search and filter on the phone. */
export default function CallLogScreen() {
  const { bn, colors, language } = useKit();
  const st = useLoad(() => va.callLog(30), 'call-log', 20000);
  const d = st.data;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const missedCount = d?.items.filter((i) => i.missed).length ?? 0;
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (d?.items ?? []).filter((it) =>
      (filter === 'all' || (filter === 'missed' ? it.missed : !it.missed)) &&
      (!q || it.name.toLowerCase().includes(q) || (CH_BN[it.channel] ?? it.channel).toLowerCase().includes(q)));
  }, [d, query, filter]);

  return (
    <Page title={bn ? 'কলের হিসাব' : 'Call records'} subtitle={bn ? 'আসা, যাওয়া ও মিসড কল' : 'Incoming, outgoing and missed calls'} back={bn ? 'আরও' : 'More'} onRefresh={st.reload} refreshing={st.loading && !!d} bottomPadding={48}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {d ? (
        <>
          <Hero icon="phone-outline" eyebrow={bn ? 'শেষ ৩০ দিন' : 'Last 30 days'}
            title={bn ? `মোট ${formatBangladeshNumber(d.total, language)}টি কল` : `${d.total} calls`}
            subtitle={bn ? `মিসড কল ${formatBangladeshNumber(missedCount, language)}টি। নাম লিখে খুঁজতে পারেন, বা নিচে ছেঁকে দেখতে পারেন।` : `${missedCount} missed. Search by name, or filter below.`} />
          <AppTextInput
            value={query}
            onChangeText={setQuery}
            placeholder={bn ? 'নাম দিয়ে খুঁজুন…' : 'Search by name…'}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={bn ? 'কল খুঁজুন' : 'Search calls'}
            style={{ minHeight: 56, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.textPrimary, paddingHorizontal: 20, fontSize: 15.5 }}
          />
          <ChipGroup<Filter>
            options={['all', 'missed', 'answered']}
            value={filter}
            labelOf={(f) => (f === 'all' ? (bn ? 'সব কল' : 'All') : f === 'missed' ? (bn ? 'শুধু মিসড' : 'Missed only') : (bn ? 'কথা হয়েছে' : 'Answered'))}
            onChange={(f) => { if (f) setFilter(f); }}
          />
          <Card icon="format-list-bulleted" title={bn ? 'কলের তালিকা' : 'Calls'}>
            {items.length === 0 ? (
              <EmptyNote icon="phone-outline" text={d.items.length === 0
                ? (bn ? 'এই সময়ে কোনো কলের হিসাব নেই।' : 'No call records in this period.')
                : (bn ? 'কিছু পাওয়া যায়নি। অন্য নামে খুঁজুন, বা “সব কল” বেছে নিন।' : 'Nothing found. Try another name, or choose “All”.')} />
            ) : (
              <View style={{ gap: 14 }}>
                {items.map((it, i) => {
                  let when = it.at;
                  try { if (it.at) when = formatBangladeshDateTime(it.at, language); } catch { /* keep raw */ }
                  const ch = bn ? (CH_BN[it.channel] ?? 'অন্য মাধ্যম') : it.channel;
                  return (
                    <Pressable key={`${it.at}-${i}`} accessibilityRole="button" accessibilityLabel={it.name} onPress={() => router.push({ pathname: '/inbox', params: { view: 'all' } } as never)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12 }, pressed && { opacity: 0.7 }]}>
                      <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
                        <AppIcon name={it.missed ? 'phone-missed' : 'phone-outline'} size={24} color={it.missed ? colors.danger : colors.primary} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={2} style={{ fontWeight: '800', fontSize: 15.5, lineHeight: 22, color: colors.textPrimary }}>{it.name}</Text>
                        <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>
                          {[it.duration_text, when, ch].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                      <AppBadge tone={it.missed ? 'danger' : 'success'} label={it.missed ? (bn ? 'মিসড' : 'Missed') : (bn ? 'কথা হয়েছে' : 'Answered')} />
                    </Pressable>
                  );
                })}
              </View>
            )}
          </Card>
        </>
      ) : null}
    </Page>
  );
}
