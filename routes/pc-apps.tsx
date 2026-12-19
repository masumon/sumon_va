import { useCallback, useState } from 'react';
import { FlatList, View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { Pill, Section, useKitColors } from '../src/va/ui/Kit';
import { errorText, pcPanel, type PcApp } from '../src/va/pc';
import { ApprovalCard, OfflineBanner, StateBox, useApprovals, useBn, useFocusPoll, usePcStatus } from '../src/va/pcKit';

const QUICK: { target: string; label: string; icon: string }[] = [
  { target: 'chrome', label: 'Chrome', icon: 'google-chrome' },
  { target: 'explorer', label: 'ফাইল এক্সপ্লোরার', icon: 'folder-outline' },
  { target: 'notepad', label: 'Notepad', icon: 'note-text-outline' },
  { target: 'code', label: 'VS Code', icon: 'microsoft-visual-studio-code' },
  { target: 'calc', label: 'ক্যালকুলেটর', icon: 'calculator-variant-outline' },
];

type Power = 'restart' | 'shutdown' | 'sleep' | 'cancel';
const POWER: { k: Power; icon: string; bn: string; en: string; warn: string }[] = [
  { k: 'restart', icon: 'restart', bn: 'রিস্টার্ট', en: 'Restart', warn: 'অনুমতি দেওয়ার ৬০ সেকেন্ড পর পিসি নতুন করে চালু হবে। খোলা কাজ সেভ করে নিন।' },
  { k: 'shutdown', icon: 'power', bn: 'বন্ধ করুন', en: 'Shut down', warn: 'পিসি পুরো বন্ধ হবে। দূর থেকে আর চালু করা যাবে না।' },
  { k: 'sleep', icon: 'power-sleep', bn: 'ঘুম', en: 'Sleep', warn: 'ঘুমালে দূর থেকে জাগানো যাবে না।' },
  { k: 'cancel', icon: 'cancel', bn: 'রিস্টার্ট/বন্ধ বাতিল', en: 'Cancel restart/shutdown', warn: 'আগে দেওয়া রিস্টার্ট বা বন্ধ থামানো হবে।' },
];

/** "প্রোগ্রাম ও পাওয়ার": what is open on the PC, open a program, close one (approval), restart / shut down / sleep (approval). */
export default function PcAppsScreen() {
  const { t, bn } = useBn();
  const { pal } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const { pc, online } = usePcStatus();
  const [apps, setApps] = useState<PcApp[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [closeIt, setCloseIt] = useState<PcApp | null>(null);
  const [power, setPower] = useState<Power | null>(null);
  const approvals = useApprovals('pending', online);

  const load = useCallback(() => {
    if (!online) return;
    pcPanel.apps().then((r) => { setApps(r.apps ?? []); setError(''); }).catch((e) => setError(errorText(e)));
  }, [online]);
  useFocusPoll(load, 20_000);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); showSnackbar(ok, 'success'); load(); approvals.reload(); } catch (e) { showSnackbar(errorText(e), 'danger'); } finally { setBusy(''); }
  };

  const openApp = (target: string, label: string) => run(`o${target}`, () => pcPanel.openApp(target), t(`${label} খোলা হচ্ছে`, `Opening ${label}`));
  const askClose = (a: PcApp) => run(`c${a.pid}`, () => pcPanel.closeApp({ pid: a.pid }), t('বন্ধ করার অনুমতি-কার্ড তৈরি হয়েছে, নিচে অনুমতি দিন', 'Approval card created below'));
  const askPower = (k: Power) => run(`p${k}`, () => pcPanel.power(k), t('অনুমতি-কার্ড তৈরি হয়েছে, নিচে আঙুলের ছাপ দিয়ে অনুমতি দিন', 'Approval card created below'));
  const powerInfo = POWER.find((p) => p.k === power);

  return (
    <Page title={t('প্রোগ্রাম ও পাওয়ার', 'Programs & power')} subtitle={t('পিসিতে কী খোলা আছে, খুলুন বা বন্ধ করুন', 'What is open on the PC')} scroll={false}>
      <FlatList
        style={{ flex: 1 }}
        data={online && !error ? apps ?? [] : []}
        keyExtractor={(a) => `${a.pid}`}
        contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <OfflineBanner pc={pc} />
            {approvals.items?.length ? (
              <Section tone="gold" icon="shield-check-outline" title={t('আপনার অনুমতির অপেক্ষায়', 'Waiting for you')}>
                {approvals.items.map((a) => (
                  <ApprovalCard key={a.id} item={a} disabled={!online} onChanged={(m, ok) => { showSnackbar(m, ok ? 'success' : 'danger'); approvals.reload(); load(); }} />
                ))}
              </Section>
            ) : null}
            <Section tone="emerald" icon="rocket-launch-outline" title={t('প্রোগ্রাম খুলুন', 'Open a program')}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {QUICK.map((q) => (
                  <Pill key={q.target} tone="soft" icon={q.icon as never} label={bn ? q.label : q.label.replace('ফাইল এক্সপ্লোরার', 'File Explorer').replace('ক্যালকুলেটর', 'Calculator')}
                    loading={busy === `o${q.target}`} disabled={!online || !!busy} onPress={() => void openApp(q.target, q.label)} />
                ))}
              </View>
            </Section>
            <Text style={{ color: pal.textSecondary, marginTop: 4 }}>{t('এখন পিসিতে খোলা আছে:', 'Open on the PC now:')}</Text>
            <StateBox loading={online && apps === null && !error} error={online ? error : ''} onRetry={load}
              empty={!online || !apps?.length} emptyText={online ? t('কোনো জানালা খোলা নেই।', 'No windows open.') : t('পিসি চালু হলে তালিকা দেখা যাবে।', 'Shows when the PC is on.')} />
          </View>
        }
        renderItem={({ item }) => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: pal.textPrimary }} numberOfLines={1}>{item.title || item.app}</Text>
              <Text style={{ color: pal.textSecondary }} numberOfLines={1}>{item.app}</Text>
            </View>
            <Pill tone="danger" icon="close-circle-outline" label={t('বন্ধ', 'Close')} loading={busy === `c${item.pid}`} disabled={!online || !!busy} onPress={() => setCloseIt(item)} />
          </View>
        )}
        ListFooterComponent={
          <Section tone="danger" icon="power" title={t('পাওয়ার', 'Power')}>
            <Text style={{ color: pal.textSecondary, lineHeight: 20 }}>
              {t('প্রতিটা কাজে আগে নিশ্চিত করবেন, তারপর আঙুলের ছাপ দিয়ে অনুমতি দিলে তবেই হবে।', 'Each asks you first, then needs your fingerprint.')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {POWER.map((p) => (
                <Pill key={p.k} tone={p.k === 'cancel' ? 'neutral' : 'danger'} icon={p.icon as never} label={bn ? p.bn : p.en}
                  loading={busy === `p${p.k}`} disabled={!online || !!busy} onPress={() => setPower(p.k)} />
              ))}
            </View>
          </Section>
        }
      />
      <AppConfirmDialog visible={!!closeIt} danger icon="close-circle-outline"
        title={t('এই প্রোগ্রাম বন্ধ করবেন?', 'Close this program?')}
        description={closeIt ? `${closeIt.title || closeIt.app}\n${t('সেভ না করা কাজ হারাতে পারে। এরপর আঙুলের ছাপ দিয়ে অনুমতি দিতে হবে।', 'Unsaved work may be lost. You will confirm with your fingerprint next.')}` : ''}
        confirmLabel={t('হ্যাঁ, অনুমতি চাই', 'Yes, ask')} cancelLabel={t('না', 'No')}
        onCancel={() => setCloseIt(null)} onConfirm={() => { const a = closeIt; setCloseIt(null); if (a) void askClose(a); }} />
      <AppConfirmDialog visible={!!power} danger={power !== 'cancel'} icon={(powerInfo?.icon ?? 'power') as never}
        title={powerInfo ? t(`পিসি ${powerInfo.bn}?`, `${powerInfo.en} the PC?`) : ''}
        description={powerInfo?.warn ?? ''}
        confirmLabel={t('হ্যাঁ, অনুমতি চাই', 'Yes, ask')} cancelLabel={t('না', 'No')}
        onCancel={() => setPower(null)} onConfirm={() => { const k = power; setPower(null); if (k) void askPower(k); }} />
    </Page>
  );
}
