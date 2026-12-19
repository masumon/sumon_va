import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { useAppPreferences } from '../src/app/AppPreferences';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { Page } from '../src/va/Page';
import { Pill, Section, Tag, useKitColors } from '../src/va/ui/Kit';
import { PcHealthCard, useApprovals } from '../src/va/pcKit';
import { errorText, pcApi, type PcCommand, type PcStatus } from '../src/va/pc';

/** Big buttons on the PC home: each opens its own page. */
const TILES: { href: string; icon: string; bn: string; en: string; needsOnline: boolean; primary?: boolean }[] = [
  { href: '/pc-assistant', icon: 'microphone-message', bn: 'সহকারীকে বলুন', en: 'Tell the assistant', needsOnline: true, primary: true },
  { href: '/pc-approvals', icon: 'shield-check-outline', bn: 'অনুমতি', en: 'Approvals', needsOnline: false },
  { href: '/pc-apps', icon: 'apps', bn: 'প্রোগ্রাম ও পাওয়ার', en: 'Programs & power', needsOnline: true },
  { href: '/pc-files', icon: 'folder-outline', bn: 'ফাইল', en: 'Files', needsOnline: true },
  { href: '/pc-worklog', icon: 'clipboard-text-outline', bn: 'কাজের খাতা', en: 'Work log', needsOnline: false },
  { href: '/pc-ai', icon: 'brain', bn: 'AI ম্যানেজার', en: 'AI manager', needsOnline: true },
];

const ACTION_BN: Record<string, string> = { lock: 'পিসি লক', worklog_add: 'কাজ যোগ', worklog_update: 'কাজ বদল', notify: 'পিসিতে বার্তা' };
const STATUS_BN: Record<string, string> = { pending: 'অপেক্ষায়', done: 'হয়েছে', failed: 'হয়নি' };

/** "💻 আমার পিসি" home: is the PC on, live screen and lock, big buttons to every PC page, recent commands, pairing. */
export default function PcScreen() {
  const { language } = useAppPreferences();
  const bn = language === 'bn';
  const t = (b: string, e: string) => (bn ? b : e);
  const n = (v: number) => formatBangladeshNumber(v, language);
  const { pal } = useKitColors();

  const [pcs, setPcs] = useState<PcStatus[] | null>(null);
  const [cmds, setCmds] = useState<PcCommand[]>([]);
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
    } catch (e) {
      setNote(errorText(e));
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
    try { await fn(); if (ok) setNote(ok); await load(); } catch (e) { setNote(errorText(e)); } finally { setBusy(''); }
  };

  const lock = () => run('lock', async () => {
    const r = await pcApi.command('lock');
    setNote(r.queued ? t('পিসি বন্ধ — চালু হলেই লক হবে', 'PC is off — it will lock when it comes on') : t('পিসি লক করা হয়েছে', 'PC locked'));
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
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {TILES.map((k) => {
              const red = k.href === '/pc-approvals' && waiting > 0;
              const label = k.href === '/pc-approvals' && waiting ? t(`অনুমতি (${n(waiting)})`, `Approvals (${waiting})`) : bn ? k.bn : k.en;
              return (
                <View key={k.href} style={{ width: '48.5%' }}>
                  <Pill flex tone={red ? 'danger' : k.primary ? 'primary' : 'neutral'} icon={k.icon as never} label={label}
                    disabled={k.needsOnline && !online} onPress={() => router.push(k.href as never)} />
                </View>
              );
            })}
          </View>
        ) : null}

        {pc ? <PcHealthCard pc={pc} online={online} /> : null}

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
