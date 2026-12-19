import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { AppText as Text } from '../src/ui/AppText';
import { useAppPreferences } from '../src/app/AppPreferences';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { Page } from '../src/va/Page';
import { GlassInput, Pill, Section, Tag, useKitColors } from '../src/va/ui/Kit';
import { useApprovals } from '../src/va/pcKit';
import { downloadToPhone, pcApi, pcPanel, uploadToPc, type PcCommand, type PcFile, type PcStatus, type PcTask } from '../src/va/pc';

const ACTION_BN: Record<string, string> = { lock: 'পিসি লক', worklog_add: 'কাজ যোগ', worklog_update: 'কাজ বদল', notify: 'পিসিতে বার্তা' };
const STATUS_BN: Record<string, string> = { pending: 'অপেক্ষায়', done: 'হয়েছে', failed: 'হয়নি' };

/** "💻 আমার পিসি": is the PC on, its live screen, work log, files, and pairing a new PC. */
export default function PcScreen() {
  const { language } = useAppPreferences();
  const bn = language === 'bn';
  const t = (b: string, e: string) => (bn ? b : e);
  const n = (v: number) => formatBangladeshNumber(v, language);
  const { pal } = useKitColors();

  const [pcs, setPcs] = useState<PcStatus[] | null>(null);
  const [cmds, setCmds] = useState<PcCommand[]>([]);
  const [tasks, setTasks] = useState<PcTask[] | null>(null);
  const [newTask, setNewTask] = useState('');
  const [dir, setDir] = useState<{ path: string; parent: string; items: PcFile[] } | null>(null);
  const [code, setCode] = useState<{ code: string; minutes: number } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [pull, setPull] = useState(false);

  const pc = pcs?.[0];
  const online = !!pc?.online;
  const approvals = useApprovals('pending', online);
  const waiting = approvals.items?.length ?? 0;

  const load = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([pcApi.status(), pcApi.commands()]);
      setPcs(s);
      setCmds(c.slice(0, 8));
      if (s[0]?.online) {
        try { setTasks((await pcPanel.worklog()).tasks ?? []); } catch { setTasks(null); }
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // Ask only while this screen is open (no battery/data use in the background).
  useFocusEffect(useCallback(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, 15000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [load]));

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key); setNote('');
    try { await fn(); if (ok) setNote(ok); await load(); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); } finally { setBusy(''); }
  };

  const lock = () => run('lock', async () => {
    const r = await pcApi.command('lock');
    setNote(r.queued ? t('পিসি বন্ধ — চালু হলেই লক হবে', 'PC is off — it will lock when it comes on') : t('পিসি লক করা হয়েছে', 'PC locked'));
  });

  const addTask = () => {
    const title = newTask.trim();
    if (!title) return;
    run('task', async () => {
      if (online) await pcPanel.addTask(title); else await pcApi.command('worklog_add', { title });
      setNewTask('');
    }, online ? t('কাজ যোগ হয়েছে', 'Task added') : t('পিসি চালু হলে কাজটি যোগ হবে', 'Will be added when the PC is on'));
  };

  const doneTask = (id: number) => run(`t${id}`, () => (online ? pcPanel.updateTask(id, 'done') : pcApi.command('worklog_update', { id, status: 'done' })));

  const openDir = (path = '') => run('dir', async () => setDir(await pcPanel.files(path)));

  const download = (f: PcFile) => run(`f${f.path}`, async () => {
    if (!(await downloadToPhone(f.path, f.name))) setNote(t('ফাইল আনা যায়নি', 'Could not download the file'));
  });

  const upload = () => run('up', async () => {
    const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (pick.canceled || !pick.assets?.[0] || !dir) return;
    const a = pick.assets[0];
    const ok = await uploadToPc(dir.path === 'DRIVES' ? '' : dir.path, { uri: a.uri, name: a.name, mimeType: a.mimeType });
    setNote(ok ? t('ফাইল পিসিতে পাঠানো হয়েছে', 'File sent to the PC') : t('ফাইল পাঠানো যায়নি', 'Could not send the file'));
    setDir(await pcPanel.files(dir.path === 'DRIVES' ? '' : dir.path));
  });

  const pair = () => run('pair', async () => setCode(await pcApi.pairCode()));

  const seen = pc?.last_seen_at ? formatBangladeshDateTime(new Date(pc.last_seen_at), language) : t('কখনো না', 'never');
  const info = pc?.info ?? {};

  return (
    <Page title={t('আমার পিসি', 'My PC')} subtitle={t('পর্দা দেখুন, চালান, ফাইল আনা-নেওয়া', 'See and use your PC, move files')}
      onRefresh={() => { setPull(true); load().finally(() => setPull(false)); }} refreshing={pull}>
      <View style={{ gap: 12 }}>
        {note ? <Text style={{ color: pal.textSecondary }}>{note}</Text> : null}

        {pcs && !pc ? (
          <Section tone="gold" icon="monitor-off" title={t('কোনো পিসি যুক্ত নেই', 'No PC connected')}>
            <Text style={{ color: pal.textSecondary, lineHeight: 21 }}>
              {t('নিচের বোতাম চাপুন। যে কোডটি আসবে, পিসিতে "pair_sumonix" খুলে সেটি লিখুন।', 'Tap below and type the code on the PC in "pair_sumonix".')}
            </Text>
          </Section>
        ) : null}

        {pc ? (
          <Section tone={online ? 'emerald' : 'danger'} icon={online ? 'monitor' : 'monitor-off'}
            title={online ? (pc.locked ? t('পিসি চালু, তালা দেওয়া', 'PC on, locked') : t('পিসি চালু আছে', 'PC is on')) : t('পিসি বন্ধ বা অফলাইন', 'PC is off or offline')}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {info.cpu != null ? <Tag tone="ocean" label={`CPU ${n(info.cpu)}%`} /> : null}
              {info.ram != null ? <Tag tone="ocean" label={`${t('মেমরি', 'RAM')} ${n(info.ram)}%`} /> : null}
              {info.battery != null ? <Tag tone="gold" label={`${t('ব্যাটারি', 'Battery')} ${n(info.battery)}%`} /> : null}
              {pc.pending ? <Tag tone="gold" label={`${n(pc.pending)}${t('টি কাজ অপেক্ষায়', ' waiting')}`} /> : null}
            </View>
            {!online ? <Text style={{ color: pal.textSecondary }}>{t('শেষ দেখা: ', 'Last seen: ')}{seen}</Text> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pill flex tone="primary" icon="gesture-tap" label={pc.locked ? t('তালা খুলুন', 'Unlock') : t('লাইভ পর্দা', 'Live screen')}
                disabled={!online || !pc.panel} onPress={() => router.push('/pc-screen' as never)} />
              <Pill flex tone="neutral" icon="lock-outline" label={t('লক করুন', 'Lock')} loading={busy === 'lock'} onPress={lock} />
            </View>
          </Section>
        ) : null}

        {pc ? (
          <View style={{ gap: 8 }}>
            <Pill tone="primary" icon="microphone-message" label={t('🎤 সহকারীকে বলুন', '🎤 Tell the assistant')}
              disabled={!online} onPress={() => router.push('/pc-assistant' as never)} />
            <Pill tone={waiting ? 'danger' : 'neutral'} icon="shield-check-outline"
              label={waiting ? t(`অনুমতি (${n(waiting)})`, `Approvals (${waiting})`) : t('অনুমতি', 'Approvals')}
              onPress={() => router.push('/pc-approvals' as never)} />
          </View>
        ) : null}

        {pc ? (
          <Section tone="ocean" icon="clipboard-text-outline" title={t('পিসির কাজের খাতা', 'PC work log')} fold="open">
            {tasks === null ? (
              <Text style={{ color: pal.textSecondary }}>{online ? t('দেখছি…', 'Loading…') : t('পিসি চালু হলে কাজের তালিকা দেখা যাবে। নতুন কাজ এখনই লিখে রাখতে পারেন।', 'The list shows when the PC is on. You can still add a task now.')}</Text>
            ) : tasks.length === 0 ? (
              <Text style={{ color: pal.textSecondary }}>{t('কোনো বাকি কাজ নেই', 'No open tasks')}</Text>
            ) : tasks.map((k) => (
              <View key={k.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, color: pal.textPrimary }}>{k.title}{k.due ? ` · ${k.due}` : ''}</Text>
                <Pill tone="soft" icon="check" label={t('শেষ', 'Done')} loading={busy === `t${k.id}`} onPress={() => doneTask(k.id)} />
              </View>
            ))}
            <GlassInput value={newTask} onChangeText={setNewTask} placeholder={t('নতুন কাজ লিখুন', 'New task')} accessibilityLabel={t('নতুন কাজ', 'New task')} />
            <Pill tone="primary" icon="plus" label={t('কাজ যোগ করুন', 'Add task')} loading={busy === 'task'} disabled={!newTask.trim()} onPress={addTask} />
          </Section>
        ) : null}

        {pc && online ? (
          <Section tone="ocean" icon="folder-outline" title={t('পিসির ফাইল', 'PC files')} fold>
            {!dir ? (
              <Pill tone="primary" icon="folder-open-outline" label={t('ফাইল দেখুন', 'Browse files')} loading={busy === 'dir'} onPress={() => openDir('')} />
            ) : (
              <View style={{ gap: 6 }}>
                <Text style={{ color: pal.textSecondary }} numberOfLines={1}>{dir.path === 'DRIVES' ? t('সব ড্রাইভ', 'All drives') : dir.path}</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pill flex tone="neutral" icon="arrow-up" label={t('উপরে', 'Up')} disabled={dir.path === 'DRIVES'} onPress={() => openDir(dir.parent === 'DRIVES' ? '' : dir.parent)} />
                  <Pill flex tone="primary" icon="upload" label={t('এখানে পাঠান', 'Send here')} disabled={dir.path === 'DRIVES'} loading={busy === 'up'} onPress={upload} />
                </View>
                {dir.items.map((f) => (
                  <Pressable key={f.path} accessibilityRole="button" onPress={() => (f.is_dir ? openDir(f.path) : download(f))}
                    style={({ pressed }) => ({ paddingVertical: 8, opacity: pressed ? 0.7 : 1, flexDirection: 'row', gap: 8 })}>
                    <Text style={{ color: pal.textPrimary }}>{f.is_dir ? '📁' : '📄'}</Text>
                    <Text style={{ flex: 1, color: pal.textPrimary }} numberOfLines={1}>{f.name}</Text>
                    {!f.is_dir ? <Text style={{ color: pal.textSecondary }}>{n(Math.max(1, Math.round(f.size / 1024)))} KB</Text> : null}
                  </Pressable>
                ))}
              </View>
            )}
          </Section>
        ) : null}

        {cmds.length ? (
          <Section tone="ocean" icon="history" title={t('পিসিকে দেওয়া শেষ কাজগুলো', 'Recent PC commands')} fold>
            {cmds.map((c) => (
              <View key={c.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <Text style={{ flex: 1, color: pal.textPrimary }}>{bn ? ACTION_BN[c.action] ?? c.action : c.action}</Text>
                <Tag tone={c.status === 'done' ? 'emerald' : c.status === 'failed' ? 'danger' : 'gold'} label={bn ? STATUS_BN[c.status] ?? c.status : c.status} />
              </View>
            ))}
          </Section>
        ) : null}

        <Section tone="ocean" icon="link-variant" title={t('নতুন পিসি যুক্ত করুন', 'Connect a PC')} fold={pc ? true : 'open'}>
          {code ? (
            <Text style={{ color: pal.textPrimary, fontSize: 22, letterSpacing: 3, textAlign: 'center' }} selectable>{code.code}</Text>
          ) : null}
          <Text style={{ color: pal.textSecondary, lineHeight: 21 }}>
            {code
              ? t(`কোডটি ${n(code.minutes)} মিনিট চলবে, একবারই। পিসিতে কোডটি লিখে সহকারী একবার বন্ধ করে চালু করুন।`, `The code works once for ${code.minutes} minutes.`)
              : t('কোড নিয়ে পিসিতে লিখলে পিসি এই অ্যাপের সাথে যুক্ত হবে।', 'Get a code and type it on the PC.')}
          </Text>
          <Pill tone="primary" icon="key-outline" label={t('কোড নিন', 'Get code')} loading={busy === 'pair'} onPress={pair} />
        </Section>
      </View>
    </Page>
  );
}
