import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { num } from '../src/va/bd';
import { auditRowBn, summarizeAudit } from '../src/va/aiAudit';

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
  const items = d?.items ?? [];
  const s = d ? summarizeAudit(items) : null;
  // 404 = সার্ভার এন্ডপয়েন্ট এখনো নেই (errors.ts-এর বাংলা বার্তা: "জিনিসটা আর নেই…")।
  const missing = !!audit.error?.includes('জিনিসটা আর নেই');

  const sent = useLoad(() => va.sentAudit(days), `sent-audit-summary-${days}`, 60000);
  const sentTotal = sent.data?.total ?? 0;
  const sentItems = sent.data?.items ?? [];
  const draftCount = sentItems.filter((x) => x.status === 'draft').length;
  const failedCount = sentItems.filter((x) => x.status === 'failed').length;

  return (
    <Page title={bn ? 'সহকারী কী করেছে' : 'What the assistant did'} subtitle={bn ? 'সিদ্ধান্ত ও গোপনীয়তার হিসাব — আসল লেখা নয়' : 'Decisions and privacy counts — never the words'} back={bn ? 'আরও' : 'More'} onRefresh={() => { void audit.reload(); void sent.reload(); }} refreshing={(audit.loading && !!d) || (sent.loading && !!sent.data)}>
      <Status loading={audit.loading && !d} error={d ? null : (missing ? null : audit.error)} onRetry={audit.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      <Hero icon="shield-lock-outline" eyebrow={bn ? 'সহকারীর হিসাব' : 'Assistant log'} title={bn ? 'সহকারী কী করেছে' : 'What the assistant did'} subtitle={bn ? 'কী করবেন: সহকারী কয়টি উত্তর পাঠিয়েছে, কয়টি খসড়া করেছে এবং কোন বুদ্ধির চাবি কতবার কাজ করেছে তা এখানে দেখুন। আপনার আসল লেখা এখানে আসে না।' : 'See how many replies were sent, drafted, and which AI worked — never your private words.'} />
      {sent.data ? (
        <Card icon="check-decagram-outline" title={bn ? `গত ${num(days, bn)} দিনের সিদ্ধান্তের হিসাব` : `Decisions in last ${days} days`}>
          <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/sent-audit' as never)} style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>{formatBangladeshNumber(sentTotal, language)}</Text>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'মোট সিদ্ধান্ত' : 'Total decisions'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/inbox', params: { view: 'drafts' } } as never)} style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: colors.primary }}>{formatBangladeshNumber(draftCount, language)}</Text>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'খসড়া বানিয়েছে' : 'Drafts made'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/inbox', params: { view: 'failed' } } as never)} style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: failedCount > 0 ? colors.danger : colors.success }}>{formatBangladeshNumber(failedCount, language)}</Text>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'পাঠানো যায়নি' : 'Failed'}</Text>
            </Pressable>
          </View>
        </Card>
      ) : null}
      {missing ? (
        <Card icon="timer-sand" title={bn ? 'এই হিসাব এখনো তৈরি হয়নি' : 'Not ready yet'}>
          <Text style={{ lineHeight: 22, color: colors.textPrimary }}>
            {bn ? 'এই হিসাবের খাতা এখনো তৈরি হয়নি — তৈরি হলে এখানে দেখা যাবে কোন বুদ্ধির চাবি কখন কাজ করেছে। আপনার বার্তার আসল লেখা এখানে কখনো আসবে না।' : 'The record of AI use is not built yet. When it is ready, this screen will show which service saw what, and when — never your actual words.'}
          </Text>
          <View style={{ marginTop: 10 }}>
            <AppButton variant="secondary" label={bn ? 'আবার দেখুন' : 'Check again'} onPress={() => void audit.reload()} />
          </View>
        </Card>
      ) : null}
      {d && s ? (
        <>
          <Card icon="chart-box-outline" title={bn ? `গত ${num(days, bn)} দিনের হিসাব` : `Last ${days} days`}>
            <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>{formatBangladeshNumber(s.total, language)}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>{bn ? 'মোট বাইরের বুদ্ধির কাছে গেছে' : 'Total sent to AI'}</Text>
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
            <Card key={p.provider} title={p.provider} onPress={() => router.push('/ai' as never)}>
              <Text style={{ color: colors.textSecondary }}>{bn ? `${num(p.count, bn)} বার · ${num(p.chars, bn)} অক্ষর` : `${p.count} times · ${p.chars} chars`}</Text>
            </Card>
          ))}
          {items.length === 0 ? (
            <EmptyNote icon="shield-check-outline" text={bn ? 'এই সময়ে বাইরের বুদ্ধির কাছে কিছু যায়নি।' : 'Nothing went to AI in this period.'} />
          ) : (
            <Card icon="format-list-bulleted" title={bn ? 'সবশেষ হিসাব' : 'Latest entries'}>
              {items.slice(0, 20).map((e, i) => (
                <View key={`${e.at}-${i}`} style={{ paddingVertical: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.border }}>
                  <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textPrimary }}>{auditRowBn(e)}</Text>
                  <Text style={{ fontSize: 11.5, color: colors.textMuted }}>{formatBangladeshDateTime(e.at, language)}</Text>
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
