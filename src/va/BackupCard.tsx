/**
 * সাপ্তাহিক ব্যাকআপ (রোডম্যাপ ধাপ ৪, ২০২৬-১২-১৬)।
 * মানুষ, বার্তা, কাজ ও নোট একটা ফাইলে ভরে মালিকের নিজের টেলিগ্রামে যায় — সপ্তাহে একবার, সুইচ চালু করলে।
 * পাঠানোর আগে ফাইলটা আবার খুলে মিলিয়ে দেখা হয়। চাবি/পাসওয়ার্ড কখনো ফাইলে থাকে না। গোপন চ্যাট গোপনই থাকে।
 */
import { useState } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { GlassCard, NocturneButton, NocturneSwitch, useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts } from '../theme';
import { useAppFeedback } from '../ui/AppFeedback';
import { va, errTone, type BackupState } from './api';
import { useLoad } from './hooks';
import { num } from './bd';

export function BackupCard() {
  const { bn, pal, ctx } = useNocturnePalette();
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
    <GlassCard style={{ gap: 8 }}>
      <Text style={{ fontFamily: fonts.displayBold, fontSize: 14.5, lineHeight: 21, color: pal.textPrimary }}>{bn ? 'সাপ্তাহিক ব্যাকআপ' : 'Weekly backup'}</Text>
      <Text style={{ color: pal.textSecondary, fontSize: 11.8, lineHeight: 17 }}>
        {bn ? 'সব মানুষ, বার্তা, কাজ ও নোট একটা ফাইলে আপনার টেলিগ্রামে যাবে। ফোন বা সহকারীর তথ্য হারালেও এখান থেকে সব ফেরানো যাবে। কোনো চাবি বা পাসওয়ার্ড এতে থাকে না।'
            : 'People, messages, tasks and notes go to your Telegram as one file. No keys or passwords inside.'}
      </Text>
      {d && !d.telegram_ready ? (
        <Text style={{ color: ctx.gold.hi, fontSize: 11.8, lineHeight: 17 }}>{bn ? 'আগে টেলিগ্রাম যুক্ত করুন — তারপর ব্যাকআপ যাবে।' : 'Connect Telegram first.'}</Text>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 12.5, lineHeight: 18, color: pal.textPrimary }}>{bn ? 'প্রতি সপ্তাহে নিজে নিজে' : 'Every week by itself'}</Text>
          <Text style={{ fontSize: 11, lineHeight: 16, color: pal.textSecondary }}>{lastLine}</Text>
        </View>
        <NocturneSwitch value={!!d?.on} disabled={busy} onChange={(v) => void act(v ? 'on' : 'off')} accessibilityLabel={bn ? 'সাপ্তাহিক ব্যাকআপ' : 'Weekly backup'} />
      </View>
      <NocturneButton size="sm" label={bn ? 'এখনই নিন' : 'Back up now'} disabled={busy || !d?.telegram_ready} onPress={() => void act('now')} />
    </GlassCard>
  );
}
