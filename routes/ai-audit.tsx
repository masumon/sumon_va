import { useState } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { AI_AUDIT_KIND_BN, auditRowBn, summarizeAudit, tierBn } from '../src/va/aiAudit';

/**
 * Phase 0 — "AI কী দেখল": AI-এর কাছে কী গেছে, তার হিসাব — শুধু মেটাডেটা (কোন সেবা,
 * কখন, কী কাজ, কতটুকু, নাম-নম্বর লুকানো হয়েছে কি না)। আসল লেখা এখানে কখনো আসে না।
 * সার্ভার এন্ডপয়েন্ট (GET /admin/wa/privacy/ai-audit) না থাকলে সৎভাবে জানানো হয়।
 */
export default function AiAuditScreen() {
  const { bn, colors, language } = useKit();
  const [days, setDays] = useState(7);
  const audit = useLoad(() => va.aiAudit(days), `ai-audit-${days}`, 60000);
  const d = audit.data;
  const s = d ? summarizeAudit(d.items) : null;
  // 404 = সার্ভার এন্ডপয়েন্ট এখনো নেই (errors.ts-এর বাংলা বার্তা: "জিনিসটা আর নেই…")।
  const missing = !!audit.error?.includes('জিনিসটা আর নেই');

  return (
    <Page title={bn ? 'AI কী দেখল' : 'What AI saw'} subtitle={bn ? 'AI-এর কাছে কী গেছে — শুধু হিসাব, আসল লেখা নয়' : 'What went to AI — counts only, never the words'} onRefresh={audit.reload} refreshing={audit.loading && !!d}>
      <Status loading={audit.loading && !d} error={d ? null : (missing ? null : audit.error)} onRetry={audit.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {missing ? (
        <Card title={bn ? 'এই হিসাব এখনো তৈরি হয়নি' : 'Not ready yet'}>
          <Text style={{ lineHeight: 22, color: colors.textPrimary }}>
            {bn ? 'সার্ভারে AI-হিসাবের খাতা এখনো বসানো হয়নি — সার্ভারের কাজ শেষ হলে এখানে দেখা যাবে কোন সেবা কখন কী দেখেছে। আপনার বার্তার আসল লেখা এখানে কখনো আসবে না।' : 'The server-side AI audit log is not built yet. When it is ready, this screen will show which service saw what, and when — never your actual words.'}
          </Text>
          <View style={{ marginTop: 10 }}>
            <AppButton variant="secondary" label={bn ? 'আবার দেখুন' : 'Check again'} onPress={() => void audit.reload()} />
          </View>
        </Card>
      ) : null}
      {d && s ? (
        <>
          <Card title={bn ? `গত ${num(days, bn)} দিনে` : `Last ${days} days`}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>{formatBangladeshNumber(s.total, language)}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'মোট AI-তে পাঠানো' : 'Total sent to AI'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.success }}>{formatBangladeshNumber(s.masked + s.localOnly, language)}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'লুকানো / ফোনেই ছিল' : 'Masked / stayed on-phone'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: s.unmasked > 0 ? colors.warning : colors.textPrimary }}>{formatBangladeshNumber(s.unmasked, language)}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'সরাসরি পাঠানো' : 'Sent directly'}</Text>
              </View>
            </View>
          </Card>
          {s.byProvider.map((p) => (
            <Card key={p.provider} title={p.provider}>
              <Text style={{ color: colors.textSecondary }}>{bn ? `${num(p.count, bn)} বার · ${num(p.chars, bn)} অক্ষর` : `${p.count} times · ${p.chars} chars`}</Text>
            </Card>
          ))}
          {d.items.length === 0 ? (
            <EmptyNote icon="shield-check-outline" text={bn ? 'এই সময়ে AI-এর কাছে কিছু যায়নি।' : 'Nothing went to AI in this period.'} />
          ) : (
            <Card title={bn ? 'সবশেষ হিসাব' : 'Latest entries'}>
              {d.items.slice(0, 20).map((e, i) => (
                <View key={`${e.at}-${i}`} style={{ paddingVertical: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.border }}>
                  <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textPrimary }}>{auditRowBn(e)}</Text>
                  <Text style={{ fontSize: 11.5, color: colors.textMuted }}>{formatBangladeshDateTime(e.at, language)} · {AI_AUDIT_KIND_BN[e.kind]} · {tierBn(e.tier)}</Text>
                </View>
              ))}
            </Card>
          )}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[7, 30].map((n) => (
              <View key={n} style={{ flex: 1 }}>
                <AppButton variant={days === n ? 'primary' : 'secondary'} label={bn ? `গত ${num(n, bn)} দিন` : `Last ${n} days`} onPress={() => setDays(n)} />
              </View>
            ))}
          </View>
        </>
      ) : null}
    </Page>
  );
}
