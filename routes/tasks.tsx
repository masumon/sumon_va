/**
 * SUMONIX AI — কাজ ও প্রাইভেট ভল্ট (1:1 with renderTasks() in docs/new impliment/sumonix-ai-app-final.html).
 * Header + "নতুন কাজ" sheet, swipe-right (>72px) to finish, tick box, honest status; then the ocean
 * "সুরক্ষিত ব্যক্তিগত ভল্ট" card. Everything from the old page stays: open/late/waiting/done lists,
 * confirm a proposed task, progress note (only the owner writes it), delete, organise with AI,
 * close 7-day-old tasks, bank/OTP task cleanup. The vault shows only true protections (no made-up items).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { useAppFeedback, AppConfirmDialog } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import {
  ChipScroll, ContextBadge, GlassCard, HonestStatusBadge, NocturneButton, NocturneIconButton, NocturneSheet,
  SwipeTaskRow, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import { NocturneIcon } from '../src/ui/nocturne/NocturneIcons';
import { SvgCircleRing } from '../src/ui/nocturne/NocturneCharts';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { va, errTone, type Task } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { MachineTaskCleanup } from '../src/va/MachineTaskCleanup';
import { HelperLinks } from '../src/va/ui/HelperLinks';

type TaskTab = 'today' | 'late' | 'proposed' | 'done';
const STATES = ['in_progress', 'blocked', 'delayed', 'completed'] as const;
type ProgState = (typeof STATES)[number];
const STATE_LABEL: Record<ProgState, { bn: string; en: string }> = {
  in_progress: { bn: 'চলছে', en: 'In progress' },
  blocked: { bn: 'আটকে আছে', en: 'Blocked' },
  delayed: { bn: 'দেরি হচ্ছে', en: 'Delayed' },
  completed: { bn: 'শেষ', en: 'Completed' },
};

export default function TasksScreen() {
  const { bn, pal, ctx } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [pickedTab, setTab] = useState<TaskTab | null>(null);  // null = not chosen yet: open the first tab that has something
  const [visibleCount, setVisibleCount] = useState(20);
  const [title, setTitle] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [askDelete, setAskDelete] = useState<{ id: string; title: string } | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [state, setState] = useState<ProgState | null>(null);
  const [progress, setProgress] = useState('');
  const [blocker, setBlocker] = useState('');
  const open = useLoad(() => va.tasks('open'), 'tasks-open', 20000);
  const done = useLoad(() => va.tasks('done'), 'tasks-done', 20000);
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config-owner');

  // "Now" is state refreshed once a minute — calling Date.now() during render is impure.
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
  const overdueDays = (dueAt?: string | null) => {
    if (!dueAt) return 0;
    const ms = Date.parse(dueAt);
    return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / 86400000)) : 0;
  };
  const confirmedOpen = openRows.filter((t) => !t.proposed);
  const lateRows = confirmedOpen.filter((t) => isOverdue(t.due_at));
  const longLateRows = lateRows.filter((t) => overdueDays(t.due_at) >= 7);
  const proposedOpen = openRows.filter((t) => !!t.proposed);
  // Owner audit 2026-12-22: "শেষ ২৪৮" here vs "শেষ ২৪৬" on the tracking page — 2 were set aside (abandoned), not done.
  // They stay in the list (nothing hidden), after the finished ones and marked, but are not counted as done.
  const finishedRows = (done.data ?? []).filter((t) => !t.abandoned);
  const doneRows = [...finishedRows, ...(done.data ?? []).filter((t) => t.abandoned)];
  // Owner check 2026-12-22: the ring said 100% with 35 tasks still waiting — waiting (proposed) tasks are not done either.
  const totalCount = confirmedOpen.length + proposedOpen.length + finishedRows.length;
  // Never show 100% while something is still open or waiting (199/200 would round up).
  const donePct = totalCount > 0 ? Math.min(confirmedOpen.length + proposedOpen.length > 0 ? 99 : 100, Math.round((finishedRows.length / totalCount) * 100)) : 0;
  // Owner 2026-12-22: "pages are empty" — the page opened on an empty tab while 35 tasks waited in another.
  // Until the owner picks a tab himself, show the first tab that has something in it.
  const tab: TaskTab = pickedTab ?? (confirmedOpen.length ? 'today' : lateRows.length ? 'late' : proposedOpen.length ? 'proposed' : doneRows.length ? 'done' : 'today');
  const shown = tab === 'today' ? confirmedOpen : tab === 'late' ? lateRows : tab === 'proposed' ? proposedOpen : doneRows;

  const reloadAll = () => Promise.all([open.reload(), done.reload(), ov.reload()]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await reloadAll(); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };
  const openProgress = (id: string) => { setEditId(id); setState(null); setProgress(''); setBlocker(''); };

  const tabs = [
    { key: 'today' as TaskTab, label: bn ? `খোলা (${num(confirmedOpen.length, true)})` : `Open (${confirmedOpen.length})` },
    { key: 'late' as TaskTab, label: bn ? `দেরি (${num(lateRows.length, true)})` : `Late (${lateRows.length})` },
    { key: 'proposed' as TaskTab, label: bn ? `অপেক্ষমাণ (${num(proposedOpen.length, true)})` : `Waiting (${proposedOpen.length})` },
    { key: 'done' as TaskTab, label: bn ? `শেষ (${num(finishedRows.length, true)})` : `Done (${finishedRows.length})` },
  ];

  const privateVoice = cfg.data?.config?.ai?.private_voice ?? true;
  const familyAi = !!cfg.data?.config?.ai?.family_ai; // #38: say what really happens in family chats
  const separate = cfg.data?.vault?.family_store_separate;
  const vault: { title: string; masked: string; scope: string; lock: string }[] = [
    { title: bn ? 'কোড, OTP, পিন ও কার্ড নম্বর' : 'Codes, OTP, PIN, card numbers', masked: '••••', scope: bn ? 'সব বার্তা' : 'Every message', lock: bn ? 'সবসময় ঢাকা থাকে' : 'Always hidden' },
    { title: bn ? 'NID, পাসপোর্ট ও আর্থিক তথ্য' : 'NID, passport, money details', masked: '••••', scope: bn ? 'সহকারীর লেখা সব উত্তর' : 'All assistant replies', lock: bn ? 'আপনার অনুমতি ছাড়া কখনো নয়' : 'Never without your OK' },
    { title: bn ? 'পরিবারের ভয়েস ও ছবি' : 'Family voice & photos', masked: privateVoice ? (bn ? 'সিল করা' : 'Sealed') : (bn ? 'খোলা হয় না' : 'Not opened'), scope: bn ? 'শুধু পরিবার' : 'Family only', lock: privateVoice ? (familyAi ? (bn ? 'অর্থ বুঝে রাখে, পরিবারের নিয়ম মেনে নিজে উত্তর দেয়' : 'Understood, replies by the family rules') : (bn ? 'অর্থ বুঝে রাখে, নিজে উত্তর দেয় না' : 'Understood, never auto-replied')) : (bn ? 'সহকারী একদমই খোলে না' : 'Never opened') },
    { title: bn ? 'পরিবারের ফাইল রাখার জায়গা' : 'Family file storage', masked: separate === undefined ? '…' : separate ? (bn ? 'আলাদা' : 'Separate') : (bn ? 'সাধারণ' : 'Shared'), scope: bn ? 'ছবি, ভয়েস, ফাইল' : 'Photos, voice, files', lock: separate ? (bn ? 'আলাদা নিরাপদ জায়গায়' : 'Kept apart') : (bn ? 'আলাদা জায়গা এখনো ঠিক হয়নি' : 'No separate place yet') },
    { title: bn ? 'আপনার অবস্থান' : 'Your location', masked: bn ? 'লুকানো' : 'Hidden', scope: bn ? 'শুধু চেনা মানুষ' : 'Known people only', lock: bn ? 'ম্যাপ কোড/ঠিকানা কখনো যায় না' : 'Map code/address never sent' },
  ];

  const renderTask = (t: Task) => {
    const overdue = !t.is_done && isOverdue(t.due_at);
    const honest = t.is_done ? 'Completed' : t.proposed ? 'Awaiting Approval' : 'Pending';
    const who = t.contact_name || t.contact_phone;
    const meta = [t.due_at ? formatBangladeshDateTime(t.due_at, bn ? 'bn' : 'en') : (bn ? 'সময় ঠিক নেই' : 'No time'), t.source === 'ai' ? (bn ? 'সহকারী লিখেছে' : 'by assistant') : null, t.abandoned ? (bn ? 'বাদ দেওয়া (শেষ হয়নি)' : 'Set aside (not done)') : null].filter(Boolean).join(' • ');
    return (
      <SwipeTaskRow key={t.id} done={t.is_done} revealLabel={t.is_done ? (bn ? 'পুনরায় চালু' : 'Reopen') : (bn ? 'সম্পন্ন করুন' : 'Complete')}
        onToggle={() => void act(async () => { await va.toggleTask(t.id); showSnackbar(bn ? 'কাজের অবস্থা বদলেছে' : 'Task updated', 'success'); })}>
        <GlassCard style={{ margin: 0, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: t.is_done }} accessibilityLabel={t.title} disabled={busy} hitSlop={10}
              onPress={() => void act(() => va.toggleTask(t.id))}
              style={[s.check, { borderColor: t.is_done ? ctx.emerald.base : pal.glassBorder, backgroundColor: t.is_done ? ctx.emerald.base : 'transparent' }]}>
              {t.is_done ? <NocturneIcon name="check" size={14} color="#FFFFFF" /> : null}
            </Pressable>
            <Pressable style={{ flex: 1, minWidth: 0 }} accessibilityRole="button" accessibilityLabel={t.title}
              onPress={() => {
                // The person this task is for, when the server knows them; otherwise the task's own progress box.
                const cid = (t as Task & { contact_id?: string | null }).contact_id;
                if (cid) router.push({ pathname: '/contact', params: { id: cid } } as never);
                else if (!t.is_done) openProgress(t.id);
              }}>
              {who ? <Text numberOfLines={1} style={[s.who, { color: ctx.emerald.hi }]}>{who}</Text> : null}
              <Text style={[s.title, { color: pal.textPrimary, textDecorationLine: t.is_done ? 'line-through' : 'none', opacity: t.is_done ? 0.6 : 1 }]}>{t.title}</Text>
              <Text style={[s.meta, { color: pal.textSecondary }]}>{meta}</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <HonestStatusBadge status={honest} />
            {overdue ? <ContextBadge tone="danger" label={overdueDays(t.due_at) >= 7 ? (bn ? 'অনেক দিনের দেরি' : 'Very overdue') : (bn ? 'দেরি' : 'Overdue')} /> : null}
            <View style={{ flex: 1 }} />
            {t.proposed && !t.is_done ? (
              <NocturneButton size="sm" label={bn ? 'নিশ্চিত' : 'Confirm'} disabled={busy}
                onPress={() => void act(async () => { await va.confirmTask(t.id); showSnackbar(bn ? 'কাজটি নিশ্চিত করা হয়েছে' : 'Task confirmed', 'success'); })} />
            ) : null}
            {!t.is_done ? <NocturneIconButton icon="list" accessibilityLabel={bn ? 'অগ্রগতি লিখুন' : 'Add progress'} onPress={() => openProgress(t.id)} /> : null}
            <NocturneIconButton icon="close" color={ctx.danger.hi} accessibilityLabel={bn ? 'মুছুন' : 'Delete'} onPress={() => setAskDelete({ id: t.id, title: t.title })} />
          </View>
        </GlassCard>
      </SwipeTaskRow>
    );
  };

  // Owner 2026-12-22: one person = ONE card. However many messages (and tasks) Abid sends, his work sits together in one
  // card with every item inside it — never a pile of separate cards for the same person. Tasks with no person stay single.
  type Group = { key: string; who: string; cid: string | null; items: Task[] };
  const groups: Group[] = [];
  const byKey = new Map<string, Group>();
  for (const t of shown) {
    const cid = (t as Task & { contact_id?: string | null }).contact_id ?? null;
    const key = cid ? `c:${cid}` : `t:${t.id}`;
    let g = byKey.get(key);
    if (!g) { g = { key, who: t.contact_name || t.contact_phone || '', cid, items: [] }; byKey.set(key, g); groups.push(g); }
    g.items.push(t);
  }
  /** "Abid Vatija: টাকা পাঠানো" → "টাকা পাঠানো" inside his own card (the card already says who). */
  const itemTitle = (t: Task, who: string) => {
    const name = (who || '').trim();
    return name && t.title.startsWith(`${name}:`) ? t.title.slice(name.length + 1).trim() || t.title : t.title;
  };
  const renderGroup = (g: Group) => {
    if (g.items.length === 1 && g.items[0]) return renderTask(g.items[0]);
    const openItems = g.items.filter((t) => !t.is_done);
    const late = openItems.filter((t) => isOverdue(t.due_at)).length;
    const waiting = openItems.filter((t) => t.proposed).length;
    return (
      <GlassCard key={g.key} style={{ margin: 0, gap: 8 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={g.who} disabled={!g.cid}
          onPress={() => { if (g.cid) router.push({ pathname: '/contact', params: { id: g.cid } } as never); }}
          style={[s.row, { alignItems: 'flex-start' }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={[s.groupWho, { color: ctx.emerald.hi }]}>{g.who}</Text>
            <Text style={[s.meta, { color: pal.textSecondary }]}>
              {bn ? `${num(g.items.length, true)}টি কাজ এক জায়গায়${waiting ? ` • অপেক্ষমাণ ${num(waiting, true)}` : ''}${late ? ` • দেরি ${num(late, true)}` : ''}`
                : `${g.items.length} tasks together${waiting ? ` • ${waiting} waiting` : ''}${late ? ` • ${late} late` : ''}`}
            </Text>
          </View>
          {openItems.length > 1 && openItems.every((t) => !t.proposed) ? (
            <NocturneButton size="sm" variant="secondary" label={bn ? 'সব শেষ' : 'All done'} disabled={busy}
              onPress={() => void act(async () => { for (const t of openItems) await va.toggleTask(t.id); showSnackbar(bn ? `${g.who}-এর সব কাজ শেষ` : 'All done', 'success'); })} />
          ) : null}
        </Pressable>
        {g.items.map((t, i) => {
          const overdue = !t.is_done && isOverdue(t.due_at);
          const meta = [t.due_at ? formatBangladeshDateTime(t.due_at, bn ? 'bn' : 'en') : null, t.proposed && !t.is_done ? (bn ? 'নিশ্চিত করুন' : 'confirm') : null,
            overdue ? (bn ? 'দেরি' : 'late') : null].filter(Boolean).join(' • ');
          return (
            <View key={t.id} style={[s.itemRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: pal.glassBorder }]}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: t.is_done }} accessibilityLabel={t.title} disabled={busy} hitSlop={10}
                onPress={() => void act(() => va.toggleTask(t.id))}
                style={[s.check, { borderColor: t.is_done ? ctx.emerald.base : pal.glassBorder, backgroundColor: t.is_done ? ctx.emerald.base : 'transparent' }]}>
                {t.is_done ? <NocturneIcon name="check" size={14} color="#FFFFFF" /> : null}
              </Pressable>
              <Pressable style={{ flex: 1, minWidth: 0 }} accessibilityRole="button" accessibilityLabel={t.title} onPress={() => { if (!t.is_done) openProgress(t.id); }}>
                <Text style={[s.title, { color: pal.textPrimary, textDecorationLine: t.is_done ? 'line-through' : 'none', opacity: t.is_done ? 0.6 : 1 }]}>{itemTitle(t, g.who)}</Text>
                {meta ? <Text style={[s.meta, { color: overdue ? ctx.danger.hi : pal.textSecondary }]}>{meta}</Text> : null}
              </Pressable>
              {t.proposed && !t.is_done ? (
                <NocturneIconButton icon="check" accessibilityLabel={bn ? 'নিশ্চিত' : 'Confirm'}
                  onPress={() => void act(async () => { await va.confirmTask(t.id); showSnackbar(bn ? 'কাজটি নিশ্চিত করা হয়েছে' : 'Task confirmed', 'success'); })} />
              ) : null}
              <NocturneIconButton icon="close" color={ctx.danger.hi} accessibilityLabel={bn ? 'মুছুন' : 'Delete'} onPress={() => setAskDelete({ id: t.id, title: t.title })} />
            </View>
          );
        })}
      </GlassCard>
    );
  };

  return (
    <Page title={bn ? 'কাজ ও ভল্ট' : 'Tasks & vault'} hideHeader onRefresh={() => void reloadAll()} refreshing={(open.loading || done.loading) && !!(open.data || done.data)}>
      <View style={[s.row, { marginBottom: 2 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.h2, { color: pal.textPrimary }]}>{bn ? 'আপনার কাজ' : 'Your tasks'}</Text>
          <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'কাজ ডানে টানলে শেষ হয়।' : 'Swipe a task right to complete it.'}</Text>
        </View>
        <NocturneButton size="sm" icon="plus" label={bn ? 'নতুন কাজ' : 'New task'} onPress={() => setAddOpen(true)} />
      </View>

      <GlassCard tone="emerald" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <SvgCircleRing pct={donePct} color={ctx.emerald.base} size={64} label={bn ? `${num(donePct, true)}%` : `${donePct}%`} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? 'কাজের অগ্রগতি' : 'Task progress'}</Text>
          <Text style={[s.meta, { color: pal.textSecondary }]}>
            {bn ? `খোলা ${num(confirmedOpen.length, true)} • অপেক্ষমাণ ${num(proposedOpen.length, true)} • দেরি ${num(lateRows.length, true)} • শেষ ${num(finishedRows.length, true)}`
              : `Open ${confirmedOpen.length} • Waiting ${proposedOpen.length} • Late ${lateRows.length} • Done ${finishedRows.length}`}
          </Text>
        </View>
      </GlassCard>

      <MachineTaskCleanup onChanged={() => void reloadAll()} />

      <ChipScroll items={tabs} value={tab} onChange={(k) => { setTab(k); setVisibleCount(20); }} />

      <Status loading={tab === 'done' ? done.loading && !done.data : open.loading && !open.data} error={tab === 'done' ? (done.data ? null : done.error) : (open.data ? null : open.error)} onRetry={() => void reloadAll()} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {tab === 'late' && lateRows.length > 0 ? (
        <Text style={[s.meta, { color: pal.textSecondary }]}>
          {longLateRows.length > 0
            ? (bn ? `${num(longLateRows.length, true)}টি কাজের ৭ দিনের বেশি দেরি — এগুলো আগে দেখুন।` : `${longLateRows.length} tasks are over 7 days overdue — look at these first.`)
            : (bn ? 'সব দেরি হওয়া কাজ ৭ দিনের কম — এখনো সামলানো যাবে।' : 'All overdue tasks are under 7 days late.')}
        </Text>
      ) : null}
      {shown.length === 0 && !(tab === 'done' ? done.loading : open.loading) ? (
        <GlassCard><Text style={[s.body, { color: pal.textSecondary }]}>
          {tab === 'today' ? (bn ? 'আজকের কোনো কাজ বাকি নেই' : 'No open tasks today')
            : tab === 'late' ? (bn ? 'দেরি হওয়া কোনো কাজ নেই' : 'No overdue tasks')
              : tab === 'proposed' ? (bn ? 'অপেক্ষমাণ কোনো প্রস্তাবিত কাজ নেই' : 'No waiting tasks')
                : (bn ? 'এখনো কিছু শেষ হয়নি' : 'Nothing done yet')}
        </Text></GlassCard>
      ) : null}

      <View style={{ gap: 8 }}>{groups.slice(0, visibleCount).map(renderGroup)}</View>
      {groups.length > visibleCount ? (
        <NocturneButton variant="secondary" label={bn ? `আরও দেখান (${num(groups.length - visibleCount, true)}টি বাকি)` : `Show more (${groups.length - visibleCount} left)`} onPress={() => setVisibleCount((c) => c + 25)} />
      ) : null}

      <GlassCard style={{ gap: 8 }}>
        <Text style={[s.cardTitle, { color: pal.textPrimary }]}>{bn ? 'কাজ সাজানো' : 'Organise tasks'}</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <NocturneButton variant="secondary" size="sm" icon="ai" label={bn ? 'সহকারী দিয়ে সাজান' : 'Organise with AI'} disabled={busy} style={{ flexGrow: 1 }}
            onPress={() => void act(async () => { const r = await va.smartOrganizeTasks(); showSnackbar(bn ? `${num(r.confirmed, true)}টি কাজ নিশ্চিত ও সাজানো হয়েছে` : `Organized ${r.confirmed} tasks`, 'success'); })} />
          <NocturneButton variant="secondary" size="sm" label={bn ? '৭ দিনের পুরোনো কাজ বন্ধ' : 'Close 7-day-old'} disabled={busy} style={{ flexGrow: 1 }}
            onPress={() => void act(async () => { const r = await va.cleanOldTasks(7); showSnackbar(bn ? `${num(r.closed, true)}টি পুরোনো কাজ বন্ধ হয়েছে` : `Closed ${r.closed} old tasks`, 'success'); })} />
        </View>
      </GlassCard>

      <GlassCard tone="ocean" style={{ gap: 7 }}>
        <Text style={[s.vaultTitle, { color: '#7DD3FC' }]}>🔒 {bn ? 'সুরক্ষিত ব্যক্তিগত ভল্ট (সব ঢাকা থাকে)' : 'Protected private vault'}</Text>
        <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'NID, পাসপোর্ট, মামলা/জমি ও আর্থিক তথ্য কখনো অনুমতি ছাড়া প্রকাশ হবে না।' : 'NID, passport, case/land and money details are never shared without your OK.'}</Text>
        {vault.map((v) => (
          <GlassCard key={v.title} style={{ padding: 10, margin: 0 }}>
            <View style={s.row}>
              <Text style={[s.vaultItem, { color: pal.textPrimary }]}>{v.title}</Text>
              <ContextBadge tone="ocean" label={v.masked} />
            </View>
            <Text style={[s.meta, { color: pal.textMuted, marginTop: 2 }]}>{v.scope} • {v.lock}</Text>
          </GlassCard>
        ))}
      </GlassCard>

      <NocturneSheet visible={addOpen} title={bn ? 'নতুন কাজ / রিমাইন্ডার' : 'New task / reminder'} subtitle={bn ? 'আপনার তালিকায় যোগ হবে' : 'Added to your list'} onClose={() => setAddOpen(false)}>
        <View style={{ gap: 10, paddingTop: 10 }}>
          <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'কাজের বিবরণ' : 'Task'}</Text>
          <TextInput autoFocus value={title} onChangeText={setTitle} placeholder={bn ? 'যেমন: কাল সকালে ব্যাংকে যাওয়া' : 'e.g. bank tomorrow morning'} placeholderTextColor={pal.textMuted}
            style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glass }]} />
          <NocturneButton label={bn ? 'সংরক্ষণ করুন' : 'Save'} disabled={busy}
            onPress={() => {
              if (!title.trim()) { showSnackbar(bn ? 'প্রথমে কাজটি লিখুন' : 'Write the task first', 'info'); return; }
              void act(async () => { await va.addTask(title.trim()); setTitle(''); setAddOpen(false); showSnackbar(bn ? 'নতুন কাজ যোগ হয়েছে' : 'Task added', 'success'); });
            }} />
        </View>
      </NocturneSheet>

      <NocturneSheet visible={!!editId} title={bn ? 'কাজের অগ্রগতি' : 'Task progress'} subtitle={bn ? 'এটা শুধু আপনিই লিখতে পারেন। কেউ জিজ্ঞেস করলে সহকারী এটা দেখেই সত্যি উত্তর দেবে।' : 'Only you can write this.'} onClose={() => setEditId(null)}>
        <View style={{ gap: 10, paddingTop: 10 }}>
          <ChipScroll<ProgState> items={STATES.map((k) => ({ key: k, label: bn ? STATE_LABEL[k].bn : STATE_LABEL[k].en }))} value={state ?? undefined} onChange={(k) => setState(state === k ? null : k)} />
          <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'কতদূর হলো' : 'Progress so far'}</Text>
          <TextInput multiline value={progress} onChangeText={setProgress} placeholderTextColor={pal.textMuted}
            style={[s.input, s.multi, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glass }]} />
          <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? 'কী আটকে আছে (থাকলে)' : 'What is blocking it'}</Text>
          <TextInput multiline value={blocker} onChangeText={setBlocker} placeholderTextColor={pal.textMuted}
            style={[s.input, s.multi, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glass }]} />
          <NocturneButton label={bn ? 'সংরক্ষণ' : 'Save'} disabled={busy || (!state && !progress.trim() && !blocker.trim())}
            onPress={() => {
              const id = editId;
              if (!id) return;
              void act(async () => {
                await va.taskProgress(id, { ...(state ? { status: state } : {}), ...(progress.trim() ? { progress: progress.trim() } : {}), ...(blocker.trim() ? { blocker: blocker.trim() } : {}) });
                setEditId(null);
                showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success');
              });
            }} />
        </View>
      </NocturneSheet>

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
      <HelperLinks group="tasks" here="/tasks" />
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  h2: { fontSize: 18, lineHeight: 26, fontFamily: fonts.displayBold },
  cardTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold },
  vaultTitle: { fontSize: 14.5, lineHeight: 21, fontFamily: fonts.displayBold },
  vaultItem: { flex: 1, fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold },
  who: { fontSize: 12, lineHeight: 17, fontFamily: fonts.bold },
  groupWho: { fontSize: 14, lineHeight: 20, fontFamily: fonts.displayBold },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8 },
  title: { fontSize: 13, lineHeight: 19, fontFamily: fonts.bold },
  body: { fontSize: 12, lineHeight: 18, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.medium },
  check: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, fontSize: 13, fontFamily: fonts.medium },
  multi: { minHeight: 70, paddingTop: 10, textAlignVertical: 'top' },
});
