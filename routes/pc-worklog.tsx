import { useState } from 'react';
import { FlatList, View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { Choices, GlassInput, Pill, Section, useKitColors } from '../src/va/ui/Kit';
import { errorText, pcApi, pcPanel, type PcAction, type PcTask, type WorklogMatch } from '../src/va/pc';
import { OfflineBanner, StateBox, useBn, usePcStatus } from '../src/va/pcKit';
import { useLoad } from '../src/va/hooks';

const TOOL_BN: Record<string, string> = {
  open_app: 'প্রোগ্রাম খোলা', open_url: 'ওয়েবসাইট খোলা', search_files: 'ফাইল খোঁজা', list_dir: 'ফোল্ডার দেখা', read_file: 'ফাইল পড়া',
  screenshot: 'পর্দার ছবি', type_text: 'লেখা', press_key: 'কী চাপা', click: 'ক্লিক', manage_process: 'প্রোগ্রাম', delete_to_recycle: 'রিসাইকেল বিনে পাঠানো',
  move_or_rename: 'সরানো / নাম বদল', run_command: 'কমান্ড', power_action: 'পাওয়ার', worklog: 'কাজের খাতা',
  // Owner rule: no technical words — every PC tool has a plain Bangla name.
  system_health: 'পিসির অবস্থা দেখা', pc_lock: 'পিসি লক করা', get_pc_overview: 'পিসির খবর দেখা', take_screenshot: 'পর্দার ছবি',
  open_url_or_search: 'ওয়েবসাইট / খোঁজা', fetch_webpage: 'ওয়েবপাতা পড়া', read_local_file: 'ফাইল পড়া', read_document: 'নথি পড়া',
  write_local_file: 'ফাইলে লেখা', gui_action: 'মাউস / কিবোর্ড', run_powershell: 'কমান্ড', run_macro: 'কয়েক ধাপের কাজ',
  clipboard_get: 'কপি করা লেখা দেখা', clipboard_set: 'লেখা কপি করা', media_control: 'গান / ভিডিও চালানো', volume_control: 'শব্দ কম-বেশি',
  add_reminder: 'মনে করিয়ে দেওয়া', save_note: 'নোট রাখা', get_notes: 'নোট দেখা', delete_note: 'নোট মোছা',
  add_expense: 'খরচ লেখা', get_expenses: 'খরচ দেখা', remember_fact: 'মনে রাখা', recall_activity: 'আগের কাজ মনে করা',
  record_screen_clip: 'পর্দার ভিডিও', zip_and_send_telegram: 'টেলিগ্রামে পাঠানো',
  task_add: 'কাজ যোগ', task_list: 'কাজের তালিকা', task_update: 'কাজ হালনাগাদ',
};
/** Plain words for a step: a known name, otherwise a neutral label — never a raw code name like "system_health". */
const toolName = (tool: string) => TOOL_BN[tool] ?? (/^[a-z0-9_]+$/.test(tool) ? 'সহকারীর কাজ' : tool);
/** Details worth showing: "{}", "[]" or "null" mean nothing, so they are hidden. */
const argsText = (a?: string | null) => { const v = (a ?? '').trim(); return /^(\{\s*\}|\[\s*\]|null|None)?$/.test(v) ? '' : v; };

type Row = { kind: 'task'; task: PcTask } | { kind: 'act'; act: PcAction; i: number };

/** "কাজের খাতা": open tasks (add / done, works even while the PC is off) and what the assistant did today, with search. */
export default function PcWorklogScreen() {
  const { t } = useBn();
  const { pal } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const { pc, online } = usePcStatus();
  const [picked, setTab] = useState<'tasks' | 'done' | null>(null);  // null = not chosen yet
  const [found, setFound] = useState<WorklogMatch[] | null>(null);  // search results (null = normal view)
  const [searchErr, setSearchErr] = useState('');
  const [q, setQ] = useState('');
  const [newTask, setNewTask] = useState('');
  const [busy, setBusy] = useState('');

  const wl = useLoad(() => pcPanel.worklog(''), 'pc-worklog', 30_000, { enabled: online && found === null });
  const tasks: PcTask[] | null = found ? found.filter((m): m is Extract<WorklogMatch, { kind: 'task' }> => m.kind === 'task') : wl.data ? wl.data.tasks ?? [] : null;
  const acts: PcAction[] | null = found ? found.filter((m): m is Extract<WorklogMatch, { kind: 'action' }> => m.kind === 'action') : wl.data ? wl.data.actions ?? [] : null;
  // Owner 2026-12-22: no open tasks → open on "what was done" instead of an empty page.
  const tab: 'tasks' | 'done' = picked ?? (tasks && tasks.length === 0 && acts && acts.length > 0 ? 'done' : 'tasks');
  const error = found ? searchErr : wl.error ?? '';
  /** An empty query goes back to the normal view; otherwise the PC searches tasks and actions. */
  const load = (query = '') => {
    if (!query) { setFound(null); setSearchErr(''); void wl.reload(); return; }
    pcPanel.worklog(query).then((r) => { setFound(r.matches ?? []); setSearchErr(''); }).catch((e) => { setFound([]); setSearchErr(errorText(e)); });
  };

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); showSnackbar(ok, 'success'); load(q.trim()); } catch (e) { showSnackbar(errorText(e), 'danger'); } finally { setBusy(''); }
  };
  const add = () => {
    const title = newTask.trim();
    if (!title) return;
    void run('add', async () => {
      if (online) await pcPanel.addTask(title); else await pcApi.command('worklog_add', { title });
      setNewTask('');
    }, online ? t('কাজ যোগ হয়েছে', 'Task added') : t('পিসি চালু হলে কাজটি যোগ হবে', 'Will be added when the PC is on'));
  };
  const done = (id: number) => void run(`t${id}`,
    () => (online ? pcPanel.updateTask(id, 'done') : pcApi.command('worklog_update', { id, status: 'done' })), t('শেষ হিসেবে রাখা হলো', 'Marked done'));

  const rows: Row[] = tab === 'tasks'
    ? (tasks ?? []).map((task) => ({ kind: 'task' as const, task }))
    : (acts ?? []).map((act, i) => ({ kind: 'act' as const, act, i }));
  const list = tab === 'tasks' ? tasks : acts;

  return (
    <Page title={t('কাজের খাতা', 'Work log')} subtitle={t('বাকি কাজ আর সহকারী যা করেছে', 'Open tasks and what the assistant did')} scroll={false}>
      <FlatList
        style={{ flex: 1 }}
        data={online && !error ? rows : []}
        keyExtractor={(r) => (r.kind === 'task' ? `t${r.task.id}` : `a${r.act.id}-${r.i}`)}
        contentContainerStyle={{ gap: 8, paddingBottom: 24 }}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <OfflineBanner pc={pc} />
            <Section tone="emerald" icon="plus-circle-outline" title={t('নতুন কাজ', 'New task')}>
              <GlassInput value={newTask} onChangeText={setNewTask} placeholder={t('যেমন: কাল সকালে হিসাব পাঠানো', 'e.g. send the accounts tomorrow')} accessibilityLabel={t('নতুন কাজ', 'New task')} />
              <Pill tone="primary" icon="plus" label={t('কাজ যোগ করুন', 'Add task')} loading={busy === 'add'} disabled={!newTask.trim() || !!busy} onPress={add} />
              {!online ? <Text style={{ color: pal.textSecondary }}>{t('পিসি বন্ধ থাকলেও লিখে রাখা যায়, চালু হলে যোগ হবে।', 'You can add it now; it is saved when the PC is on.')}</Text> : null}
            </Section>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <GlassInput value={q} onChangeText={setQ} placeholder={t('খাতায় খুঁজুন', 'Search the log')} accessibilityLabel={t('খাতায় খোঁজা', 'Search the log')} />
              </View>
              <Pill tone="soft" icon="magnify" label={t('খুঁজুন', 'Find')} disabled={!online} onPress={() => load(q.trim())} />
            </View>
            <Choices value={tab} onChange={setTab} options={['tasks', 'done'] as const}
              labelOf={(o) => (o === 'tasks' ? t('বাকি কাজ', 'Open tasks') : t('যা করা হলো', 'Done lately'))} />
            <StateBox loading={online && list === null && !error} error={online ? error : ''} onRetry={() => load(q.trim())}
              empty={!online || !rows.length}
              emptyText={!online ? t('পিসি চালু হলে খাতা দেখা যাবে।', 'Shows when the PC is on.')
                : tab === 'tasks' ? t('কোনো বাকি কাজ নেই। 👍', 'No open tasks. 👍') : t('সহকারী এখনো কিছু করেনি।', 'Nothing done yet.')} />
          </View>
        }
        renderItem={({ item: r }) => (r.kind === 'task' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: pal.textPrimary }}>{r.task.title}</Text>
              {r.task.due || r.task.detail ? <Text style={{ color: pal.textSecondary }} numberOfLines={2}>{[r.task.due, r.task.detail].filter(Boolean).join(' · ')}</Text> : null}
            </View>
            <Pill tone="soft" icon="check" label={t('শেষ', 'Done')} loading={busy === `t${r.task.id}`} disabled={!!busy} onPress={() => done(r.task.id)} />
          </View>
        ) : (
          <View style={{ padding: 10, borderRadius: 12, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep, gap: 2 }}>
            <Text style={{ color: pal.textPrimary }}>{r.act.ok === false ? '⚠️ ' : '✓ '}{toolName(r.act.tool)}</Text>
            <Text style={{ color: pal.textSecondary }} numberOfLines={2}>{[r.act.time, argsText(r.act.args)].filter(Boolean).join(' · ')}</Text>
          </View>
        ))}
      />
    </Page>
  );
}
