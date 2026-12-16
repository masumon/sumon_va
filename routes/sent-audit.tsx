import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { AppBadge } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero } from '../src/va/Hero';
import { Page, Status } from '../src/va/Page';

const CH_BN: Record<string, string> = {
  whatsapp: 'WhatsApp', telegram: 'Telegram', sms: 'SMS', notif: 'ফোনের অ্যাপ',
  email: 'ইমেইল', webhook: 'অন্য সংযোগ', call: 'কল',
};
const STATUS_BN: Record<string, { bn: string; en: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  sent: { bn: 'পাঠানো হয়েছে', en: 'Sent', tone: 'success' },
  delivered: { bn: 'পৌঁছেছে', en: 'Delivered', tone: 'success' },
  queued: { bn: 'পাঠানোর অপেক্ষায়', en: 'Waiting to send', tone: 'warning' },
  sending: { bn: 'যাচ্ছে', en: 'Sending', tone: 'warning' },
  failed: { bn: 'পাঠানো যায়নি', en: 'Failed', tone: 'danger' },
  draft: { bn: 'খসড়া', en: 'Draft', tone: 'neutral' },
  skipped: { bn: 'বাদ দেওয়া হয়েছে', en: 'Skipped', tone: 'neutral' },
  discarded: { bn: 'বাতিল করা হয়েছে', en: 'Discarded', tone: 'neutral' },
};

/** যা পাঠানো হয়েছে: what the assistant sent, to whom, and whether it arrived. Search on the phone. */
export default function SentAuditScreen() {
  const { bn, colors, language } = useKit();
  const st = useLoad(() => va.sentAudit(7), 'sent-audit', 20000);
  const d = st.data;
  const [query, setQuery] = useState('');
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (d?.items ?? []).filter((it) =>
      !q || it.to.toLowerCase().includes(q) || it.preview.toLowerCase().includes(q) ||
      (CH_BN[it.channel] ?? it.channel).toLowerCase().includes(q));
  }, [d, query]);

  return (
    <Page title={bn ? 'যা পাঠানো হয়েছে' : 'What was sent'} subtitle={bn ? 'সহকারীর পাঠানো বার্তা' : 'Messages the assistant sent'} back={bn ? 'আরও' : 'More'} onRefresh={st.reload} refreshing={st.loading && !!d} bottomPadding={48}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {d ? (
        <>
          <Hero icon="send-check" eyebrow={bn ? 'শেষ ৭ দিন' : 'Last 7 days'}
            title={bn ? `মোট ${formatBangladeshNumber(d.total, language)}টি বার্তা গেছে` : `${d.total} messages sent`}
            subtitle={bn ? 'কার কাছে পাঠানো হয়েছে, নাম লিখে খুঁজতে পারেন।' : 'Search by who received it.'} />
          <AppTextInput
            value={query}
            onChangeText={setQuery}
            placeholder={bn ? 'কার কাছে পাঠানো হয়েছে খুঁজুন…' : 'Search who received it…'}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={bn ? 'পাঠানো বার্তা খুঁজুন' : 'Search sent messages'}
            style={{ minHeight: 56, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.textPrimary, paddingHorizontal: 20, fontSize: 15.5 }}
          />
          <Card icon="format-list-bulleted" title={bn ? 'পাঠানো বার্তার তালিকা' : 'Sent messages'}>
            {items.length === 0 ? (
              <EmptyNote icon="send-outline" text={d.items.length === 0
                ? (bn ? 'এই সময়ে কিছু পাঠানো হয়নি।' : 'Nothing was sent in this period.')
                : (bn ? 'কিছু পাওয়া যায়নি। অন্য নামে খুঁজুন।' : 'Nothing found. Try another name.')} />
            ) : (
              <View style={{ gap: 14 }}>
                {items.map((it, i) => {
                  const stt = STATUS_BN[it.status] ?? { bn: 'অবস্থা জানা নেই', en: 'Unknown', tone: 'neutral' as const };
                  let when = it.at;
                  try { if (it.at) when = formatBangladeshDateTime(it.at, language); } catch { /* keep raw */ }
                  return (
                    <Pressable key={`${it.at}-${i}`} accessibilityRole="button" accessibilityLabel={it.to} onPress={() => router.push({ pathname: '/inbox', params: { view: it.status === 'failed' ? 'failed' : 'all' } } as never)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }, pressed && { opacity: 0.7 }]}>
                      <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
                        <AppIcon name="send-outline" size={24} color={colors.primary} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={2} style={{ fontWeight: '800', fontSize: 15.5, lineHeight: 22, color: colors.textPrimary }}>{it.to}</Text>
                        {it.preview ? <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 21 }}>{it.preview}</Text> : null}
                        <Text style={{ color: colors.textMuted, fontSize: 12.5, lineHeight: 18 }}>
                          {[when, bn ? (CH_BN[it.channel] ?? 'অন্য মাধ্যম') : it.channel, bn ? `খরচ ৳${formatBangladeshNumber(it.cost_taka, language)}` : `cost ৳${it.cost_taka}`].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                      <AppBadge tone={stt.tone} label={bn ? stt.bn : stt.en} />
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
