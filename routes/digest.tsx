import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { Hero, HeroStat } from '../src/va/Hero';
import { StatTile, TileGrid } from '../src/va/StatTile';
import { num } from '../src/va/bd';
import { buildDigest, costLineBn } from '../src/va/digest';

/**
 * Phase 7 — সকালের ডাইজেস্ট: গতকাল কী হলো, আজ কী বাকি, খরচের হিসাব।
 * ডেটা আগের এন্ডপয়েন্টগুলো থেকে (report + sent-audit); সার্ভারের লেখা ডাইজেস্ট
 * (GET /admin/wa/digest/latest) থাকলে সেটাও উপরে দেখানো হয়।
 */
export default function DigestScreen() {
  const { bn, colors, language } = useKit();
  const rep = useLoad(() => va.report(7), 'report-7', 60000);
  const sent = useLoad(() => va.sentAudit(30), 'sent-audit-30', 60000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);
  const latest = useLoad(() => va.digestLatest(), 'digest-latest', 60000);
  const loading = (rep.loading && !rep.data) || (sent.loading && !sent.data);
  const error = rep.data && sent.data ? null : (rep.error ?? sent.error);
  const d = rep.data && sent.data ? buildDigest({
    report: rep.data,
    sent30: sent.data,
    digestTime: cfg.data?.config?.notify?.digest_time ?? '08:00',
  }) : null;

  return (
    <Page title={bn ? 'সকালের হিসাব' : 'Morning digest'} subtitle={bn ? 'গতকাল কী হলো, আজ কী বাকি' : 'Yesterday and today'} back={bn ? 'হোম' : 'Home'} onRefresh={() => { void rep.reload(); void sent.reload(); void latest.reload(); }} refreshing={(rep.loading || sent.loading || latest.loading) && !!d}>
      <Hero icon="weather-sunny" title={bn ? 'সকালের সারাংশ' : 'Morning summary'} subtitle={bn ? 'কী করবেন? আগে আজকের বাকি কাজ দেখুন, তারপর খরচের হিসাব।' : 'See what is left today, then the cost.'}>
        {d ? (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <HeroStat value={formatBangladeshNumber(d.freeRemaining, language)} label={bn ? 'ফ্রি উত্তর বাকি' : 'Free replies left'} />
            <HeroStat value={formatBangladeshNumber(d.sent30, language)} label={bn ? '৩০ দিনে উত্তর' : 'Replies in 30 days'} />
          </View>
        ) : null}
      </Hero>
      <Status loading={loading} error={error} onRetry={() => { void rep.reload(); void sent.reload(); }} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {latest.data?.lines?.length ? (
        <Card title={bn ? 'আজকের খবর' : "Today's news"}>
          {latest.data.lines
            .map((l) => l.replace(/\s+/g, ' ').trim())
            .filter((l) => l.length > 1)
            .map((l, i) => (
              <Text key={i} style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary, marginBottom: 4 }}>• {l}</Text>
            ))}
        </Card>
      ) : null}
      {d ? (
        <>
          <Card title={bn ? 'আজকের সারাংশ' : "Today's summary"}>
            {d.lines.map((l, i) => (
              <Text key={i} style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary, marginBottom: 4 }}>• {l}</Text>
            ))}
          </Card>
          <Card title={bn ? 'WhatsApp খরচ' : 'WhatsApp cost'}>
            <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary }}>{costLineBn(d)}</Text>
            <View style={{ marginTop: 12 }}>
              <TileGrid>
                <StatTile icon="send-check-outline" label={bn ? 'গত ৩০ দিনে উত্তর' : 'Replies in 30 days'} value={formatBangladeshNumber(d.sent30, language)} />
                <StatTile icon="gift-outline" label={bn ? 'ফ্রি বাকি (আনুমানিক)' : 'Free left (estimate)'} value={formatBangladeshNumber(d.freeRemaining, language)} />
                <StatTile icon="cash" label={bn ? 'মোট খরচ' : 'Total cost'} value={`৳${num(d.costTaka30.toFixed(2), bn)}`} />
              </TileGrid>
            </View>
            <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 8 }}>
              {bn ? 'মাসে প্রথম ১,০০০টি WhatsApp উত্তর ফ্রি। ফ্রি বাকির হিসাবটি আনুমানিক।' : 'First 1,000 WhatsApp replies a month are free. Free left is an estimate.'}
            </Text>
          </Card>
        </>
      ) : !loading ? (
        <EmptyNote icon="weather-sunny" text={bn ? 'সারাংশ এখনো তৈরি হয়নি। একটু পরে আবার দেখুন।' : 'Summary is not ready yet.'} />
      ) : null}
    </Page>
  );
}
