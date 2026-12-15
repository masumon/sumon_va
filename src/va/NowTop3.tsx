/**
 * হোমের ওপরে "এখন এই ৩টা" (রোডম্যাপ ধাপ ৩, ২০২৬-১২-১৬) — ব্যস্ত দিনে শুধু পরের তিনটা কাজ।
 * ক্রম: পাঠানো যায়নি → আটকে থাকা জরুরি → জরুরি মানুষ → সময় পার হওয়া কাজ → খসড়া → বাকিরা।
 * চাপলে সরাসরি সেই চ্যাট বা কাজের পাতায় যায়। কিছু পাঠায় বা বদলায় না।
 */
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../ui/AppText';
import { AppIcon, type IconName } from '../ui/AppIcon';
import { Card, useKit } from '../ui/AppKit';
import { useLoad } from './hooks';
import { loadPending, type PendingItem, type PendingSectionKey } from './pending';

type Item = PendingItem & { kind: PendingSectionKey };

const RANK = (x: Item): number =>
  x.kind === 'failed' ? 0
    : x.kind === 'held' ? 1
      : x.kind === 'waiting' && (x.priority ?? 9) <= 2 ? 2
        : x.kind === 'tasks' && x.overdue ? 3
          : x.kind === 'drafts' ? 4
            : x.kind === 'waiting' ? 5
              : x.kind === 'tasks' ? 6 : 7;

const WHAT: Record<string, { bn: string; icon: IconName }> = {
  failed: { bn: 'উত্তর যায়নি — আবার দেখুন', icon: 'alert-circle-outline' },
  held: { bn: 'জরুরি — আপনাকে দেখতে হবে', icon: 'bell-alert-outline' },
  waiting: { bn: 'উত্তরের অপেক্ষায়', icon: 'message-reply-text-outline' },
  drafts: { bn: 'খসড়া তৈরি — দেখে পাঠান', icon: 'file-document-edit-outline' },
  tasks: { bn: 'কাজ', icon: 'checkbox-marked-outline' },
  suggestions: { bn: 'কাজ শেষ হয়েছে কি?', icon: 'help-circle-outline' },
};

export function NowTop3() {
  const { bn, colors } = useKit();
  const pend = useLoad(loadPending, 'pending', 30000);  // the SAME loader and cache as the pending page
  const all: Item[] = [];
  for (const [k, sec] of Object.entries(pend.data?.sections ?? {})) for (const it of sec.items) all.push({ ...it, kind: k as PendingSectionKey });
  const items = all.sort((a, b) => RANK(a) - RANK(b)).slice(0, 3);
  if (!pend.data || items.length === 0) return null;
  const open = (x: Item) => router.push((x.contactId && x.kind !== 'tasks' ? { pathname: '/contact', params: { id: x.contactId } } : '/tasks') as never);
  return (
    <Card icon="target" title={bn ? 'এখন এই ৩টা' : 'Do these 3 now'}>
      {items.map((x, i) => {
        const w = WHAT[x.kind] ?? { bn: '', icon: 'circle-outline' as IconName };
        const label = x.kind === 'waiting' && (x.priority ?? 9) <= 2 ? (bn ? 'জরুরি — উত্তরের অপেক্ষায়' : 'Urgent') : x.kind === 'tasks' && x.overdue ? (bn ? 'কাজের সময় পার হয়েছে' : 'Overdue task') : w.bn;
        return (
          <Pressable key={`${x.kind}-${x.key}`} accessibilityRole="button" onPress={() => open(x)}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }, pressed && { opacity: 0.85 }]}>
            <AppIcon name={w.icon} size={22} color={RANK(x) <= 3 ? colors.danger : colors.primary} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontWeight: '700', color: colors.textPrimary }}>{x.title || (bn ? 'নাম নেই' : 'No name')}</Text>
              <Text numberOfLines={1} style={{ fontSize: 12.5, color: colors.textSecondary }}>{label}{x.detail ? ` · ${x.detail}` : ''}</Text>
            </View>
            <AppIcon name="chevron-right" size={20} color={colors.textMuted} />
          </Pressable>
        );
      })}
    </Card>
  );
}
