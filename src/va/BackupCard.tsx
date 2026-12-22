/**
 * সাপ্তাহিক ব্যাকআপ (রোডম্যাপ ধাপ ৪, ২০২৬-১২-১৬; নতুন সাজ ২০২৬-১২-১৮)।
 * মানুষ, বার্তা, কাজ ও নোট একটা ফাইলে ভরে মালিকের নিজের টেলিগ্রামে যায় — সপ্তাহে একবার, সুইচ চালু করলে।
 * পাঠানোর আগে ফাইলটা আবার খুলে মিলিয়ে দেখা হয়। চাবি/পাসওয়ার্ড কখনো ফাইলে থাকে না। গোপন চ্যাট গোপনই থাকে।
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { NocturneSwitch, useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts } from '../theme';
import { useAppFeedback } from '../ui/AppFeedback';
import { Pill, useKitColors } from './ui/Kit';
import { va, errTone, type BackupState } from './api';
import { useLoad } from './hooks';
import { num } from './bd';

export function BackupCard() {
  const { bn } = useNocturnePalette();
  const { pal, ctx, soft } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const st = useLoad(() => va.backupStatus(), 'backup-status');
  const [busy, setBusy] = useState(false);
  const d: BackupState | null | undefined = st.data;

  const WHY: Record<string, string> = {
    'telegram-not-connected': 'টেলিগ্রাম যুক্ত নেই — আগে টেলিগ্রাম যুক্ত করুন',
    'verify-failed': 'ফাইল মিলিয়ে দেখায় গরমিল — পাঠানো হয়নি',
    'send-failed': 'টেলিগ্রামে পাঠানো যায়নি — একটু পরে আবার চাপুন',
    'store-failed': 'অনলাইন ভাণ্ডারে রাখা যায়নি — একটু পরে আবার চাপুন',
  };
  const act = async (kind: 'on' | 'off' | 'now') => {
    setBusy(true);
    try {
      const r = kind === 'now' ? await va.backupNow() : await va.backupSwitch(kind === 'on');
      if (kind === 'now') {
        const ok = !!r.last?.ok;
        showSnackbar(ok ? (bn ? 'ব্যাকআপ টেলিগ্রামে পাঠানো হয়েছে' : 'Backup sent') : (bn ? WHY[r.last?.why ?? ''] ?? 'ব্যাকআপ হয়নি' : 'Backup failed'), ok ? 'success' : 'warning');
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
    <View style={[s.box, { backgroundColor: soft, borderColor: pal.glassBorder }]}>
      <View style={s.head}>
        <View style={[s.icon, { backgroundColor: d?.on ? ctx.emerald.soft : pal.glass, borderColor: d?.on ? ctx.emerald.border : pal.glassBorder }]}>
          <AppIcon name="cloud-upload-outline" size={18} color={d?.on ? ctx.emerald.base : pal.textSecondary} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.title, { color: pal.textPrimary }]}>{bn ? 'সাপ্তাহিক ব্যাকআপ' : 'Weekly backup'}</Text>
          <Text style={[s.hint, { color: pal.textMuted }]}>{lastLine}</Text>
        </View>
        <NocturneSwitch value={!!d?.on} disabled={busy} onChange={(v) => void act(v ? 'on' : 'off')} accessibilityLabel={bn ? 'সাপ্তাহিক ব্যাকআপ' : 'Weekly backup'} />
      </View>
      <Text style={[s.body, { color: pal.textSecondary }]}>
        {d && !d.telegram_ready && d.store_ready
          ? (bn ? 'সব মানুষ, বার্তা, কাজ ও নোট একটা ফাইলে আপনার নিজের গোপন অনলাইন ভাণ্ডারে রাখা হবে, রাখা হলে অ্যাপে খবর আসবে। কোনো চাবি বা পাসওয়ার্ড এতে থাকে না।'
            : 'People, messages, tasks and notes are kept as one file in your private online store; the app tells you. No keys or passwords inside.')
          : (bn ? 'সব মানুষ, বার্তা, কাজ ও নোট একটা ফাইলে আপনার টেলিগ্রামে যাবে। কোনো চাবি বা পাসওয়ার্ড এতে থাকে না।'
            : 'People, messages, tasks and notes go to your Telegram as one file. No keys or passwords inside.')}
      </Text>
      {d && !d.telegram_ready && !d.store_ready ? (
        <View style={[s.warn, { backgroundColor: ctx.gold.soft, borderColor: ctx.gold.border }]}>
          <AppIcon name="alert-outline" size={15} color={ctx.gold.hi} />
          <Text style={[s.hint, { color: ctx.gold.hi, flex: 1 }]}>{bn ? 'আগে টেলিগ্রাম যুক্ত করুন — তারপর ব্যাকআপ যাবে।' : 'Connect Telegram first.'}</Text>
        </View>
      ) : null}
      <Pill tone="primary" icon="cloud-upload-outline" label={bn ? 'এখনই ব্যাকআপ নিন' : 'Back up now'} loading={busy} disabled={busy || !(d?.telegram_ready || d?.store_ready)} onPress={() => void act('now')} />
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderRadius: 16, borderWidth: 1, padding: 12, gap: 9 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 36, height: 36, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  body: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium },
  hint: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium },
  warn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7 },
});
