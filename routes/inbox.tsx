import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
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

// Module-level list helpers: stable identities, so the FlatList and its memoised
// rows are not re-rendered by every poll/render of the screen around them.
const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);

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

/** The everyday lists shown on the page itself; the rest open from "আরও". */
const MAIN_VIEWS: InboxView[] = ['waiting', 'urgent', 'all'];

const VIEW_HINT: Partial<Record<InboxView, { bn: string; en: string }>> = {
  waiting: { bn: 'যাদের এখনো উত্তর দেওয়া হয়নি। খসড়া থাকলে সরাসরি “✓ খসড়া পাঠান” চাপুন।', en: 'People waiting for a reply. Tap Send draft if a draft is ready.' },
  urgent: { bn: 'জরুরি ও গুরুত্বপূর্ণ বার্তা—আগে এগুলো দেখুন।', en: 'Urgent messages: look at these first.' },
  held: { bn: 'আটকে থাকা জরুরি জানান—এগুলোর এখনো উত্তর হয়নি। কম জরুরিগুলো এখন অ্যালার্ম দেয়নি, সকালের সারাংশে একসঙ্গে জানাবে। উত্তর দিলে বা শেষ করলে এখান থেকে যাবে।', en: 'Waiting urgent messages — still waiting for a reply. Less urgent ones get no alarm now and are told together in the morning summary. Answering or marking done removes them.' },
  drafts: { bn: 'সহকারী উত্তর লিখে রেখেছে। তালিকা থেকেই ১ ট্যাপে “✓ খসড়া পাঠান” চাপুন বা ভেতরে ঢুকে বদলান।', en: 'Assistant prepared a reply. Tap Send draft right from the list or open to edit.' },
  failed: { bn: 'এই উত্তরগুলো যায়নি। নাম চাপুন, বিকল্প উপায়ে (অ্যাপে/SMS) আবার পাঠান।', en: 'These did not go out. Open to retry via app or SMS.' },
  all: { bn: 'সব মাধ্যমের সবাই, নতুন ও জরুরি বার্তা আগে।', en: 'Everyone across all ways, newest first.' },
};

/** The list's first two rows are the small intro and the sticky search+filter
 *  bar; every row after them is one chat. Scrolling leaves only search+filter
 *  pinned at the top — the rest of the screen belongs to the chat list. */
type Row = { kind: 'intro' } | { kind: 'sticky' } | { kind: 'contact'; contact: Contact };
const rowKey = (r: Row) => (r.kind === 'contact' ? r.contact.id : r.kind);
const RowSeparator = ({ leadingItem }: { leadingItem: Row }) => (leadingItem.kind === 'contact' ? <View style={{ height: 8 }} /> : null);

export default function InboxScreen() {
  const { bn, colors, design } = useKit();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ view?: string }>();
  const fromLink = VIEWS.find((v) => v.key === params.view)?.key as InboxView | undefined;
  const [view, setView] = useState<InboxView>(fromLink ?? 'waiting');
  const otherView = MAIN_VIEWS.includes(view) ? null : VIEWS.find((v) => v.key === view) ?? null;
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
    // After "load more" (page > 1) every refresh used to fetch only that last page, so the
    // newest chats at the top kept their old preview/state forever. Page 1 is re-read too and
    // wins; already-loaded rows below are updated in place when the server sent them again.
    const top = page > 1 ? await va.contacts(view, term, 1) : r;
    setItems((prev) => {
      if (page === 1) return r.items;
      const fresh = new Map([...r.items, ...top.items].map((x) => [x.id, x] as const));
      const topIds = new Set(top.items.map((x) => x.id));
      const rest = prev.filter((x) => !topIds.has(x.id)).map((x) => fresh.get(x.id) ?? x);
      const seen = new Set([...topIds, ...rest.map((x) => x.id)]);
      return [...top.items, ...rest, ...r.items.filter((x) => !seen.has(x.id))];
    });
    return r;
  }, `contacts:${view}|${term}|${page}`, 30000);
  const total = list.data?.total ?? 0;
  const shown = useMemo(() => (items.length > 0 ? items : (list.data?.items ?? [])), [items, list.data]);
  const rows = useMemo<Row[]>(
    () => [{ kind: 'intro' }, { kind: 'sticky' }, ...shown.map((contact) => ({ kind: 'contact' as const, contact }))],
    [shown],
  );

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const runBulk = async (action: 'auto_organize' | 'approve_all_drafts' | 'mark_done' | 'delete_contacts') => {
    setBulkBusy(true);
    try {
      const r = await va.bulkInbox(action, selectedIds);
      const msg = action === 'auto_organize'
        ? (bn ? `সাজানো হয়েছে: ${num(r.drafted ?? 0, true)}টি খসড়া, ${num(r.spam_cleared ?? 0, true)}টি স্প্যাম আলাদা${r.bad_drafts ? `, ${num(r.bad_drafts, true)}টি অকাজের খসড়া বাতিল` : ''}` : `Organized: ${r.drafted ?? 0} drafts${r.bad_drafts ? `, ${r.bad_drafts} useless drafts discarded` : ''}`)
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

  const pickView = useCallback((key: InboxView) => { setView(key); setPage(1); setItems([]); }, []);
  // Stable row callbacks: a memoised ContactRow only re-renders when its own
  // contact/selection changes, not on every keystroke in the search box.
  const pageRef = useRef(page);
  const reloadRef = useRef(list.reload);
  useEffect(() => { pageRef.current = page; reloadRef.current = list.reload; });
  const rowChanged = useCallback(() => { if (pageRef.current === 1) void reloadRef.current(); else setPage(1); }, []);

  const chip = (active: boolean) => ({
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 5,
    minHeight: 48,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 999,
    justifyContent: 'center' as const,
    backgroundColor: active ? colors.primary : colors.surface,
    borderWidth: 1,
    borderColor: active ? colors.primary : colors.border,
  });

  const intro = (
    <View style={{ gap: 6, paddingBottom: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <Text style={{ fontSize: 21, lineHeight: 28, fontWeight: '800', color: colors.textPrimary }}>{bn ? 'বার্তা' : 'Messages'}</Text>
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 18, color: colors.textSecondary }}>
          {bn ? 'সব মাধ্যমের বার্তা এক জায়গায়। আগে জরুরি ও উত্তর বাকিগুলো দেখুন।' : 'Every message in one place. Urgent and waiting first.'}
        </Text>
      </View>
      {VIEW_HINT[view] ? (
        <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.textSecondary }}>
          {bn ? `কী করবেন? ${VIEW_HINT[view]!.bn}` : VIEW_HINT[view]!.en}
        </Text>
      ) : null}
      {/* একসঙ্গে অনেক কাজ — ছোট এক সারিতে, পাশে টেনে দেখা যায়। */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
        <Pressable
          accessibilityRole="button"
          disabled={bulkBusy}
          onPress={() => void runBulk('auto_organize')}
          style={({ pressed }) => [{ ...chip(false), backgroundColor: colors.primaryTint, borderColor: colors.primary, opacity: bulkBusy ? 0.6 : 1 }, pressed && !bulkBusy && { opacity: 0.7 }]}
        >
          <AppIcon name="auto-fix" size={14} color={colors.primary} />
          <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.primary }}>{bn ? 'সহকারী দিয়ে সাজান' : 'AI Organize'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={bulkBusy}
          onPress={() => void runBulk('approve_all_drafts')}
          style={({ pressed }) => [{ ...chip(false), opacity: bulkBusy ? 0.6 : 1 }, pressed && !bulkBusy && { opacity: 0.7 }]}
        >
          <AppIcon name="send-check-outline" size={14} color={colors.success} />
          <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.textPrimary }}>{bn ? 'সব খসড়া পাঠান' : 'Send all drafts'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: selectMode }}
          onPress={() => { setSelectMode((v) => !v); setSelectedIds([]); }}
          style={({ pressed }) => [chip(selectMode), pressed && { opacity: 0.7 }]}
        >
          <AppIcon name="checkbox-multiple-marked-outline" size={14} color={selectMode ? colors.onPrimary : colors.textPrimary} />
          <Text style={{ fontSize: 12.5, fontWeight: '800', color: selectMode ? colors.onPrimary : colors.textPrimary }}>{selectMode ? (bn ? 'বাছাই শেষ' : 'Cancel select') : (bn ? 'একাধিক বাছুন' : 'Select')}</Text>
        </Pressable>
      </ScrollView>
      {selectMode && selectedIds.length > 0 ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <AppButton label={bn ? `✓ কাজ শেষ (${num(selectedIds.length, true)})` : `Done (${selectedIds.length})`} loading={bulkBusy} onPress={() => void runBulk('mark_done')} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton variant="danger" label={bn ? `মুছুন (${num(selectedIds.length, true)})` : `Delete (${selectedIds.length})`} disabled={bulkBusy} onPress={() => setAskBulkDelete(true)} />
          </View>
        </View>
      ) : null}
      {view === 'spam' ? (
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.textSecondary }}>
            {bn
              ? 'অপারেটর ও দোকানের অফার এখানে ৩ দিন থাকে, তারপর নিজে মুছে যায়। ভুল করে কেউ এলে তার পাতায় “ইনি কেমন মানুষ?” বদলে দিন।'
              : 'Operator and shop offers stay here 3 days, then delete themselves.'}
          </Text>
          <AppButton variant="secondary" icon="delete-sweep-outline" label={bn ? 'সব স্প্যাম এখনই মুছুন' : 'Delete all spam now'} disabled={items.length === 0} onPress={() => setAskClear(true)} />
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
          ? (bn ? 'কোনো জরুরি জানান আটকে নেই — হয় উত্তর দেওয়া হয়েছে, নয়তো শেষ করা হয়েছে।' : 'No urgent message is waiting — they were answered or marked done.')
          : (bn ? 'নতুন বার্তা এলে এখানে দেখা যাবে।' : 'New messages will appear here.')}
      />
    </View>
  );

  const stickyBar = (
    <View style={{ gap: 6, paddingTop: 6, paddingBottom: 6, backgroundColor: colors.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 14,
          minHeight: 48,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: design.cardBorder,
          backgroundColor: colors.surface,
        }}
      >
        <AppIcon name="magnify" size={19} color={colors.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={bn ? 'নাম, নম্বর বা কথার বিষয় খুঁজুন…' : 'Search name, number or topic…'}
          placeholderTextColor={colors.textMuted}
          style={{ flex: 1, minWidth: 0, fontSize: 14.5, color: colors.textPrimary, paddingVertical: 6 }}
        />
        {q ? (
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'মুছুন' : 'Clear'} onPress={() => setQ('')} hitSlop={12} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -10 }}>
            <AppIcon name="close-circle" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
        <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: colors.surfaceMuted }}>
          <Text style={{ fontSize: 12.5, fontWeight: '800', color: colors.textSecondary }}>
            {bn ? `${num(total, true)} জন` : `${total}`}
          </Text>
        </View>
      </View>
      {/* UX 2026-12-16: three everyday lists as one big segmented control; every other list
          (held, drafts, family, business, failed, spam, done …) is one tap away under "আরও". */}
      <View style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: 18, borderWidth: 1, borderColor: design.cardBorder, backgroundColor: colors.surface }}>
        {MAIN_VIEWS.map((k) => {
          const v = VIEWS.find((x) => x.key === k)!;
          const active = view === k;
          return (
            <Pressable
              key={k}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => pickView(k)}
              style={({ pressed }) => [{ flex: 1, minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, backgroundColor: active ? colors.primary : 'transparent' }, pressed && { opacity: 0.7 }]}
            >
              <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: active ? '800' : '600', color: active ? colors.onPrimary : colors.textPrimary }}>{bn ? v.bn : v.en}</Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? 'আরও তালিকা' : 'More lists'}
          onPress={() => setFilterSheet(true)}
          style={({ pressed }) => [{ flex: 1, minHeight: 48, borderRadius: 14, flexDirection: 'row', gap: 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, backgroundColor: otherView ? colors.primary : 'transparent' }, pressed && { opacity: 0.7 }]}
        >
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, fontWeight: otherView ? '800' : '600', color: otherView ? colors.onPrimary : colors.textPrimary }}>
            {otherView ? (bn ? otherView.bn : otherView.en) : (bn ? 'আরও' : 'More')}
          </Text>
          <AppIcon name="chevron-down" size={18} color={otherView ? colors.onPrimary : colors.textPrimary} />
        </Pressable>
      </View>
    </View>
  );

  const renderItem = ({ item }: { item: Row }) => {
    if (item.kind === 'intro') return intro;
    if (item.kind === 'sticky') return stickyBar;
    const c = item.contact;
    return (
      <ContactRow
        contact={c}
        selectable={selectMode}
        selected={selectedIds.includes(c.id)}
        onToggleSelect={toggleSelect}
        onPress={openContact}
        onChanged={rowChanged}
      />
    );
  };

  return (
    <Page
      title={bn ? 'বার্তা' : 'Messages'}
      hideHeader
      scroll={false}
    >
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
                accessibilityState={{ selected: active }}
                onPress={() => { pickView(v.key); setFilterSheet(false); }}
                style={{
                  width: '48%',
                  paddingHorizontal: 12,
                  paddingVertical: 10,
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

      {/* Virtualised list: only rows on/near the screen render. Row 1 (search+
          filter) stays pinned while scrolling; the intro scrolls away. */}
      <FlatList
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={rowKey}
        renderItem={renderItem}
        stickyHeaderIndices={[1]}
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={{ paddingBottom: layout.compactNavHeight + insets.bottom + 20 }}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshing={list.loading && shown.length > 0}
        onRefresh={() => { if (page === 1) void list.reload(); else setPage(1); }}
        onEndReached={() => { if (!list.loading && shown.length < total) setPage((p) => p + 1); }}
        onEndReachedThreshold={0.4}
        initialNumToRender={14}
        maxToRenderPerBatch={10}
        windowSize={7}
        ListFooterComponent={shown.length < total ? (
          <View style={{ paddingTop: 8 }}>
            <AppButton variant="secondary" label={bn ? 'আরও দেখান' : 'Load more'} onPress={() => setPage((p) => p + 1)} />
          </View>
        ) : null}
      />
    </Page>
  );
}
