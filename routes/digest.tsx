import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { EmptyNote, useKit } from '../src/ui/AppKit';
import { ContextBadge, GlassCard, HeroBento } from '../src/ui/nocturne/NocturnePrimitives';
import { Pill, Section, useKitColors } from '../src/va/ui/Kit';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { fonts } from '../src/theme';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { buildDigest, costLineBn, digestPendingItems, loadServerDigest } from '../src/va/digest';

/**
 * সকালের সারাংশ (Nocturne Kit): সার্ভারের লেখা সারাংশই আসল (GET /admin/wa/digest/latest)।
 * সেটা থাকলে শুধু সেটাই দেখানো হয় — না থাকলে অ্যাপের আনুমানিক হিসাব সৎভাবে দেখায়।
 */
export default function DigestScreen() {
  const { bn, language } = useKit();
  const { pal, ctx, soft } = useKitColors();
  const rep = useLoad(() => va.report(7), 'report-7', 60000);
  const sent = useLoad(() => va.sentAudit(30), 'sent-audit-30', 60000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);
  const latest = useLoad(loadServerDigest, 'digest-latest', 60000);
  const loading = (rep.loading && !rep.data) || (sent.loading && !sent.data) || (latest.loading && !latest.data);
  const serverLines = (latest.data?.lines ?? [])
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 1);
  const serverDigest = serverLines.length > 0;
  const pendingItems = digestPendingItems(latest.data ?? null);
  const digestTime = cfg.data?.config?.notify?.digest_time ?? '08:00';
  const d = rep.data && sent.data ? buildDigest({
    report: rep.data,
    sent30: sent.data,
    digestTime,
  }) : null;
  const hasContent = serverDigest || !!d;
  const error = hasContent ? null : (rep.error ?? sent.error ?? latest.error);

  const statBox = (val: string, label: string, tone: 'emerald' | 'gold' | 'ocean', href: string) => (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(href as never)}
      style={({ pressed }) => [
        s.stat,
        { backgroundColor: soft, borderColor: ctx[tone].border },
        pressed && { opacity: 0.78 },
      ]}
    >
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[s.statVal, { color: ctx[tone].hi }]}>{val}</Text>
      <Text numberOfLines={2} style={[s.statLbl, { color: pal.textSecondary }]}>{label}</Text>
    </Pressable>
  );

  return (
    <Page
      title={bn ? 'সকালের সারাংশ' : 'Morning summary'}
      subtitle={bn ? 'গতকাল কী হলো, আজ কী বাকি' : 'Yesterday and today'}
      back={bn ? 'হোম' : 'Home'}
      onRefresh={() => { void rep.reload(); void sent.reload(); void latest.reload(); }}
      refreshing={(rep.loading || sent.loading || latest.loading) && hasContent}
    >
      <HeroBento style={{ gap: 10 }}>
        <View style={s.row}>
          <View style={[s.heroIcon, { backgroundColor: ctx.gold.soft, borderColor: ctx.gold.border }]}>
            <AppIcon name="weather-sunset-up" size={22} color={ctx.gold.hi} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[s.heroTitle, { color: pal.textPrimary }]}>{bn ? 'সকালের সারাংশ' : 'Morning summary'}</Text>
            <Text style={[s.hint, { color: pal.textSecondary }]}>
              {bn ? `প্রতিদিন সকাল ${num(digestTime, true)}টায় প্রস্তুত হয়` : `Prepared daily at ${digestTime}`}
            </Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => router.push('/settings' as never)}>
            <ContextBadge tone="gold" label={bn ? 'সময় বদলান' : 'Change time'} />
          </Pressable>
        </View>
        {d ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {statBox(formatBangladeshNumber(d.freeRemaining, language), bn ? 'আজ আরও বিনা খরচে লেখা যাবে (উত্তর)' : 'Free replies left', 'emerald', '/sent-audit')}
            {statBox(formatBangladeshNumber(d.sent30, language), bn ? '৩০ দিনে উত্তর' : 'Replies in 30 days', 'ocean', '/sent-audit')}
          </View>
        ) : null}
      </HeroBento>

      <Status loading={loading} error={error} onRetry={() => { void rep.reload(); void sent.reload(); void latest.reload(); }} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />

      {serverDigest ? (
        <Section tone="emerald" icon="newspaper-variant-outline" title={bn ? 'সহকারীর পাঠানো সকালের সারাংশ' : 'Morning summary from assistant'}>
          {serverLines.map((l, i) => (
            <View key={i} style={s.bulletRow}>
              <View style={[s.dot, { backgroundColor: ctx.emerald.base }]} />
              <Text style={[s.body, { color: pal.textPrimary, flex: 1 }]}>{l}</Text>
            </View>
          ))}
          {latest.data?.cost_note ? (
            <Text style={[s.hint, { color: pal.textSecondary, marginTop: 4 }]}>{latest.data.cost_note}</Text>
          ) : null}
          <Pill tone="soft" icon="checkbox-marked-circle-outline" label={bn ? 'সব বাকি কাজ দেখুন' : 'See pending tasks'} onPress={() => router.push('/tasks' as never)} />
        </Section>
      ) : d ? (
        <Section tone="emerald" icon="newspaper-variant-outline" title={bn ? 'আজকের সারাংশ' : "Today's summary"}>
          {d.lines.map((l, i) => (
            <View key={i} style={s.bulletRow}>
              <View style={[s.dot, { backgroundColor: ctx.emerald.base }]} />
              <Text style={[s.body, { color: pal.textPrimary, flex: 1 }]}>{l}</Text>
            </View>
          ))}
          <Text style={[s.hint, { color: pal.textMuted }]}>
            {bn ? 'সহকারীর পাঠানো সকালের সারাংশ এখনো আসেনি — অ্যাপ নিজে আনুমানিক হিসাব দেখাচ্ছে।' : 'Morning summary from server has not arrived yet — showing app estimate.'}
          </Text>
          <Pill tone="soft" icon="checkbox-marked-circle-outline" label={bn ? 'সব বাকি কাজ দেখুন' : 'See pending tasks'} onPress={() => router.push('/tasks' as never)} />
        </Section>
      ) : null}

      {pendingItems.length > 0 ? (
        <Section tone="gold" icon="clipboard-list-outline" title={bn ? 'আজ বাকি' : 'Still left today'}>
          {pendingItems.map((it, i) => (
            <GlassCard key={i} onPress={() => router.push('/pending' as never)} style={{ paddingVertical: 10 }}>
              <Text style={[s.itemTitle, { color: pal.textPrimary }]}>{it.title}</Text>
              {it.detail ? <Text style={[s.hint, { color: pal.textSecondary, marginTop: 2 }]}>{it.detail}</Text> : null}
            </GlassCard>
          ))}
          <Pill tone="neutral" icon="arrow-right" label={bn ? 'সব বাকি কাজ দেখুন' : 'See everything pending'} onPress={() => router.push('/pending' as never)} />
        </Section>
      ) : null}

      {!serverDigest && d ? (
        <Section fold icon="cash" title={bn ? 'WhatsApp খরচ' : 'WhatsApp cost'}>
          <Text style={[s.body, { color: pal.textPrimary }]}>{costLineBn(d)}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {statBox(formatBangladeshNumber(d.sent30, language), bn ? '৩০ দিনে উত্তর' : '30d replies', 'ocean', '/sent-audit')}
            {statBox(formatBangladeshNumber(d.freeRemaining, language), bn ? 'ফ্রি বাকি' : 'Free left', 'emerald', '/sent-audit')}
            {statBox(`৳${num(d.costTaka30.toFixed(2), bn)}`, bn ? 'মোট খরচ' : 'Total cost', 'gold', '/sent-audit')}
          </View>
          <Text style={[s.hint, { color: pal.textMuted }]}>
            {bn ? 'মাসে প্রথম ১,০০০টি WhatsApp উত্তর ফ্রি। ফ্রি বাকির হিসাবটি আনুমানিক।' : 'First 1,000 WhatsApp replies a month are free (estimate).'}
          </Text>
        </Section>
      ) : null}

      {!hasContent && !loading ? (
        <EmptyNote icon="weather-sunny" text={bn ? 'সারাংশ এখনো তৈরি হয়নি। একটু পরে আবার দেখুন।' : 'Summary is not ready yet.'} />
      ) : null}
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroIcon: { width: 42, height: 42, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontSize: 17, lineHeight: 23, fontFamily: fonts.displayBold },
  itemTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.bold },
  body: { fontSize: 13.5, lineHeight: 21, fontFamily: fonts.medium },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: fonts.medium },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 8 },
  stat: { flex: 1, minWidth: 0, borderRadius: 14, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center', gap: 2 },
  statVal: { fontSize: 18, lineHeight: 24, fontFamily: fonts.displayBold },
  statLbl: { fontSize: 11, lineHeight: 15, fontFamily: fonts.semibold, textAlign: 'center' },
});
