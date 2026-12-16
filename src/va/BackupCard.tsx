/**
 * সাপ্তাহিক ব্যাকআপ (রোডম্যাপ ধাপ ৪, ২০২৬-১২-১৬)।
 * মানুষ, বার্তা, কাজ ও নোট একটা ফাইলে ভরে মালিকের নিজের টেলিগ্রামে যায় — সপ্তাহে একবার, সুইচ চালু করলে।
 * পাঠানোর আগে ফাইলটা আবার খুলে মিলিয়ে দেখা হয়। চাবি/পাসওয়ার্ড কখনো ফাইলে থাকে না। গোপন চ্যাট গোপনই থাকে।
 */
import { useState } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppButton } from '../ui/AppSurface';
import { Card, ToggleRow, useKit } from '../ui/AppKit';
import { useAppFeedback } from '../ui/AppFeedback';
import { va, errTone, type BackupState } from './api';
import { useLoad } from './hooks';
import { num } from './bd';

export function BackupCard() {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const st = useLoad(() => va.backupStatus(), 'backup-status');
  const [busy, setBusy] = useState(false);
  const d: BackupState | null | undefined = st.data;

  const WHY: Record<string, string> = {
    'telegram-not-connected': 'টেলিগ্রাম যুক্ত নেই — আগে টেলিগ্রাম যুক্ত করুন',
    'verify-failed': 'ফাইল মিলিয়ে দেখায় গরমিল — পাঠানো হয়নি',
    'send-failed': 'টেলিগ্রামে পাঠানো যায়নি — একটু পরে আবার চাপুন',
  };
  const act = async (kind: 'on' | 'off' | 'now') => {
    setBusy(true);
    try {
      const r = kind === 'now' ? await va.backupNow() : await va.backupSwitch(kind === 'on');
      if (kind === 'now') {
        const ok = !!r.last?.ok;
        showSnackbar(ok ? (bn ? 'ব্যাকআপ টেলিগ্রামে পাঠানো হয়েছে ✓' : 'Backup sent ✓') : (bn ? WHY[r.last?.why ?? ''] ?? 'ব্যাকআপ হয়নি' : 'Backup failed'), ok ? 'success' : 'warning');
      } else {
        showSnackbar(bn ? (kind === 'on' ? 'সাপ্তাহিক ব্যাকআপ চালু হয়েছে' : 'সাপ্তাহিক ব্যাকআপ বন্ধ হয়েছে') : (kind === 'on' ? 'Weekly backup on' : 'Weekly backup off'), 'success');
      }
      await st.reload();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  const c = d?.last?.counts;
  const lastLine = d?.last_ok_day
    ? (bn ? `শেষ ব্যাকআপ: ${d.last_ok_day}` + (c ? ` · মানুষ ${num(c.wa_contacts ?? 0, true)} · বার্তা ${num(c.wa_messages ?? 0, true)}` : '') : `Last backup: ${d.last_ok_day}`)
    : (bn ? 'এখনো কোনো ব্যাকআপ নেওয়া হয়নি।' : 'No backup yet.');

  return (
    <Card icon="cloud-upload-outline" title={bn ? 'সাপ্তাহিক ব্যাকআপ' : 'Weekly backup'}>
      <Text style={{ color: colors.textSecondary }}>
        {bn ? 'সব মানুষ, বার্তা, কাজ ও নোট একটা ফাইলে আপনার টেলিগ্রামে যাবে। ফোন বা সহকারীর তথ্য হারালেও এখান থেকে সব ফেরানো যাবে। কোনো চাবি বা পাসওয়ার্ড এতে থাকে না।'
            : 'People, messages, tasks and notes go to your Telegram as one file. No keys or passwords inside.'}
      </Text>
      {d && !d.telegram_ready ? (
        <Text style={{ color: colors.warning, marginTop: 6 }}>{bn ? 'আগে টেলিগ্রাম যুক্ত করুন — তারপর ব্যাকআপ যাবে।' : 'Connect Telegram first.'}</Text>
      ) : null}
      <ToggleRow icon="calendar-sync" label={bn ? 'প্রতি সপ্তাহে নিজে নিজে' : 'Every week by itself'} hint={lastLine}
        value={!!d?.on} onChange={(v) => void act(v ? 'on' : 'off')} />
      <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>
        <AppButton icon="cloud-upload-outline" label={bn ? 'এখনই নিন' : 'Back up now'} disabled={busy || !d?.telegram_ready} onPress={() => void act('now')} />
      </View>
    </Card>
  );
}
