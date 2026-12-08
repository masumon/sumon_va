import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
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
    digestTime: cfg.data?.config.notify.digest_time ?? '08:00',
  }) : null;

  return (
    <Page title={bn ? 'সকালের হিসাব' : 'Morning digest'} subtitle={bn ? 'গতকাল কী হলো, আজ কী বাকি, খরচ কত' : 'Yesterday, today, and the cost'} onRefresh={() => { void rep.reload(); void sent.reload(); void latest.reload(); }} refreshing={loading}>
      <Status loading={loading} error={error} onRetry={() => { void rep.reload(); void sent.reload(); }} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {latest.data?.lines?.length ? (
        <Card title={bn ? 'সার্ভারের সকালের সারাংশ' : 'Server morning summary'}>
          {latest.data.lines.map((l, i) => (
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
          <Card title={bn ? 'খরচের হিসাব (WhatsApp API)' : 'Cost (WhatsApp API)'}>
            <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textPrimary }}>{costLineBn(d)}</Text>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>{formatBangladeshNumber(d.sent30, language)}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'গত ৩০ দিনে উত্তর' : 'Replies in 30 days'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.success }}>{formatBangladeshNumber(d.freeRemaining, language)}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'ফ্রি বাকি (আনুমানিক)' : 'Free left (estimate)'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>৳{num(d.costTaka30.toFixed(2), bn)}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'সার্ভারের হিসাবে খরচ' : 'Cost per server'}</Text>
              </View>
            </View>
            <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 8 }}>
              {bn ? 'মাসে প্রথম ১,০০০টি WhatsApp উত্তর ফ্রি। "ফ্রি বাকি" গত ৩০ দিনের হিসাব থেকে আনুমানিক — সার্ভারের মাসিক কাউন্টার এলে এখানে নিখুঁত হবে।' : 'First 1,000 WhatsApp replies a month are free. “Free left” is estimated from the last 30 days.'}
            </Text>
          </Card>
        </>
      ) : !loading ? (
        <EmptyNote icon="weather-sunny" text={bn ? 'ডাইজেস্টের তথ্য এখনো আসেনি।' : 'Digest data has not arrived yet.'} />
      ) : null}
    </Page>
  );
}
