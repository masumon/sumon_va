import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppIconButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, EmptyNote, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { va, errTone } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { memoryTracking, statusLabel, type TrackingItem, type TrackingStatus } from '../src/va/memoryTracking';

type Tab = 'stuck' | 'overdue' | 'due_soon' | 'open' | 'proposed' | 'done' | 'abandoned';
const TABS: Tab[] = ['stuck', 'overdue', 'due_soon', 'open', 'proposed', 'done', 'abandoned'];
const TONE: Record<TrackingStatus, 'danger' | 'warning' | 'success' | 'neutral' | 'primary'> = {
  done: 'success', abandoned: 'neutral', stuck: 'danger', overdue: 'warning', due_soon: 'primary', open: 'neutral', no_due: 'neutral', proposed: 'primary',
};

/**
 * কাজের হিসাব — শেষ / বাকি / দেরি / আটকে, একটাই সত্যি তালিকা।
 * সংখ্যা আর তালিকা একই সার্ভার-উত্তর থেকে আসে, তাই কখনো মেলে না এমন হয় না।
 * GET /admin/wa/tracking; শেষ করা/ফেরানো আগের /admin/wa/tasks/{id}/toggle দিয়েই।
 */
const openContact = (id: string | null) => { if (id) router.push({ pathname: '/contact', params: { id } } as never); };

export default function TrackingScreen() {
  const { bn, language } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [pickedTab, setTab] = useState<Tab | null>(null);  // null = not chosen yet
  const [busyId, setBusyId] = useState<string | null>(null);
  const ov = useLoad(() => memoryTracking.tracking(), 'tracking-overview', 30000);
  const data = ov.data;
  const counts = data?.counts;
  // Owner 2026-12-22: never open on an empty list — until a tab is picked, show the first one with items.
  const tab: Tab = pickedTab ?? (data ? (TABS.find((k) => (k === 'open' ? data.lists.open.length + data.lists.no_due.length : (data.lists[k] ?? []).length) > 0) ?? 'stuck') : 'stuck');
  const shown: TrackingItem[] = data ? (tab === 'open' ? [...data.lists.open, ...data.lists.no_due] : (data.lists[tab] ?? [])) : [];
  // #52: the summary and the filter count the same way — "বাকি" = open with or without a date
  const openAll = (counts?.open ?? 0) + (counts?.no_due ?? 0);

  const toggle = async (it: TrackingItem) => {
    setBusyId(it.id);
    try {
      await va.toggleTask(it.id);
      await ov.reload();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Page
      title={bn ? 'কাজের হিসাব' : 'Work tracking'}
      subtitle={bn ? 'শেষ, বাকি, দেরি, আটকে — এক নজরে' : 'Done, pending, late and stuck at a glance'}
      onRefresh={ov.reload}
      refreshing={ov.loading && !!data}
    >
      <Status loading={ov.loading && !data} error={data ? null : ov.error} onRetry={ov.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {counts ? (
        <Card title={bn ? 'আজকের হিসাব' : "Today's count"}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <AppBadge label={`${bn ? 'মোট' : 'Total'} ${num(counts.total, bn)}`} tone="neutral" />
            <Pressable accessibilityRole="button" onPress={() => setTab('done')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={`${statusLabel('done', bn)} ${num(counts.done, bn)}`} tone="success" /></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('open')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={`${statusLabel('open', bn)} ${num(openAll, bn)}`} tone="neutral" /></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('due_soon')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={`${statusLabel('due_soon', bn)} ${num(counts.due_soon, bn)}`} tone="primary" /></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('overdue')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={`${statusLabel('overdue', bn)} ${num(counts.overdue, bn)}`} tone="warning" /></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('stuck')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={`${statusLabel('stuck', bn)} ${num(counts.stuck, bn)}`} tone="danger" /></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('proposed')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={`${statusLabel('proposed', bn)} ${num(counts.proposed ?? 0, bn)}`} tone="primary" /></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('abandoned')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={`${statusLabel('abandoned', bn)} ${num(counts.abandoned, bn)}`} tone="neutral" /></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setTab('open')} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}><AppBadge label={bn ? `এর মধ্যে তারিখ নেই ${num(counts.no_due, bn)}` : `of which no date ${counts.no_due}`} tone="neutral" /></Pressable>
          </View>
        </Card>
      ) : null}
      {data ? (
        <>
          <ChipGroup<Tab>
            options={TABS}
            value={tab}
            labelOf={(k) => `${statusLabel(k, bn)} (${num(k === 'open' ? openAll : (counts?.[k] ?? 0), bn)})`}
            onChange={(k) => { if (k) setTab(k); }}
          />
          {shown.length === 0 ? (
            <EmptyNote
              icon="check-circle-outline"
              text={bn ? 'এই তালিকায় কিছু নেই' : 'Nothing in this list'}
            />
          ) : (
            shown.map((it) => (
              <Card key={it.id} title={it.title} onPress={it.contact_id ? () => openContact(it.contact_id) : undefined}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <AppBadge label={statusLabel(it.status, bn)} tone={TONE[it.status]} />
                  {it.who ? <Text>{it.who}</Text> : null}
                  {it.days_overdue > 0 ? (
                    <Text>{bn ? `${num(it.days_overdue, bn)} দিন দেরি` : `${it.days_overdue} days late`}</Text>
                  ) : null}
                  <View style={{ flex: 1 }} />
                  <AppIconButton
                    icon={it.is_done ? 'checkbox-marked-circle-outline' : 'checkbox-blank-circle-outline'}
                    label={bn ? (it.is_done ? 'শেষ হয়েছে' : 'শেষ করুন') : (it.is_done ? 'Done' : 'Mark done')}
                    onPress={() => void toggle(it)}
                    loading={busyId === it.id}
                  />
                </View>
                {it.due_at ? (
                  <Text>{formatBangladeshDateTime(it.due_at, language)}</Text>
                ) : (
                  <Text>{bn ? 'কোনো তারিখ দেওয়া নেই' : 'No date set'}</Text>
                )}
              </Card>
            ))
          )}
          {data.by_contact.length > 0 ? (
            <Card title={bn ? 'কার কত বাকি' : 'Pending per person'}>
              {data.by_contact.filter((b) => b.open > 0).slice(0, 10).map((b) => (
                <Pressable key={b.contact_id ?? b.who ?? 'none'} accessibilityRole="button" disabled={!b.contact_id} onPress={() => openContact(b.contact_id)} style={({ pressed }) => [{ paddingVertical: 6 }, pressed && { opacity: 0.7 }]}>
                  <Text>
                    {b.who ?? (bn ? 'নাম নেই' : 'Unnamed')}
                    {` — ${bn ? 'বাকি' : 'open'} ${num(b.open, bn)}`}
                    {b.stuck > 0 ? ` · ${statusLabel('stuck', bn)} ${num(b.stuck, bn)}` : ''}
                    {b.overdue > 0 ? ` · ${statusLabel('overdue', bn)} ${num(b.overdue, bn)}` : ''}
                  </Text>
                </Pressable>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
