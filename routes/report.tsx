import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { Card, ChipGroup, useKit } from '../src/ui/AppKit';
import { formatBangladeshNumber, formatDayKey } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero, HeroStat } from '../src/va/Hero';
import { Page, Status } from '../src/va/Page';
import { StatTile, TileGrid } from '../src/va/StatTile';

const REASON_BN: Record<string, string> = { greeting: 'পরিচয়', thanks: 'ধন্যবাদ বা তথ্য নেওয়া', urgent: 'জরুরি বার্তা', ask: 'প্রশ্ন করা', unknown: 'জানা নেই', note: 'আপনার নোট', identity: 'মানুষ কি না জানতে চাওয়া', upset: 'বারবার লেখা', salam: 'সালাম', voice: 'ভয়েস', money_or_family: 'টাকা/পরিবার', work: 'কাজ', group: 'গ্রুপ', spam: 'স্প্যাম', general: 'সাধারণ', hold_ack: 'শুধু ‘বার্তা পেয়েছি’ জানানো', abo_lead: 'ABO-র নতুন আগ্রহী ক্রেতা', emoji: 'ইমোজিতে ছোট উত্তর', family: 'পরিবার', sensitive: 'সংবেদনশীল বিষয়', call_missed: 'মিসড কল', political: 'রাজনৈতিক (ধরে রাখা)',
  // #23 (audit 2026-12-22): every reason the server sends has a Bangla name — no English codes on screen
  auto_organize: 'নিজে গুছিয়ে উত্তর', answer: 'প্রশ্নের উত্তর', ask1: 'বুঝতে একটি প্রশ্ন', ask2: 'আরও একটি প্রশ্ন', minimal_ack: 'শুধু ‘বার্তা পেয়েছি’',
  media_ack: 'ছবি/ভিডিও পাওয়া জানানো', doc: 'ফাইল পাওয়া জানানো', repeat: 'আবার লেখা', quiet: 'নীরব সময়', call: 'কল', otp: 'গোপন কোড (ধরে রাখা)',
  otp_or_code: 'গোপন কোড (ধরে রাখা)', scam_guard: 'প্রতারণা থেকে সাবধান', injection: 'সন্দেহজনক নির্দেশ (ধরে রাখা)', vip_tactful: 'গুরুত্বপূর্ণ মানুষ',
  condolence: 'শোক', sick: 'অসুস্থতার খবর', owner_active: 'আপনি নিজে উত্তর দিচ্ছিলেন', urgent_repeat: 'জরুরি — আবার লেখা', owner: 'আপনার নিজের উত্তর',
  ai: 'বুদ্ধি দিয়ে লেখা উত্তর', rule: 'নিয়ম মেনে উত্তর', status: 'আপনার অবস্থা জানানো', order: 'অর্ডারের খবর', price: 'দামের খবর', catalog: 'পণ্যের খবর',
};
const reasonBn = (k: string): string => REASON_BN[k] ?? (/^[a-z0-9_]+$/u.test(k) ? 'অন্যান্য' : k);
const DAYS = ['7', '14', '30'] as const;

/** How the assistant did: how many messages came, how many it answered, how many drafts you approved. */
export default function ReportScreen() {
  const { bn, colors, language, pal } = useKit();
  const [days, setDays] = useState<(typeof DAYS)[number]>('7');
  const rep = useLoad(() => va.report(Number(days)), `report-${days}`, 60000);
  // "অনুমোদনের অপেক্ষায়" is a now-number: the inbox's live count, so both pages agree.
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const n = (v: number) => formatBangladeshNumber(v, language);
  const d = rep.data;
  const avgText = (s: number, b: boolean) => {
    const m = Math.round(s / 60);
    if (s < 90) return b ? `${n(Math.round(s))} সেকেন্ডে` : `${Math.round(s)}s`;
    if (m < 90) return b ? `${n(m)} মিনিটে` : `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    return b ? `${n(h)} ঘণ্টা${r ? ` ${n(r)} মিনিটে` : 'য়'}` : `${h} h${r ? ` ${r} min` : ''}`;
  };
  // every number opens the list it counts
  const inbox = (view: string) => router.push({ pathname: '/inbox', params: { view } } as never);

  const periodBn = days === '7' ? 'সপ্তাহের হিসাব' : days === '14' ? 'দুই সপ্তাহের হিসাব' : 'মাসের হিসাব';
  const periodEn = days === '7' ? 'The week in numbers' : days === '14' ? 'Two weeks in numbers' : 'The month in numbers';
  return (
    <Page title={bn ? 'রিপোর্ট' : 'Report'} subtitle={bn ? periodBn : periodEn} back={bn ? 'আরও' : 'More'} onRefresh={rep.reload} refreshing={rep.loading && !!d}>
      <ChipGroup<(typeof DAYS)[number]> label={bn ? 'কত দিনের হিসাব দেখবেন' : 'How many days'} options={DAYS} value={days} labelOf={(v) => (bn ? `${n(Number(v))} দিন` : `${v} days`)} onChange={(v) => { if (v) setDays(v); }} />
      <Status loading={rep.loading && !d} error={d ? null : rep.error} onRetry={rep.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <>
          <Hero icon="chart-box-outline" eyebrow={bn ? 'এই সময়ের রিপোর্ট' : 'Report for this period'} title={bn ? `সহকারী ${n(d.counts.in ?? 0)}টি বার্তা সামলেছে` : `The assistant handled ${d.counts.in ?? 0} messages`} subtitle={d.avg_reply_seconds != null ? (bn ? `গড়ে ${avgText(d.avg_reply_seconds, true)} উত্তর` : `Replied in ${avgText(d.avg_reply_seconds, false)} on average`) : undefined}>
            <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
              <HeroStat value={n(d.counts.sent ?? 0)} label={bn ? 'পাঠানো' : 'Sent'} onPress={() => inbox('all')} />
              <HeroStat value={n(ov.data?.drafts ?? d.counts.draft ?? 0)} label={bn ? 'অনুমোদনের অপেক্ষায়' : 'Waiting for approval'} onPress={() => inbox('drafts')} />
              <HeroStat value={d.approval_rate != null ? `${n(d.approval_rate)}%` : '—'} label={bn ? 'খসড়ার মধ্যে পাঠানো' : 'Drafts sent'} onPress={() => inbox('drafts')} />
            </View>
          </Hero>
          <TileGrid>
            <StatTile icon="thumb-up-outline" label={bn ? 'ভালো উত্তর' : 'Good replies'} value={n(d.counts.good ?? 0)} onPress={() => router.push('/scripts' as never)} />
            <StatTile icon="thumb-down-outline" label={bn ? 'খারাপ উত্তর' : 'Bad replies'} value={n(d.counts.bad ?? 0)} onPress={() => router.push('/scripts' as never)} />
            <StatTile icon="delete-outline" label={bn ? 'বাতিল খসড়া' : 'Discarded drafts'} value={n(d.counts.discarded ?? 0)} onPress={() => inbox('drafts')} />
            <StatTile icon="alert-circle-outline" label={bn ? 'পাঠানো যায়নি' : 'Failed'} value={n(d.counts.failed ?? 0)} onPress={() => inbox('failed')} />
          </TileGrid>
          <Card icon="calendar-outline" title={bn ? 'দিন অনুযায়ী' : 'Day by day'}>
            {d.per_day.length === 0 ? <Text style={{ opacity: 0.7 }}>{bn ? 'এখনো কোনো তথ্য নেই। বার্তা এলে এখানে দেখাবে।' : 'No data yet. It will appear here as messages arrive.'}</Text> : d.per_day.map((x) => (
              <Pressable key={x.day} accessibilityRole="button" onPress={() => router.push('/sent-audit' as never)} style={({ pressed }) => [{ marginBottom: 8 }, pressed && { opacity: 0.7 }]}>
                <Text style={{ fontSize: 12, opacity: 0.7 }}>{formatDayKey(x.day, language)} · {bn ? `${n(x.in)} এসেছে, ${n(x.out)} গেছে` : `${x.in} in, ${x.out} out`}</Text>
                <View style={{ height: 10, borderRadius: 999, backgroundColor: pal.glass, overflow: 'hidden', flexDirection: 'row' }}>
                  {/* Each bar is a share of that day's own total, so the two together never overflow the row. */}
                  <View style={{ width: `${(x.in + x.out) > 0 ? (x.in / (x.in + x.out)) * 100 : 0}%`, backgroundColor: colors.primary }} />
                  <View style={{ width: `${(x.in + x.out) > 0 ? (x.out / (x.in + x.out)) * 100 : 0}%`, backgroundColor: colors.success }} />
                </View>
              </Pressable>
            ))}
          </Card>
          <Card icon="format-list-bulleted" title={bn ? 'কী কারণে উত্তর গেছে' : 'Why replies were made'}>
            {Object.keys(d.by_reason).length === 0 ? <Text style={{ opacity: 0.7 }}>{bn ? 'এখনো নেই।' : 'None yet.'}</Text> : Object.entries(d.by_reason).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <Pressable key={k} accessibilityRole="button" onPress={() => router.push('/rules' as never)} style={({ pressed }) => [{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }, pressed && { opacity: 0.7 }]}><Text>{bn ? reasonBn(k) : k}</Text><Text style={{ fontWeight: '700' }}>{n(v)}</Text></Pressable>
            ))}
          </Card>
        </>
      ) : null}
    </Page>
  );
}
