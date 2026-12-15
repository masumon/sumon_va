/**
 * ব্যাংক/OTP/নোটিফায়ার SMS থেকে সহকারীর বানানো কাজ এক চাপে সরানো (B-2, ২০২৬-১২-১৬)।
 * কিছু মোছে না — "পরিত্যক্ত" হয়, আর "ফেরান" চাপলে সব আগের মতো ফিরে আসে। মালিকের নিজের লেখা কাজে হাত দেয় না।
 */
import { useState } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppButton } from '../ui/AppSurface';
import { Card, useKit } from '../ui/AppKit';
import { useAppFeedback } from '../ui/AppFeedback';
import { va, errTone } from './api';
import { useLoad } from './hooks';
import { num } from './bd';

export function MachineTaskCleanup({ onChanged }: { onChanged: () => void }) {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const preview = useLoad(() => va.cleanMachineTasks(true), 'tasks-machine-preview');
  const [cleaned, setCleaned] = useState(0);
  const [busy, setBusy] = useState(false);
  const count = preview.data?.count ?? 0;

  const run = async (undo: boolean) => {
    setBusy(true);
    try {
      const r = undo ? await va.undoCleanMachineTasks() : await va.cleanMachineTasks(false);
      setCleaned(undo ? 0 : r.count);
      showSnackbar(bn ? (undo ? `${num(r.count, true)}টি কাজ ফেরানো হয়েছে` : `${num(r.count, true)}টি অকাজের কাজ সরানো হয়েছে`) : (undo ? `${r.count} restored` : `${r.count} removed`), 'success');
      await preview.reload();
      onChanged();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  if (cleaned > 0) {
    return (
      <Card icon="broom" title={bn ? 'পরিষ্কার হয়েছে' : 'Cleaned'}>
        <Text style={{ color: colors.textSecondary }}>{bn ? `${num(cleaned, true)}টি কাজ সরানো হয়েছে। ভুল হলে ফেরাতে পারেন।` : `${cleaned} tasks set aside.`}</Text>
        <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>
          <AppButton variant="secondary" icon="undo" label={bn ? 'ফেরান' : 'Undo'} disabled={busy} onPress={() => void run(true)} />
        </View>
      </Card>
    );
  }
  if (count === 0) return null;
  return (
    <Card icon="broom" title={bn ? `ব্যাংক/OTP বার্তা থেকে তৈরি ${num(count, true)}টি কাজ` : `${count} tasks from bank/OTP messages`}>
      <Text style={{ color: colors.textSecondary }}>
        {bn ? 'এগুলো যন্ত্রের পাঠানো বার্তা থেকে ভুল করে তৈরি হয়েছিল। এখন থেকে আর তৈরি হবে না। সরালে মুছবে না — পরে ফেরানো যাবে।' : 'These came from machine messages and will no longer be created. Removing does not delete them.'}
      </Text>
      <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>
        <AppButton icon="broom" label={bn ? 'সব সরান' : 'Remove all'} disabled={busy} onPress={() => void run(false)} />
      </View>
    </Card>
  );
}
