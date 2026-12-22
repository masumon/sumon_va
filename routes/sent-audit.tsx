/**
 * যা পাঠানো হয়েছে — the single send ledger (N5): what the assistant sent, to whom, by which road
 * (WhatsApp Business through the server / the phone's own app / Telegram-email), and whether it arrived.
 * A reply the assistant held back because the same words had just gone out is marked so. Search on the phone.
 */
import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { fonts } from '../src/theme';
import { ContextBadge, GlassCard, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { NocturneIcon } from '../src/ui/nocturne/NocturneIcons';
import type { NocturneContext } from '../src/theme/nocturne';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { va, type SentPath } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';

const CH_BN: Record<string, string> = {
  whatsapp: 'WhatsApp', telegram: 'Telegram', sms: 'SMS', notif: 'ফোনের অ্যাপ',
  email: 'ইমেইল', webhook: 'অন্য সংযোগ', call: 'কল',
};
const STATUS_BN: Record<string, { bn: string; en: string; tone: NocturneContext | 'muted' }> = {
  sent: { bn: 'পাঠানো হয়েছে', en: 'Sent', tone: 'emerald' },
  delivered: { bn: 'পৌঁছেছে', en: 'Delivered', tone: 'emerald' },
  queued: { bn: 'পাঠানোর অপেক্ষায়', en: 'Waiting to send', tone: 'gold' },
  sending: { bn: 'যাচ্ছে', en: 'Sending', tone: 'gold' },
  failed: { bn: 'পাঠানো যায়নি', en: 'Failed', tone: 'danger' },
  draft: { bn: 'খসড়া', en: 'Draft', tone: 'ocean' },
  skipped: { bn: 'বাদ দেওয়া হয়েছে', en: 'Skipped', tone: 'muted' },
  discarded: { bn: 'বাতিল করা হয়েছে', en: 'Discarded', tone: 'muted' },
};
const PATH_BN: Record<SentPath, { bn: string; en: string; tone: NocturneContext | 'muted' }> = {
  business: { bn: 'WhatsApp Business', en: 'WhatsApp Business', tone: 'emerald' },
  phone: { bn: 'ফোনের নিজের অ্যাপ', en: 'Phone’s own app', tone: 'ocean' },
  other: { bn: 'Telegram/ইমেইল', en: 'Telegram/e-mail', tone: 'gold' },
  none: { bn: 'যায়নি', en: 'Not sent', tone: 'muted' },
};

export default function SentAuditScreen() {
  const { bn, pal, ctx } = useNocturnePalette();
  const st = useLoad(() => va.sentAudit(7), 'sent-audit', 20000);
  const d = st.data;
  const [query, setQuery] = useState('');
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (d?.items ?? []).filter((it) =>
      !q || it.to.toLowerCase().includes(q) || it.preview.toLowerCase().includes(q) ||
      (CH_BN[it.channel] ?? it.channel).toLowerCase().includes(q));
  }, [d, query]);
  const paths = (['business', 'phone', 'other', 'none'] as SentPath[]).filter((p) => (d?.by_path?.[p] ?? 0) > 0);

  return (
    <Page title={bn ? 'যা পাঠানো হয়েছে' : 'What was sent'} subtitle={bn ? 'একটাই খাতা — কোন পথে গেছে সহ' : 'One ledger — with the road taken'} back={bn ? 'সহকারীর হিসাব' : 'Brain'} onRefresh={st.reload} refreshing={st.loading && !!d} bottomPadding={48}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {d ? (
        <>
          <GlassCard tone="emerald" style={{ gap: 6 }}>
            <Text style={[s.eyebrow, { color: ctx.emerald.hi }]}>{bn ? 'শেষ ৭ দিন' : 'Last 7 days'}</Text>
            <Text style={[s.h2, { color: pal.textPrimary }]}>{bn ? `মোট ${num(d.total, true)}টি বার্তা` : `${d.total} messages`}</Text>
            <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'একই উত্তর একজনের কাছে দুইবার যায় না — কোন পথেই হোক।' : 'The same reply never goes twice to one person — whatever the road.'}</Text>
            {paths.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {paths.map((p) => <ContextBadge key={p} tone={PATH_BN[p].tone} label={`${bn ? PATH_BN[p].bn : PATH_BN[p].en}: ${bn ? num(d.by_path?.[p] ?? 0, true) : d.by_path?.[p] ?? 0}`} />)}
              </View>
            ) : null}
          </GlassCard>
          <View style={[s.search, { borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]}>
            <NocturneIcon name="search" size={16} color={pal.textMuted} />
            <TextInput value={query} onChangeText={setQuery} placeholder={bn ? 'কার কাছে পাঠানো হয়েছে খুঁজুন…' : 'Search who received it…'} placeholderTextColor={pal.textMuted}
              accessibilityLabel={bn ? 'পাঠানো বার্তা খুঁজুন' : 'Search sent messages'} style={[s.searchInput, { color: pal.textPrimary }]} />
          </View>
          {items.length === 0 ? (
            <GlassCard><Text style={[s.body, { color: pal.textSecondary }]}>{d.items.length === 0
              ? (bn ? 'এই সময়ে কিছু পাঠানো হয়নি।' : 'Nothing was sent in this period.')
              : (bn ? 'কিছু পাওয়া যায়নি। অন্য নামে খুঁজুন।' : 'Nothing found. Try another name.')}</Text></GlassCard>
          ) : null}
          <View style={{ gap: 8 }}>
            {items.map((it, i) => {
              const stt = STATUS_BN[it.status] ?? { bn: 'অবস্থা জানা নেই', en: 'Unknown', tone: 'muted' as const };
              const path = it.path ? PATH_BN[it.path] : null;
              let when = it.at;
              try { if (it.at) when = formatBangladeshDateTime(it.at, bn ? 'bn' : 'en'); } catch { /* keep raw */ }
              return (
                <GlassCard key={`${it.at}-${i}`} accessibilityLabel={it.to} onPress={() => router.push({ pathname: '/inbox', params: { view: it.status === 'failed' ? 'failed' : 'all' } } as never)} style={{ gap: 4 }}>
                  <View style={s.row}>
                    <Text numberOfLines={1} style={[s.name, { color: pal.textPrimary }]}>{it.to}</Text>
                    <ContextBadge tone={stt.tone} label={bn ? stt.bn : stt.en} />
                  </View>
                  {it.preview ? <Text style={[s.body, { color: pal.textSecondary }]}>{it.preview}</Text> : null}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    {path ? <ContextBadge tone={path.tone} label={bn ? path.bn : path.en} /> : null}
                    {it.dup_skipped ? <ContextBadge tone="muted" label={bn ? 'একই উত্তর আগেই গেছে' : 'Same reply already sent'} /> : null}
                    <Text style={[s.meta, { color: pal.textMuted }]}>{[when, bn ? (CH_BN[it.channel] ?? 'অন্য মাধ্যম') : it.channel, bn ? `খরচ ৳${num(it.cost_taka, true)}` : `cost ৳${it.cost_taka}`].filter(Boolean).join(' · ')}</Text>
                  </View>
                </GlassCard>
              );
            })}
          </View>
        </>
      ) : null}
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  eyebrow: { fontSize: 11, lineHeight: 15, fontFamily: fonts.bold },
  h2: { fontSize: 18, lineHeight: 26, fontFamily: fonts.displayBold },
  name: { flex: 1, fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold },
  body: { fontSize: 12, lineHeight: 18, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.medium },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, minHeight: 44 },
  searchInput: { flex: 1, fontSize: 13, fontFamily: fonts.medium, paddingVertical: 8 },
});
