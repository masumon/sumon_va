import { useEffect, useRef, useState } from 'react';
import { Pressable, type TextInput as RNTextInput, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, ChipGroup, EmptyNote, Field, MoreBox, useKit } from '../src/ui/AppKit';
import { useAppFeedback, AppConfirmDialog } from '../src/ui/AppFeedback';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va, errTone } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero, HeroStat } from '../src/va/Hero';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { MachineTaskCleanup } from '../src/va/MachineTaskCleanup';

type TaskTab = 'today' | 'late' | 'proposed' | 'done';
const STATES = ['in_progress', 'blocked', 'delayed', 'completed'] as const;
const STATE_LABEL: Record<(typeof STATES)[number], { bn: string; en: string }> = {
  in_progress: { bn: 'চলছে', en: 'In progress' },
  blocked: { bn: 'আটকে আছে', en: 'Blocked' },
  delayed: { bn: 'দেরি হচ্ছে', en: 'Delayed' },
  completed: { bn: 'শেষ', en: 'Completed' },
};

/** 4-tab Smart Tasks screen: Today · Late · Proposed · Done. */
export default function TasksScreen() {
  const { bn, colors, language, design } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [tab, setTab] = useState<TaskTab>('today');
  const [visibleCount, setVisibleCount] = useState(20);
  const [title, setTitle] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const addInputRef = useRef<RNTextInput>(null);
  const [busy, setBusy] = useState(false);
  const [askDelete, setAskDelete] = useState<{ id: string; title: string } | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [state, setState] = useState<(typeof STATES)[number] | null>(null);
  const [progress, setProgress] = useState('');
  const [blocker, setBlocker] = useState('');
  const open = useLoad(() => va.tasks('open'), 'tasks-open', 20000);
  const done = useLoad(() => va.tasks('done'), 'tasks-done', 20000);
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const late = ov.data?.tasks_late ?? 0;

  // "Now" is state refreshed once a minute — calling Date.now() during
  // render is impure and ESLint rejects it.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);
  const openRows = open.data ?? [];
  const isOverdue = (dueAt?: string | null) => {
    if (!dueAt) return false;
    const ms = Date.parse(dueAt);
    return Number.isFinite(ms) && ms < nowMs;
  };
  const confirmedOpen = openRows.filter((t) => !t.proposed);
  const lateRows = confirmedOpen.filter((t) => isOverdue(t.due_at));
  /** ৭ দিন বা তার বেশি দেরি — "অনেক দিনের দেরি" হিসেবে আলাদা দেখানো হয়। */
  const overdueDays = (dueAt?: string | null) => {
    if (!dueAt) return 0;
    const ms = Date.parse(dueAt);
    return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / 86400000)) : 0;
  };
  const longLateRows = lateRows.filter((t) => overdueDays(t.due_at) >= 7);
  const proposedOpen = openRows.filter((t) => !!t.proposed);
  const doneRows = done.data ?? [];
  const totalCount = confirmedOpen.length + doneRows.length;
  const donePct = totalCount > 0 ? Math.round((doneRows.length / totalCount) * 100) : 0;
  const shown =
    tab === 'today' ? confirmedOpen
      : tab === 'late' ? lateRows
        : tab === 'proposed' ? proposedOpen
          : doneRows;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await Promise.all([open.reload(), done.reload(), ov.reload()]); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  return (
    <View style={{ flex: 1 }}>
    <Page
      title={bn ? 'কাজের তালিকা' : 'Tasks'}
      hideHeader
      onRefresh={() => { void open.reload(); void done.reload(); void ov.reload(); }}
      refreshing={(open.loading || done.loading) && !!(open.data || done.data)}
    >
      <Hero
        icon="checkbox-marked-circle-outline"
        title={bn ? 'কাজের তালিকা' : 'Your tasks'}
        subtitle={late ? (bn ? `${num(late, true)}টি কাজের সময় পার হয়ে গেছে` : `${late} overdue`) : (bn ? 'আজ আগে যা করবেন, এখানে সাজানো আছে' : 'What to do first today')}
      >
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <HeroStat value={formatBangladeshNumber(confirmedOpen.length, language)} label={bn ? 'খোলা কাজ' : 'Open'} onPress={() => setTab('today')} />
          <HeroStat value={formatBangladeshNumber(proposedOpen.length, language)} label={bn ? 'অপেক্ষমাণ' : 'Waiting'} onPress={() => setTab('proposed')} />
          <HeroStat value={formatBangladeshNumber(late || lateRows.length, language)} label={bn ? 'দেরি' : 'Late'} onPress={() => setTab('late')} />
        </View>
        <View style={{ marginTop: 10, gap: 5 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: 'rgba(255,255,255,0.88)' }}>{bn ? 'কাজের অগ্রগতি' : 'Task progress'}</Text>
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#C8F169' }}>{bn ? `${num(donePct, true)}% শেষ` : `${donePct}% done`}</Text>
          </View>
          <View style={{ height: 8, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.22)', overflow: 'hidden' }}>
            <View style={{ width: `${donePct}%`, height: '100%', borderRadius: 999, backgroundColor: '#C8F169' }} />
          </View>
        </View>
      </Hero>
      <MachineTaskCleanup onChanged={() => { void open.reload(); void done.reload(); void ov.reload(); }} />
      <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textSecondary, paddingHorizontal: 4 }}>{bn ? 'কী করবেন? শেষ হলে গোল চিহ্নে চাপুন। নতুন কাজ যোগ করতে নিচের “+ কাজ” বোতামে চাপুন।' : 'Tap the circle when done. Tap “+ Task” below to add a new one.'}</Text>

      {/* Compact Quick-Add Task Row (always reachable, highlighted when FAB tapped) */}
      {addOpen || title.length > 0 ? (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          padding: 10,
          borderRadius: 26,
          borderWidth: 1.5,
          borderColor: colors.primary,
          backgroundColor: colors.surface,
        }}
      >
        <TextInput
          ref={addInputRef}
          value={title}
          onChangeText={setTitle}
          placeholder={bn ? 'নতুন কাজ লিখুন (যেমন: রহিমকে দাম জানানো)…' : 'Add a new task…'}
          placeholderTextColor={colors.textMuted}
          style={{
            flex: 1,
            minHeight: 52,
            paddingHorizontal: 16,
            borderRadius: 999,
            backgroundColor: colors.surfaceMuted,
            color: colors.textPrimary,
            fontSize: 13.5,
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? 'যোগ করুন' : 'Add'}
          disabled={busy}
          onPress={() => {
            if (!title.trim()) { showSnackbar(bn ? 'প্রথমে কাজটি লিখুন' : 'Write the task first', 'info'); return; }
            void act(async () => { await va.addTask(title.trim()); setTitle(''); setAddOpen(false); showSnackbar(bn ? '✓ নতুন কাজ যোগ হয়েছে' : '✓ Task added', 'success'); });
          }}
          style={{
            height: 52,
            paddingHorizontal: 18,
            borderRadius: 999,
            backgroundColor: colors.primary,
            opacity: busy ? 0.5 : 1,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: '800', color: colors.onPrimary }}>{bn ? '+ যোগ' : '+ Add'}</Text>
        </Pressable>
      </View>
      ) : null}

      {/* 4 Demo Filter Pills: আজ · দেরি · অপেক্ষমাণ · শেষ */}
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {[
          { k: 'today' as TaskTab, bn: `খোলা (${num(confirmedOpen.length, true)})`, en: `Open (${confirmedOpen.length})` },
          { k: 'late' as TaskTab, bn: `দেরি (${num(lateRows.length, true)})`, en: `Late (${lateRows.length})` },
          { k: 'proposed' as TaskTab, bn: `অপেক্ষমাণ (${num(proposedOpen.length, true)})`, en: `Waiting (${proposedOpen.length})` },
          { k: 'done' as TaskTab, bn: `শেষ (${num(doneRows.length, true)})`, en: `Done (${doneRows.length})` },
        ].map((t) => {
          const active = tab === t.k;
          return (
            <Pressable
              key={t.k}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => { setTab(t.k); setVisibleCount(20); }}
              style={{
                flex: 1,
                minHeight: 48,
                paddingHorizontal: 4,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? colors.primary : colors.surface,
                borderWidth: 1,
                borderColor: active ? colors.primary : colors.border,
              }}
            >
              <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '800', color: active ? colors.onPrimary : colors.textPrimary }}>
                {bn ? t.bn : t.en}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <MoreBox title={bn ? 'আরও কাজ সাজানো (সহকারী ও পুরোনো কাজ)' : 'More task tools (AI organize & cleanup)'}>
        <AppButton
          variant="secondary"
          icon="auto-fix"
          label={bn ? 'সহকারী দিয়ে কাজ সাজান' : 'Organize tasks with AI'}
          disabled={busy}
          onPress={() => void act(async () => {
            const r = await va.smartOrganizeTasks();
            showSnackbar(bn ? `✓ ${num(r.confirmed, true)}টি কাজ নিশ্চিত ও সাজানো হয়েছে` : `Organized ${r.confirmed} tasks`, 'success');
          })}
        />
        <AppButton
          variant="secondary"
          icon="broom"
          label={bn ? '৭ দিনের পুরোনো কাজ বন্ধ করুন' : 'Close tasks overdue 7+ days'}
          disabled={busy}
          onPress={() => void act(async () => {
            const r = await va.cleanOldTasks(7);
            showSnackbar(bn ? `✓ ${num(r.closed, true)}টি পুরোনো কাজ বন্ধ হয়েছে` : `Closed ${r.closed} old tasks`, 'success');
          })}
        />
      </MoreBox>

      <Status loading={(tab === 'done' ? done.loading && !done.data : open.loading && !open.data)} error={tab === 'done' ? (done.data ? null : done.error) : (open.data ? null : open.error)} onRetry={() => { void open.reload(); void done.reload(); }} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {tab === 'late' && lateRows.length > 0 ? (
        <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary, paddingHorizontal: 4 }}>
          {longLateRows.length > 0
            ? (bn ? `${num(longLateRows.length, true)}টি কাজের ৭ দিনের বেশি দেরি — এগুলো আগে দেখুন।` : `${longLateRows.length} tasks are over 7 days overdue — look at these first.`)
            : (bn ? 'সব দেরি হওয়া কাজ ৭ দিনের কম — এখনো সামলানো যাবে।' : 'All overdue tasks are under 7 days late.')}
        </Text>
      ) : null}
      {shown.length === 0 && !(tab === 'done' ? done.loading : open.loading) ? (
        <EmptyNote
          icon="check-all"
          text={
            tab === 'today'
              ? (bn ? 'আজকের কোনো কাজ বাকি নেই ✓' : 'No open tasks today ✓')
              : tab === 'late'
                ? (bn ? 'দেরি হওয়া কোনো কাজ নেই ✓' : 'No overdue tasks ✓')
                : tab === 'proposed'
                  ? (bn ? 'অপেক্ষমাণ কোনো প্রস্তাবিত কাজ নেই ✓' : 'No waiting tasks ✓')
                  : (bn ? 'এখনো কিছু শেষ হয়নি' : 'Nothing done yet')
          }
        />
      ) : null}

      {shown.slice(0, visibleCount).map((t) => (
        <View key={t.id} style={{ gap: 8, padding: 16, borderRadius: 26, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: t.is_done }}
              accessibilityLabel={t.title}
              disabled={busy}
              onPress={() => void act(() => va.toggleTask(t.id))}
              hitSlop={8}
              style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <AppIcon name={t.is_done ? 'check-circle' : 'circle-outline'} size={26} color={t.is_done ? colors.success : colors.primary} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.title}
              onPress={() => {
                // The person this task is for, when the server knows them; otherwise open the task's own progress box.
                const cid = (t as typeof t & { contact_id?: string | null }).contact_id;
                if (cid) router.push({ pathname: '/contact', params: { id: cid } } as never);
                else if (!t.is_done) { setEditId(editId === t.id ? null : t.id); setState(null); setProgress(''); setBlocker(''); }
              }}
              style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}
            >
              {t.contact_name || t.contact_phone ? (
                <Text numberOfLines={1} style={{ fontWeight: '800', fontSize: 13.5, color: colors.primary, opacity: t.is_done ? 0.6 : 1 }}>
                  {t.contact_name || t.contact_phone}
                </Text>
              ) : null}
              {t.proposed ? (
                <View style={{ alignSelf: 'flex-start', marginVertical: 2 }}>
                  <AppBadge label={bn ? 'প্রস্তাবিত (সহকারী/দাপ্তরিক)' : 'Proposed'} tone="warning" />
                </View>
              ) : null}
              {!t.is_done && isOverdue(t.due_at) ? (
                <View style={{ alignSelf: 'flex-start', marginVertical: 2 }}>
                  <AppBadge label={overdueDays(t.due_at) >= 7 ? (bn ? 'অনেক দিনের দেরি' : 'Very overdue') : (bn ? 'দেরি' : 'Overdue')} tone={overdueDays(t.due_at) >= 7 ? 'danger' : 'warning'} />
                </View>
              ) : null}
              <Text style={{ fontWeight: '600', fontSize: 15.5, lineHeight: 23, textDecorationLine: t.is_done ? 'line-through' : 'none', opacity: t.is_done ? 0.6 : 1 }}>
                {t.title}
              </Text>
              <Text style={{ opacity: 0.65, fontSize: 11.5, marginTop: 2 }}>
                {[t.due_at ? formatBangladeshDateTime(t.due_at, language) : null, t.source === 'ai' ? (bn ? 'সহকারী লিখেছে' : 'written by assistant') : null].filter(Boolean).join(' · ')}
              </Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            {t.proposed && !t.is_done ? (
              <AppButton label={bn ? '✓ নিশ্চিত করুন' : '✓ Confirm'} disabled={busy} onPress={() => void act(async () => { await va.confirmTask(t.id); showSnackbar(bn ? '✓ কাজটি নিশ্চিত করা হয়েছে' : '✓ Task confirmed', 'success'); })} style={{ minHeight: 40 }} />
            ) : null}
            {!t.is_done ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'অগ্রগতি লিখুন' : 'Add progress'}
                onPress={() => { setEditId(editId === t.id ? null : t.id); setState(null); setProgress(''); setBlocker(''); }}
                hitSlop={8}
                style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
              >
                <AppIcon name="progress-pencil" size={20} color={colors.textMuted} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'মুছুন' : 'Delete'}
              onPress={() => setAskDelete({ id: t.id, title: t.title })}
              hitSlop={8}
              style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
            >
              <AppIcon name="trash-can-outline" size={20} color={colors.textMuted} />
            </Pressable>
          </View>
        </View>
      ))}
      {shown.length > visibleCount ? (
        <AppButton
          variant="secondary"
          label={bn ? `আরও দেখান (${num(shown.length - visibleCount, true)}টি বাকি)` : `Show more (${shown.length - visibleCount} left)`}
          onPress={() => setVisibleCount((c) => c + 25)}
        />
      ) : null}

      {editId ? (
        <Card title={bn ? 'কাজের অগ্রগতি' : 'Task progress'}>
          <Text style={{ opacity: 0.7, marginBottom: 6 }}>
            {bn ? 'এটা শুধু আপনিই লিখতে পারেন। কেউ জিজ্ঞেস করলে সহকারী এটা দেখেই সত্যি উত্তর দেবে।' : 'Only you can write this.'}
          </Text>
          <ChipGroup<(typeof STATES)[number]> options={STATES} value={state} labelOf={(k) => (bn ? STATE_LABEL[k].bn : STATE_LABEL[k].en)} onChange={(k) => setState(k ?? null)} />
          <Field label={bn ? 'কতদূর হলো' : 'Progress so far'} value={progress} onChangeText={setProgress} multiline />
          <Field label={bn ? 'কী আটকে আছে (থাকলে)' : 'What is blocking it'} value={blocker} onChangeText={setBlocker} multiline />
          <View style={{ gap: 8, marginTop: 8 }}>
            <AppButton
              label={bn ? 'সংরক্ষণ' : 'Save'}
              loading={busy}
              disabled={!state && !progress.trim() && !blocker.trim()}
              onPress={() => void act(async () => {
                await va.taskProgress(editId, { ...(state ? { status: state } : {}), ...(progress.trim() ? { progress: progress.trim() } : {}), ...(blocker.trim() ? { blocker: blocker.trim() } : {}) });
                setEditId(null);
                showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success');
              })}
            />
            <AppButton variant="secondary" label={bn ? 'বন্ধ করুন' : 'Close'} onPress={() => setEditId(null)} />
          </View>
        </Card>
      ) : null}

      <AppConfirmDialog
        visible={!!askDelete}
        title={bn ? 'কাজটি মুছবেন?' : 'Delete this task?'}
        description={askDelete?.title}
        confirmLabel={bn ? 'মুছুন' : 'Delete'}
        cancelLabel={bn ? 'না' : 'No'}
        danger
        icon="trash-can-outline"
        onCancel={() => setAskDelete(null)}
        onConfirm={() => { const id = askDelete?.id; setAskDelete(null); if (id) void act(() => va.removeTask(id)); }}
      />
    </Page>
    {/* Demo-style Floating Lime "+ কাজ" FAB */}
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={bn ? 'নতুন কাজ যোগ করুন' : 'Add new task'}
      onPress={() => {
        setAddOpen(true);
        setTimeout(() => addInputRef.current?.focus(), 80);
      }}
      style={({ pressed }) => [
        {
          position: 'absolute',
          right: 18,
          bottom: 98,
          minHeight: 52,
          paddingHorizontal: 20,
          borderRadius: 999,
          backgroundColor: design.lime,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          elevation: 6,
          shadowColor: '#000000',
          shadowOpacity: 0.22,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
        },
        pressed && { opacity: 0.82 },
      ]}
    >
      <AppIcon name="plus" size={20} color={design.limeInk} />
      <Text style={{ fontSize: 15, fontWeight: '800', color: design.limeInk }}>{bn ? 'কাজ' : 'Task'}</Text>
    </Pressable>
    </View>
  );
}
