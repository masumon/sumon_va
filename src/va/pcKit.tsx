/**
 * Shared pieces for the "আমার পিসি" pages: PC online status, the offline banner, the four page states
 * (loading / empty / problem / ready), the fingerprint gate for risky work, and the approval card.
 */
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { AppText as Text } from '../ui/AppText';
import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshDateTime } from '../i18n/date-time';
import { Pill, Section, Tag, useKitColors, type TagTone } from './ui/Kit';
import { useLoad } from './hooks';
import { errorText, pcApi, pcPanel, type Approval, type PcStatus } from './pc';

export function useBn() {
  const { language } = useAppPreferences();
  const bn = language === 'bn';
  return { bn, language, t: (b: string, e: string) => (bn ? b : e) };
}

/** Is the PC on? Asked when the page opens and every 15 s while it is open (the app's shared loader). */
export function usePcStatus() {
  const q = useLoad(() => pcApi.status(), 'pc-status', 15_000);
  const pc: PcStatus | null | undefined = q.data ? q.data[0] ?? null : q.error ? null : undefined;  // undefined = still asking
  return { pc, online: !!pc?.online, known: pc !== undefined, reload: q.reload };
}

/** A clear banner while the PC is off; pages grey out their buttons with `online`. */
export function OfflineBanner({ pc }: { pc: PcStatus | null | undefined }) {
  const { t, language } = useBn();
  const { pal } = useKitColors();
  if (pc === undefined || pc?.online) return null;
  const seen = pc?.last_seen_at ? formatBangladeshDateTime(new Date(pc.last_seen_at), language) : '';
  return (
    <Section tone="danger" icon="monitor-off" title={pc ? t('পিসি এখন অফলাইন', 'The PC is offline') : t('কোনো পিসি যুক্ত নেই', 'No PC connected')}>
      <Text style={{ color: pal.textSecondary, lineHeight: 21 }}>
        {pc
          ? t(`পিসি চালু হলে এই পাতার কাজ আবার চলবে।${seen ? ` শেষ দেখা: ${seen}` : ''}`, `Works again when the PC is on.${seen ? ` Last seen: ${seen}` : ''}`)
          : t('"আমার পিসি" পাতা থেকে কোড নিয়ে পিসি যুক্ত করুন।', 'Connect a PC from the "My PC" page.')}
      </Text>
    </Section>
  );
}

/** The four states of every list: loading, problem (with "try again"), empty, ready. */
export function StateBox({ loading, error, empty, emptyText, onRetry, children }: {
  loading: boolean; error?: string; empty?: boolean; emptyText: string; onRetry?: () => void; children?: ReactNode;
}) {
  const { t } = useBn();
  const { pal } = useKitColors();
  if (loading) {
    return (
      <View style={{ paddingVertical: 18, alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite">
        <ActivityIndicator color={pal.textSecondary} />
        <Text style={{ color: pal.textSecondary }}>{t('আনছি…', 'Loading…')}</Text>
      </View>
    );
  }
  if (error) {
    return (
      <View style={{ gap: 8, paddingVertical: 6 }} accessibilityLiveRegion="polite">
        <Text style={{ color: pal.textPrimary, lineHeight: 21 }}>⚠️ {error}</Text>
        {onRetry ? <Pill tone="neutral" icon="refresh" label={t('আবার চেষ্টা করুন', 'Try again')} onPress={onRetry} /> : null}
      </View>
    );
  }
  if (empty) return <Text style={{ color: pal.textSecondary, paddingVertical: 8, lineHeight: 21 }}>{emptyText}</Text>;
  return <>{children}</>;
}

/** Fingerprint/face (or the phone's own PIN) before risky work. A phone with no lock set lets the owner through. */
export async function confirmWithFinger(prompt: string, cancel: string): Promise<boolean> {
  try {
    const has = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
    if (!has) return true;
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel: cancel });
    return r.success;
  } catch {
    return false;
  }
}

const RISKY = new Set(['delete_to_recycle', 'power_action', 'close_app', 'run_command', 'move_or_rename']);
const STATUS_BN: Record<string, [string, TagTone]> = {
  pending: ['অনুমতির অপেক্ষায়', 'gold'], done: ['হয়েছে', 'emerald'], denied: ['না বলা হয়েছে', 'ocean'],
  expired: ['মেয়াদ শেষ', 'ocean'], failed: ['হয়নি', 'danger'], undone: ['ফেরত আনা হয়েছে', 'ocean'],
};
const TOOL_BN: Record<string, string> = {
  delete_to_recycle: 'রিসাইকেল বিনে পাঠানো', move_or_rename: 'সরানো / নাম বদল', run_command: 'পিসিতে কমান্ড চালানো',
  power_action: 'পাওয়ার', close_app: 'প্রোগ্রাম বন্ধ',
};

/** Approval cards, asked every 30 s while the page is open (only while the PC is online). */
export function useApprovals(status: 'pending' | 'all' = 'pending', enabled = true) {
  const q = useLoad(() => pcPanel.approvals(status).then((r) => r.items ?? []), `pc-approvals-${status}`, 30_000, { enabled });
  return { items: enabled ? q.data : null, error: enabled ? q.error ?? '' : '', reload: () => { void q.reload(); } };
}

/** Owner rule (no technical words): "PID 15456" means nothing to the owner — the program's name follows in the result. */
const plainPc = (v?: string | null) => (v ?? '').replace(/[:：]?\s*\(?\bPID\s*[:#]?\s*\d+\)?/gi, '').replace(/\s{2,}/g, ' ').trim();

/** One approval card: what the assistant wants to do, then "allow" (fingerprint first) / "no" / "bring it back". */
export function ApprovalCard({ item, onChanged, disabled }: { item: Approval; onChanged: (msg: string, ok: boolean) => void; disabled?: boolean }) {
  const { t, language } = useBn();
  const { pal } = useKitColors();
  const [busy, setBusy] = useState('');
  const risky = RISKY.has(item.tool);
  const [label, tone] = STATUS_BN[item.status] ?? [item.status, 'ocean' as TagTone];
  const when = item.time ? formatBangladeshDateTime(new Date(item.time), language) : '';

  const act = async (decision: 'approve' | 'deny' | 'undo') => {
    if (busy) return;
    if (decision !== 'deny') {
      const ok = await confirmWithFinger(
        decision === 'approve' ? t('অনুমতি দিতে আঙুল দিন', 'Confirm to allow') : t('ফেরত আনতে আঙুল দিন', 'Confirm to undo'), t('বাতিল', 'Cancel'));
      if (!ok) return;
    }
    setBusy(decision);
    try {
      const r = await pcPanel.decide(item.id, decision);
      const msg = decision === 'approve' ? t('অনুমতি দেওয়া হয়েছে', 'Allowed') : decision === 'deny' ? t('বাতিল করা হয়েছে', 'Refused') : t('ফেরত আনা হয়েছে', 'Brought back');
      onChanged(r.result && /[\u0980-\u09FF]/.test(r.result) ? r.result : msg, true);
    } catch (e) {
      onChanged(errorText(e), false);
    } finally {
      setBusy('');
    }
  };

  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: risky && item.status === 'pending' ? 'rgba(248,113,113,0.45)' : pal.glassBorder, backgroundColor: pal.glassDeep }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, color: pal.textSecondary }}>{TOOL_BN[item.tool] ?? t('সহকারীর কাজ', 'Assistant task')}{when ? ` · ${when}` : ''}</Text>
        <Tag tone={tone} label={label} />
      </View>
      <Text style={{ color: pal.textPrimary, lineHeight: 21 }} selectable>{plainPc(item.summary)}</Text>
      {/* the result is hidden when it only repeats the summary ("শুরু হয়েছে: <same text>") */}
      {item.result && item.status !== 'pending' && !plainPc(item.result).includes(plainPc(item.summary)) ? <Text style={{ color: pal.textSecondary, lineHeight: 20 }}>{plainPc(item.result)}</Text> : null}
      {item.status === 'pending' ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pill flex tone={risky ? 'danger' : 'primary'} icon="fingerprint" label={t('অনুমতি দিন', 'Allow')} loading={busy === 'approve'} disabled={disabled || !!busy} onPress={() => void act('approve')} />
          <Pill flex tone="neutral" icon="close" label={t('না', 'No')} loading={busy === 'deny'} disabled={disabled || !!busy} onPress={() => void act('deny')} />
        </View>
      ) : item.can_undo && item.status === 'done' ? (
        <Pill tone="gold" icon="undo" label={t('ফেরত আনুন', 'Bring it back')} loading={busy === 'undo'} disabled={disabled || !!busy} onPress={() => void act('undo')} />
      ) : null}
    </View>
  );
}

/** Home card: online or not, last contact, which AI is first, PC load, and a one-tap AI test. */
export function PcHealthCard({ pc, online }: { pc: PcStatus; online: boolean }) {
  const { t, language } = useBn();
  const { pal } = useKitColors();
  const aiQ = useLoad(() => pcPanel.ai(), 'pc-ai', 60_000, { enabled: online });
  const healthQ = useLoad(() => pcPanel.health(), 'pc-health', 60_000, { enabled: online });
  const firstAi = aiQ.data ? (aiQ.data.providers ?? []).find((p) => p.enabled) ?? null : undefined;
  const ai = firstAi ? { id: firstAi.id, label: firstAi.label || firstAi.provider } : firstAi;
  const freeC = healthQ.data?.health?.c_free_gb;
  const disk = freeC != null ? `C: ${freeC} GB` : '';
  const [test, setTest] = useState('');
  const [busy, setBusy] = useState(false);
  const runTest = async () => {
    if (!ai || busy) return;
    setBusy(true); setTest('');
    try { const r = await pcPanel.aiAction('test', ai.id); setTest(r.reply ?? ''); } catch (e) { setTest(errorText(e)); } finally { setBusy(false); }
  };
  const seen = pc.last_seen_at ? formatBangladeshDateTime(new Date(pc.last_seen_at), language) : t('কখনো না', 'never');
  return (
    <Section tone={online ? 'emerald' : 'danger'} icon="heart-pulse" title={t('পিসির স্বাস্থ্য', 'PC health')}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Tag tone={online ? 'emerald' : 'danger'} label={online ? t('অনলাইন', 'Online') : t('অফলাইন', 'Offline')} />
        {disk ? <Tag tone="ocean" label={disk} /> : null}
        {online && ai ? <Tag tone="gold" label={`AI: ${ai.label}`} /> : null}
        {online && ai === null ? <Tag tone="danger" label={t('কোনো AI চালু নেই', 'No AI on')} /> : null}
      </View>
      <Text style={{ color: pal.textSecondary }}>{t('শেষ সংযোগ: ', 'Last contact: ')}{seen}</Text>
      {test ? <Text style={{ color: pal.textPrimary }}>{test}</Text> : null}
      {online && ai ? <Pill tone="soft" icon="flask-outline" label={t('AI পরীক্ষা', 'Test the AI')} loading={busy} disabled={busy} onPress={() => void runTest()} /> : null}
    </Section>
  );
}
