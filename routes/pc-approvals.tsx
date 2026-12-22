import { useState } from 'react';
import { FlatList, View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { Choices, useKitColors } from '../src/va/ui/Kit';
import { ApprovalCard, OfflineBanner, StateBox, useApprovals, useBn, usePcStatus } from '../src/va/pcKit';

/**
 * "অনুমতি": work the PC assistant wants to do that changes something (delete to the Recycle Bin, move, close a
 * program, power, commands). Nothing runs until the owner allows it with a fingerprint; finished deletes/moves can be brought back.
 */
export default function PcApprovalsScreen() {
  const { t } = useBn();
  const { pal } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const { pc, online } = usePcStatus();
  const [picked, setTab] = useState<'pending' | 'all' | null>(null);  // null = not chosen yet
  const pend = useApprovals('pending', online);
  // Owner 2026-12-22: never open on an empty page — when nothing waits, show the earlier cards instead.
  const tab = picked ?? (pend.items && pend.items.length === 0 ? 'all' : 'pending');
  const allQ = useApprovals('all', online && tab === 'all');
  const { items, error, reload } = tab === 'pending' ? pend : allQ;
  const autoAll = picked === null && tab === 'all';

  return (
    <Page title={t('অনুমতি', 'Approvals')} subtitle={t('সহকারী যা করতে চায়, আপনি হ্যাঁ বললেই হবে', 'Nothing runs until you say yes')} scroll={false}>
      <View style={{ flex: 1, gap: 10 }}>
        <OfflineBanner pc={pc} />
        <Choices
          value={tab}
          onChange={setTab}
          options={['pending', 'all'] as const}
          labelOf={(o) => (o === 'pending' ? t('অপেক্ষায়', 'Waiting') : t('সব', 'All'))}
        />
        <StateBox
          loading={online && items === null && !error}
          error={online ? error : ''}
          empty={!online || !items?.length}
          emptyText={!online
            ? t('পিসি চালু হলে অনুমতির কার্ড দেখা যাবে।', 'Cards show when the PC is on.')
            : tab === 'pending' ? t('এখন কোনো অনুমতি লাগবে না। 👍', 'Nothing is waiting for you. 👍') : t('এখনো কোনো কার্ড নেই।', 'No cards yet.')}
          onRetry={reload}
        >
          <FlatList
            style={{ flex: 1 }}
            data={items ?? []}
            keyExtractor={(a) => String(a.id)}
            contentContainerStyle={{ gap: 10, paddingBottom: 16 }}
            ListHeaderComponent={autoAll ? (
              <Text style={{ color: pal.textSecondary, lineHeight: 20 }}>
                {t('এখন কোনো অনুমতি অপেক্ষায় নেই। 👍 আগের কার্ডগুলো নিচে দেখানো হলো।', 'Nothing is waiting. 👍 Earlier cards are shown below.')}
              </Text>
            ) : tab === 'pending' ? (
              <Text style={{ color: pal.textSecondary, lineHeight: 20 }}>
                {t('লাল কার্ডের কাজ ঝুঁকির। অনুমতি দেওয়ার আগে আঙুলের ছাপ লাগবে। ৩০ মিনিট পর কার্ড নিজে বাতিল হয়।', 'Red cards are risky. Allowing needs your fingerprint. Cards expire after 30 minutes.')}
              </Text>
            ) : null}
            renderItem={({ item }) => (
              <ApprovalCard item={item} disabled={!online} onChanged={(m, ok) => { showSnackbar(m, ok ? 'success' : 'danger'); reload(); }} />
            )}
          />
        </StateBox>
      </View>
    </Page>
  );
}
