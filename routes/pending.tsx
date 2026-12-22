import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { Hero, HeroStat } from '../src/va/Hero';
import { num } from '../src/va/bd';
import { loadPending, pendingSectionLabel, PENDING_SECTIONS, type PendingItem, type PendingSectionKey } from '../src/va/pending';
import { priorityExplain } from '../src/va/labels';

/**
 * বাকি কাজ — এক জায়গায় সত্যি তালিকা: খোলা কাজ, উত্তর বাকি, আটকে থাকা জরুরি
 * অ্যালার্ট, খসড়া, পাঠানো যায়নি। সার্ভারের GET /admin/wa/pending থাকলে সেটাই
 * উৎস; না থাকলে পুরোনো এন্ডপয়েন্টগুলো থেকে বানানো হয় (তখন সত্যি করে লেখা থাকে)।
 * সংখ্যা কখনো বানানো হয় না: যে অংশের তথ্য পাওয়া যায়নি, সেখানে "দেখা যাচ্ছে না"
 * লেখা থাকে — খালি তালিকা দেখিয়ে ভুল বলা হয় না। অ্যালার্ম/পুশের কোনো দাবি নেই;
 * যা দেখানো হচ্ছে তা অ্যাপের ভেতরের তালিকাই।
 */
const SECTION_LINK: Record<PendingSectionKey, { href: string; params?: Record<string, string>; bn: string; en: string }> = {
  tasks: { href: '/tasks', bn: 'কাজের তালিকা দেখুন', en: 'See tasks' },
  waiting: { href: '/inbox', params: { view: 'waiting' }, bn: 'বার্তার বাক্সে দেখুন', en: 'See in messages' },
  held: { href: '/inbox', params: { view: 'held' }, bn: 'আটকে থাকা দেখুন', en: 'See waiting' },
  drafts: { href: '/inbox', params: { view: 'drafts' }, bn: 'খসড়া দেখুন', en: 'See drafts' },
  failed: { href: '/inbox', params: { view: 'failed' }, bn: 'ব্যর্থগুলো দেখুন', en: 'See failed' },
  suggestions: { href: '/tasks', bn: 'কাজের তালিকা দেখুন', en: 'See tasks' },
};

const MAX_ITEMS = 8;

export default function PendingScreen() {
  const { bn, colors, language } = useKit();
  const pend = useLoad(loadPending, 'pending', 30000);
  const data = pend.data;
  const loading = pend.loading && !data;
  const allKnownEmpty = data !== null && data !== undefined
    && PENDING_SECTIONS.every((k) => data.sections[k].count === 0);

  const openItem = (item: PendingItem, section: PendingSectionKey) => {
    if (item.contactId) router.push({ pathname: '/contact', params: { id: item.contactId } } as never);
    else if (item.taskId || section === 'tasks') router.push('/tasks' as never);
  };

  return (
    <Page
      title={bn ? 'বাকি কাজ' : 'Pending'}
      subtitle={bn ? 'যা যা বাকি, এক জায়গায়' : 'Everything still waiting, in one place'}
      back={bn ? 'হোম' : 'Home'}
      onRefresh={() => { void pend.reload(); }}
      refreshing={pend.loading && !!data}
    >
      <Hero icon="clipboard-list-outline" title={bn ? 'বাকি কাজ' : 'Pending work'} subtitle={bn ? 'আগে জরুরি ও আটকে থাকাগুলো দেখুন, তারপর বাকিগুলো।' : 'Waiting and urgent first, then the rest.'}>
        {data?.total !== null && data?.total !== undefined ? (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <HeroStat value={formatBangladeshNumber(data.total, language)} label={bn ? 'সব মিলিয়ে (বার্তা + কাজ)' : 'All (messages + tasks)'} onPress={() => router.push({ pathname: '/inbox', params: { view: 'all' } } as never)} />
            <HeroStat value={formatBangladeshNumber(data.sections.held.count ?? 0, language)} label={bn ? 'আটকে থাকা' : 'Held'} onPress={() => router.push({ pathname: '/inbox', params: { view: 'held' } } as never)} />
            <HeroStat value={formatBangladeshNumber(data.sections.tasks.count ?? 0, language)} label={bn ? 'খোলা ও প্রস্তাবিত কাজ' : 'Open & proposed tasks'} onPress={() => router.push('/tasks' as never)} />
          </View>
        ) : null}
      </Hero>
      {data?.source === 'fallback' ? (
        <Text style={{ fontSize: 12.5, lineHeight: 19, color: colors.textMuted, paddingHorizontal: 4 }}>
          {bn
            ? 'সহকারীর কাছ থেকে একসাথে বাকি তালিকা এখনো আসেনি — তাই আলাদা তালিকা (কাজ, বার্তার বাক্স, আটকে থাকা) থেকে দেখানো হচ্ছে। সংখ্যা আলাদা উৎসের, তবু সত্যি।'
            : 'The assistant system’s single pending list has not arrived yet — this is combined from the separate lists (tasks, messages, waiting). The numbers are from those sources.'}
        </Text>
      ) : null}
      <Status
        loading={loading}
        error={data ? null : pend.error}
        onRetry={pend.reload}
        retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'}
        empty={!loading && !pend.error && !!data && allKnownEmpty}
        emptyTitle={bn ? 'কিছু বাকি নেই' : 'Nothing pending'}
        emptyHint={bn ? 'সব উত্তর গেছে, সব কাজ শেষ। নতুন কিছু এলে এখানে দেখা যাবে।' : 'Everything is answered and done. New items will appear here.'}
      />
      {data ? PENDING_SECTIONS.map((key) => {
        const section = data.sections[key];
        const link = SECTION_LINK[key];
        const shown = section.items.slice(0, MAX_ITEMS);
        return (
          <Card key={key} title={`${pendingSectionLabel(key, bn)}${section.count !== null ? ` (${num(section.count, bn)})` : ''}`} onPress={() => router.push((link.params ? { pathname: link.href, params: link.params } : link.href) as never)}>
            {section.unavailable ? (
              <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textSecondary }}>
                {bn ? 'এই অংশটা এখন দেখা যাচ্ছে না — সহকারীর কাছ থেকে আনা যায়নি। একটু পরে আবার দেখুন।' : 'This part cannot be shown right now — it could not be loaded from the assistant system. Try again later.'}
              </Text>
            ) : section.count === 0 ? (
              <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textSecondary }}>
                {bn ? 'এখানে কিছু বাকি নেই' : 'Nothing here'}
              </Text>
            ) : (
              <View style={{ gap: 4 }}>
                {shown.map((item) => (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={item.title}
                    onPress={() => openItem(item, key)}
                    style={({ pressed }) => [{ paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12 }, pressed && { opacity: 0.6 }]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                      <Text style={{ flex: 1, minWidth: 0, fontSize: 14.5, lineHeight: 21, fontWeight: '600', color: colors.textPrimary }}>
                        {item.title}
                      </Text>
                      {item.proposed ? <AppBadge label={bn ? 'প্রস্তাবিত — নিশ্চিত নয়' : 'Proposed — not confirmed'} tone="warning" /> : null}
                      {item.overdue ? <AppBadge label={item.longOverdue ? (bn ? 'অনেক দিনের দেরি' : 'Very overdue') : (bn ? 'দেরি' : 'Overdue')} tone={item.longOverdue ? 'danger' : 'warning'} /> : null}
                    </View>
                    {item.detail ? (
                      <Text numberOfLines={2} style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary, marginTop: 2 }}>{item.detail}</Text>
                    ) : null}
                    {item.priority ? (
                      <Text style={{ fontSize: 12.5, lineHeight: 19, color: colors.textMuted, marginTop: 2 }}>
                        {bn ? `জরুরির মাত্রা: ${priorityExplain(item.priority, true)}` : `Urgency: ${priorityExplain(item.priority, false)}`}
                      </Text>
                    ) : null}
                    {item.ts ? (
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>{formatBangladeshDateTime(item.ts, language)}</Text>
                    ) : null}
                  </Pressable>
                ))}
                {section.count !== null && section.count > shown.length ? (
                  <Text style={{ fontSize: 12.5, color: colors.textMuted, marginTop: 4 }}>
                    {bn ? `আরও ${num(section.count - shown.length, true)}টি আছে — নিচের বোতামে সব দেখুন।` : `${section.count - shown.length} more — see all below.`}
                  </Text>
                ) : null}
              </View>
            )}
            <View style={{ marginTop: 10 }}>
              <AppButton variant="secondary" label={bn ? link.bn : link.en} onPress={() => router.push((link.params ? { pathname: link.href, params: link.params } : link.href) as never)} />
            </View>
          </Card>
        );
      }) : null}
    </Page>
  );
}
