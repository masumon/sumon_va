import { View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { Hero, HeroStat } from '../src/va/Hero';
import { StatTile, TileGrid } from '../src/va/StatTile';
import { num } from '../src/va/bd';
import { buildDigest, costLineBn, digestPendingItems, loadServerDigest } from '../src/va/digest';

/**
 * Phase 7 — সকালের ডাইজেস্ট: সার্ভারের লেখা সারাংশই আসল (GET /admin/wa/digest/latest)।
 * সেটা থাকলে শুধু সেটাই দেখানো হয় — অ্যাপ নিজে আর তৃতীয় কোনো সারাংশ বানায় না।
 * সার্ভারের সারাংশ না থাকলে (খালি, বা পুরোনো সার্ভারে এন্ডপয়েন্ট নেই) অ্যাপের
 * হিসাব দেখানো হয়, আর সত্যি করে লেখা থাকে এটা অ্যাপের আনুমানিক হিসাব।
 * ডাইজেস্টের বাকি তালিকা (window-rescue আইটেমসহ) সার্ভার দিলে এখানে দেখানো হয়।
 */
export default function DigestScreen() {
  const { bn, colors, language } = useKit();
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
  const d = rep.data && sent.data ? buildDigest({
    report: rep.data,
    sent30: sent.data,
    digestTime: cfg.data?.config?.notify?.digest_time ?? '08:00',
  }) : null;
  const hasContent = serverDigest || !!d;
  const error = hasContent ? null : (rep.error ?? sent.error ?? latest.error);

  return (
    <Page title={bn ? 'সকালের সারাংশ' : 'Morning summary'} subtitle={bn ? 'গতকাল কী হলো, আজ কী বাকি' : 'Yesterday and today'} back={bn ? 'হোম' : 'Home'} onRefresh={() => { void rep.reload(); void sent.reload(); void latest.reload(); }} refreshing={(rep.loading || sent.loading || latest.loading) && hasContent}>
      <Hero icon="weather-sunny" title={bn ? 'সকালের সারাংশ' : 'Morning summary'} subtitle={bn ? 'কী করবেন? আগে আজকের বাকি কাজ দেখুন, তারপর খরচের হিসাব।' : 'See what is left today, then the cost.'}>
        {d ? (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <HeroStat value={formatBangladeshNumber(d.freeRemaining, language)} label={bn ? 'এ মাসে বিনা খরচে আরও যত উত্তর যাবে' : 'Free replies left'} onPress={() => router.push('/sent-audit' as never)} />
            <HeroStat value={formatBangladeshNumber(d.sent30, language)} label={bn ? '৩০ দিনে উত্তর' : 'Replies in 30 days'} onPress={() => router.push('/sent-audit' as never)} />
          </View>
        ) : null}
      </Hero>
      <Status loading={loading} error={error} onRetry={() => { void rep.reload(); void sent.reload(); void latest.reload(); }} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {serverDigest ? (
        <Card title={bn ? 'সহকারীর পাঠানো সকালের সারাংশ' : 'Morning summary from the assistant system'} onPress={() => router.push('/pending' as never)}>
          {serverLines.map((l, i) => (
            <Text key={i} style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary, marginBottom: 4 }}>• {l}</Text>
          ))}
          {latest.data?.cost_note ? (
            <Text style={{ fontSize: 13, lineHeight: 20, color: colors.textSecondary, marginTop: 6 }}>{latest.data.cost_note}</Text>
          ) : null}
        </Card>
      ) : d ? (
        <Card title={bn ? 'আজকের সারাংশ' : "Today's summary"} onPress={() => router.push('/pending' as never)}>
          {d.lines.map((l, i) => (
            <Text key={i} style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary, marginBottom: 4 }}>• {l}</Text>
          ))}
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.textMuted, marginTop: 6 }}>
            {bn ? 'সহকারীর পাঠানো সকালের সারাংশ এখনো আসেনি — অ্যাপ নিজে হিসাব করে দেখাচ্ছে, সংখ্যাগুলো আনুমানিক।' : 'The assistant system morning summary has not arrived yet — the app computed this itself, so the numbers are estimates.'}
          </Text>
        </Card>
      ) : null}
      {pendingItems.length > 0 ? (
        <Card title={bn ? 'আজ বাকি' : 'Still left today'} onPress={() => router.push('/pending' as never)}>
          {pendingItems.map((it, i) => (
            <Text key={i} style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary, marginBottom: 4 }}>
              • {it.title}{it.detail ? ` — ${it.detail}` : ''}
            </Text>
          ))}
          <View style={{ marginTop: 8 }}>
            <AppButton variant="secondary" label={bn ? 'সব বাকি কাজ দেখুন' : 'See everything pending'} onPress={() => router.push('/pending' as never)} />
          </View>
        </Card>
      ) : null}
      {!serverDigest && d ? (
        <Card title={bn ? 'WhatsApp খরচ' : 'WhatsApp cost'}>
          <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary }}>{costLineBn(d)}</Text>
          <View style={{ marginTop: 12 }}>
            <TileGrid>
              <StatTile icon="send-check-outline" label={bn ? 'গত ৩০ দিনে উত্তর' : 'Replies in 30 days'} value={formatBangladeshNumber(d.sent30, language)} onPress={() => router.push('/sent-audit' as never)} />
              <StatTile icon="gift-outline" label={bn ? 'বিনা খরচের উত্তর বাকি (আনুমানিক)' : 'Free left (estimate)'} value={formatBangladeshNumber(d.freeRemaining, language)} onPress={() => router.push('/sent-audit' as never)} />
              <StatTile icon="cash" label={bn ? 'মোট খরচ' : 'Total cost'} value={`৳${num(d.costTaka30.toFixed(2), bn)}`} onPress={() => router.push('/sent-audit' as never)} />
            </TileGrid>
          </View>
          <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 8 }}>
            {bn ? 'মাসে প্রথম ১,০০০টি WhatsApp উত্তর ফ্রি। ফ্রি বাকির হিসাবটি আনুমানিক।' : 'First 1,000 WhatsApp replies a month are free. Free left is an estimate.'}
          </Text>
        </Card>
      ) : null}
      {!hasContent && !loading ? (
        <EmptyNote icon="weather-sunny" text={bn ? 'সারাংশ এখনো তৈরি হয়নি। একটু পরে আবার দেখুন।' : 'Summary is not ready yet.'} />
      ) : null}
    </Page>
  );
}
