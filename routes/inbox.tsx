import { useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { router, useLocalSearchParams } from 'expo-router';
import { AppButton } from '../src/ui/AppSurface';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { AppBottomSheet } from '../src/ui/AppBottomSheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKit } from '../src/ui/AppKit';
import { layout } from '../src/theme';
import { va, type Contact, type View as InboxView } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { ContactRow } from '../src/va/ContactRow';
import { num } from '../src/va/bd';

const VIEWS: { key: InboxView; bn: string; en: string }[] = [
  { key: 'waiting', bn: 'উত্তর বাকি', en: 'Waiting' },
  { key: 'urgent', bn: 'জরুরি', en: 'Urgent' },
  { key: 'held', bn: 'আটকে থাকা', en: 'Held' },
  { key: 'drafts', bn: 'খসড়া রেডি', en: 'Drafts ready' },
  { key: 'vip', bn: 'গুরুত্বপূর্ণ', en: 'Important' },
  { key: 'family', bn: 'পরিবার', en: 'Family' },
  { key: 'business', bn: 'ব্যবসায়িক', en: 'Business' },
  { key: 'personal', bn: 'ব্যক্তিগত', en: 'Personal' },
  { key: 'social', bn: 'সামাজিক', en: 'Social' },
  { key: 'failed', bn: 'পাঠানো যায়নি', en: 'Failed' },
  { key: 'spam', bn: 'স্প্যাম', en: 'Spam' },
  { key: 'done', bn: 'শেষ হয়েছে', en: 'Done' },
  { key: 'all', bn: 'সব', en: 'All' },
];

const VIEW_HINT: Partial<Record<InboxView, { bn: string; en: string }>> = {
  waiting: { bn: 'যাদের এখনো উত্তর দেওয়া হয়নি। খসড়া থাকলে সরাসরি “✓ খসড়া পাঠান” চাপুন।', en: 'People waiting for a reply. Tap Send draft if a draft is ready.' },
  urgent: { bn: 'জরুরি ও গুরুত্বপূর্ণ বার্তা—আগে এগুলো দেখুন।', en: 'Urgent messages: look at these first.' },
  held: { bn: 'আটকে থাকা জরুরি অ্যালার্ট—এগুলোর এখনো উত্তর হয়নি। কম জরুরিগুলো এখন alarm দেয়নি, সকালের সারাংশে একসঙ্গে জানাবে। উত্তর দিলে বা শেষ করলে এখান থেকে যাবে।', en: 'Held urgent alerts — still waiting for a reply. Less urgent ones get no alarm now and are told together in the morning summary. Answering or marking done removes them.' },
  drafts: { bn: 'সহকারী উত্তর লিখে রেখেছে। তালিকা থেকেই ১ ট্যাপে “✓ খসড়া পাঠান” চাপুন বা ভেতরে ঢুকে বদলান।', en: 'Assistant prepared a reply. Tap Send draft right from the list or open to edit.' },
  failed: { bn: 'এই উত্তরগুলো যায়নি। নাম চাপুন, বিকল্প উপায়ে (অ্যাপে/SMS) আবার পাঠান।', en: 'These did not go out. Open to retry via app or SMS.' },
  all: { bn: 'সব মাধ্যমের সবাই, নতুন ও জরুরি বার্তা আগে।', en: 'Everyone across all channels, newest first.' },
};

export default function InboxScreen() {
  const { bn, colors, design } = useKit();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ view?: string }>();
  const fromLink = VIEWS.find((v) => v.key === params.view)?.key as InboxView | undefined;
  const [view, setView] = useState<InboxView>(fromLink ?? 'waiting');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Contact[]>([]);
  useEffect(() => {
    if (!fromLink) return undefined;
    const t = setTimeout(() => {
      setView(fromLink);
      setPage(1);
      setItems([]);
    }, 0);
    return () => clearTimeout(t);
  }, [params.view, fromLink]);
  const [q, setQ] = useState('');
  const [askClear, setAskClear] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [askBulkDelete, setAskBulkDelete] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [filterSheet, setFilterSheet] = useState(false);
  const { showSnackbar } = useAppFeedback();
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => { setTerm(q); setPage(1); setItems([]); }, 350); return () => clearTimeout(t); }, [q]);
  const list = useLoad(async () => {
    const r = await va.contacts(view, term, page);
    setItems((prev) => {
      if (page === 1) return r.items;
      const seen = new Set(prev.map((x) => x.id));
      return [...prev, ...r.items.filter((x) => !seen.has(x.id))];
    });
    return r;
  }, `contacts:${view}|${term}|${page}`, 30000);
  const total = list.data?.total ?? 0;
  const shown = items.length > 0 ? items : (list.data?.items ?? []);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runBulk = async (action: 'auto_organize' | 'approve_all_drafts' | 'mark_done' | 'delete_contacts') => {
    setBulkBusy(true);
    try {
      const r = await va.bulkInbox(action, selectedIds);
      const msg = action === 'auto_organize'
        ? (bn ? `সাজানো হয়েছে: ${num(r.drafted ?? 0, true)}টি খসড়া, ${num(r.spam_cleared ?? 0, true)}টি স্প্যাম আলাদা` : `Organized: ${r.drafted ?? 0} drafts`)
        : action === 'approve_all_drafts'
          ? (bn ? `✓ ${num(r.sent ?? 0, true)}টি খসড়া পাঠানো হয়েছে` : `Sent ${r.sent ?? 0} drafts`)
          : action === 'mark_done'
            ? (bn ? `✓ ${num(r.count ?? 0, true)}টি চ্যাট শেষ হয়েছে` : `Marked ${r.count ?? 0} done`)
            : (bn ? `✓ ${num(r.count ?? 0, true)}টি চ্যাট মুছে ফেলা হয়েছে` : `Deleted ${r.count ?? 0} chats`);
      showSnackbar(msg, 'success');
      setSelectedIds([]);
      setSelectMode(false);
      setPage(1);
      await list.reload();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', 'danger');
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <Page
      title={bn ? 'স্মার্ট ইনবক্স' : 'Smart Inbox'}
      hideHeader
      scroll={false}
    >
      <View style={{ gap: 4, paddingHorizontal: 4 }}>
        <Text style={{ fontSize: 26, fontWeight: '800', color: colors.textPrimary }}>{bn ? 'ইনবক্স' : 'Inbox'}</Text>
        <Text style={{ fontSize: 14, lineHeight: 21, color: colors.textSecondary }}>{bn ? 'সব মাধ্যমের বার্তা এক জায়গায়। আগে জরুরি ও উত্তর বাকিগুলো দেখুন।' : 'Every message in one place. Urgent and waiting first.'}</Text>
      </View>
      {/* Modern Pill Search Bar with Total Count Badge */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 14,
          minHeight: 56,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: design.cardBorder,
          backgroundColor: colors.surface,
        }}
      >
        <AppIcon name="magnify" size={20} color={colors.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={bn ? 'নাম, নম্বর বা কথার বিষয় খুঁজুন…' : 'Search name, number or topic…'}
          placeholderTextColor={colors.textMuted}
          style={{ flex: 1, fontSize: 15, color: colors.textPrimary, paddingVertical: 8 }}
        />
        {q ? (
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'মুছুন' : 'Clear'} onPress={() => setQ('')} hitSlop={12}>
            <AppIcon name="close-circle" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
        <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surfaceMuted }}>
          <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.textSecondary }}>
            {bn ? `${num(total, true)} জন` : `${total}`}
          </Text>
        </View>
      </View>

      {/* Single-Row Horizontal Filter Chips + 50% Bottom Sheet Trigger.
          P1-3: the row scrolls sideways, so the right edge fades out — a chip is never
          silently cut off with no hint that more is there. */}
      <View style={{ position: 'relative' }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingVertical: 2, paddingRight: 28, alignItems: 'center' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'ইনবক্স ফিল্টার খুলুন' : 'Open inbox filters'}
            onPress={() => setFilterSheet(true)}
            style={({ pressed }) => [{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 12,
              paddingVertical: 8,
              minHeight: 48,
              borderRadius: 999,
              backgroundColor: colors.primaryTint,
              borderWidth: 1,
              borderColor: colors.primary,
            }, pressed && { opacity: 0.7 }]}
          >
            <AppIcon name="tune-variant" size={14} color={colors.primary} />
            <Text style={{ fontSize: 12, fontWeight: '800', color: colors.primary }}>
              {bn ? 'ফিল্টার' : 'Filters'}
            </Text>
          </Pressable>
          {VIEWS.map((v) => {
            const active = view === v.key;
            return (
              <Pressable
                key={v.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => { setView(v.key); setPage(1); setItems([]); }}
                style={({ pressed }) => [{
                  paddingHorizontal: 13,
                  paddingVertical: 8,
                  minHeight: 42,
                  borderRadius: 999,
                  justifyContent: 'center',
                  backgroundColor: active ? colors.primary : colors.surface,
                  borderWidth: 1,
                  borderColor: active ? colors.primary : colors.border,
                }, pressed && { opacity: 0.7 }]}
              >
                <Text style={{ fontSize: 12, fontWeight: active ? '800' : '600', color: active ? colors.onPrimary : colors.textPrimary }}>
                  {bn ? v.bn : v.en}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <LinearGradient colors={['transparent', colors.background]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 28 }} pointerEvents="none" />
      </View>

      {VIEW_HINT[view] ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 20, backgroundColor: colors.primaryTint }}>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textPrimary }}>{bn ? `কী করবেন? ${VIEW_HINT[view]!.bn}` : VIEW_HINT[view]!.en}</Text>
        </View>
      ) : null}

      {/* Smart Bulk AI & Multi-Select Bar */}
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <Pressable
          accessibilityRole="button"
          disabled={bulkBusy}
          onPress={() => void runBulk('auto_organize')}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: colors.primaryTint, borderWidth: 1, borderColor: colors.primary, opacity: bulkBusy ? 0.6 : 1 }, pressed && !bulkBusy && { opacity: 0.7 }]}
        >
          <AppIcon name="auto-fix" size={15} color={colors.primary} />
          <Text style={{ fontSize: 13.5, fontWeight: '800', color: colors.primary }}>{bn ? 'AI দিয়ে সাজান' : 'AI Organize'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={bulkBusy}
          onPress={() => void runBulk('approve_all_drafts')}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, opacity: bulkBusy ? 0.6 : 1 }, pressed && !bulkBusy && { opacity: 0.7 }]}
        >
          <AppIcon name="send-check-outline" size={15} color={colors.success} />
          <Text style={{ fontSize: 13.5, fontWeight: '800', color: colors.textPrimary }}>{bn ? 'সব খসড়া পাঠান' : 'Send all drafts'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => { setSelectMode((v) => !v); setSelectedIds([]); }}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: selectMode ? colors.primary : colors.surface, borderWidth: 1, borderColor: selectMode ? colors.primary : colors.border }, pressed && { opacity: 0.7 }]}
        >
          <AppIcon name="checkbox-multiple-marked-outline" size={15} color={selectMode ? colors.onPrimary : colors.textPrimary} />
          <Text style={{ fontSize: 11.5, fontWeight: '800', color: selectMode ? colors.onPrimary : colors.textPrimary }}>{selectMode ? (bn ? 'বাছাই শেষ' : 'Cancel select') : (bn ? 'একাধিক বাছুন' : 'Select')}</Text>
        </Pressable>
      </View>

      {selectMode && selectedIds.length > 0 ? (
        <View style={{ flexDirection: 'row', gap: 8, padding: 14, borderRadius: 24, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.primary }}>
          <View style={{ flex: 1 }}>
            <AppButton label={bn ? `✓ কাজ শেষ (${num(selectedIds.length, true)})` : `Done (${selectedIds.length})`} loading={bulkBusy} onPress={() => void runBulk('mark_done')} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton variant="danger" label={bn ? `মুছুন (${num(selectedIds.length, true)})` : `Delete (${selectedIds.length})`} disabled={bulkBusy} onPress={() => setAskBulkDelete(true)} />
          </View>
        </View>
      ) : null}

      <AppConfirmDialog
        visible={askBulkDelete}
        danger
        icon="delete-outline"
        title={bn ? 'বাছাই করা চ্যাট মুছবেন?' : 'Delete selected chats?'}
        description={bn ? `${num(selectedIds.length, true)}টি চ্যাট স্থায়ীভাবে মুছে যাবে। পরিবার ও গুরুত্বপূর্ণ মানুষ কখনো মোছা হয় না।` : `${selectedIds.length} chats will be permanently deleted. Family & VIP are protected.`}
        confirmLabel={bn ? 'হ্যাঁ, মুছুন' : 'Delete'}
        cancelLabel={bn ? 'না' : 'No'}
        onCancel={() => setAskBulkDelete(false)}
        onConfirm={() => { setAskBulkDelete(false); void runBulk('delete_contacts'); }}
      />

      <AppBottomSheet
        visible={filterSheet}
        onClose={() => setFilterSheet(false)}
        title={bn ? 'কোন বার্তা দেখবেন?' : 'Which messages?'}
        subtitle={bn ? 'একটি তালিকা বেছে নিন' : 'Choose one list'}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {VIEWS.map((v) => {
            const active = view === v.key;
            return (
              <Pressable
                key={v.key}
                accessibilityRole="button"
                onPress={() => { setView(v.key); setPage(1); setItems([]); setFilterSheet(false); }}
                style={{
                  width: '48%',
                  paddingHorizontal: 12,
                  paddingVertical: 14,
                  minHeight: 52,
                  borderRadius: 18,
                  borderWidth: 1,
                  borderColor: active ? colors.primary : colors.border,
                  backgroundColor: active ? colors.primary : colors.surfaceMuted,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: active ? '800' : '600', color: active ? colors.onPrimary : colors.textPrimary }}>
                  {bn ? v.bn : v.en}
                </Text>
                {active ? <AppIcon name="check" size={16} color={colors.onPrimary} /> : null}
              </Pressable>
            );
          })}
        </View>
      </AppBottomSheet>

      {view === 'spam' ? (
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>
            {bn
              ? 'অপারেটর ও দোকানের অফার এখানে ৩ দিন থাকে, তারপর নিজে মুছে যায়। ভুল করে কেউ এলে তার পাতায় “ইনি কেমন মানুষ?” বদলে দিন।'
              : 'Operator and shop offers stay here 3 days, then delete themselves.'}
          </Text>
          <AppButton variant="secondary" icon="delete-sweep-outline" label={bn ? 'সব স্প্যাম এখনই মুছুন' : 'Delete all spam now'} disabled={items.length === 0} onPress={() => setAskClear(true)} />
          <AppConfirmDialog
            visible={askClear}
            title={bn ? 'সব স্প্যাম মুছবেন?' : 'Delete all spam?'}
            description={bn ? 'স্প্যাম ফোল্ডারের সব বার্তা মুছে যাবে। পরিবার ও গুরুত্বপূর্ণ মানুষ কখনো মোছা হয় না।' : 'Every message in the spam folder is deleted.'}
            confirmLabel={bn ? 'মুছুন' : 'Delete'}
            cancelLabel={bn ? 'না' : 'No'}
            danger
            icon="delete-sweep-outline"
            onCancel={() => setAskClear(false)}
            onConfirm={() => {
              setAskClear(false);
              void va.clearSpam().then((r) => {
                showSnackbar(bn ? `${num(r.messages, true)}টি বার্তা মুছে ফেলা হলো` : `${r.messages} messages deleted`, 'success');
                void list.reload();
              }).catch((e: unknown) => showSnackbar(e instanceof Error ? e.message : '', 'danger'));
            }}
          />
        </View>
      ) : null}

      <Status
        loading={list.loading && shown.length === 0}
        error={shown.length ? null : list.error}
        onRetry={list.reload}
        retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'}
        empty={!list.loading && !list.error && shown.length === 0}
        emptyTitle={bn ? 'এখানে কেউ নেই ✓' : 'Nobody here ✓'}
        emptyHint={view === 'held'
          ? (bn ? 'কোনো জরুরি অ্যালার্ট আটকে নেই — হয় উত্তর দেওয়া হয়েছে, নয়তো শেষ করা হয়েছে।' : 'No urgent alert is held — they were answered or marked done.')
          : (bn ? 'নতুন বার্তা এলে এখানে দেখা যাবে।' : 'New messages will appear here.')}
      />
      {/* FlatList (audit F2): only the rows on/near the screen are rendered, so a long inbox stays
          smooth on a cheap phone. Same ContactRow, same paging (30/page from the server); reaching
          the end loads the next page, and the button stays as a manual fallback. */}
      <FlatList
        style={{ flex: 1 }}
        data={shown}
        keyExtractor={(c) => c.id}
        renderItem={({ item: c }) => (
          <ContactRow
            contact={c}
            selectable={selectMode}
            selected={selectedIds.includes(c.id)}
            onToggleSelect={() => toggleSelect(c.id)}
            onPress={() => router.push({ pathname: '/contact', params: { id: c.id } } as never)}
            onChanged={() => { if (page === 1) void list.reload(); else setPage(1); }}
          />
        )}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        contentContainerStyle={{ paddingBottom: layout.compactNavHeight + insets.bottom + 20 }}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshing={list.loading && shown.length > 0}
        onRefresh={() => { if (page === 1) void list.reload(); else setPage(1); }}
        onEndReached={() => { if (!list.loading && shown.length < total) setPage((p) => p + 1); }}
        onEndReachedThreshold={0.4}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews={true}
        ListFooterComponent={shown.length < total ? (
          <View style={{ paddingTop: 8 }}>
            <AppButton variant="secondary" label={bn ? 'আরও দেখান' : 'Load more'} onPress={() => setPage((p) => p + 1)} />
          </View>
        ) : null}
      />
    </Page>
  );
}
