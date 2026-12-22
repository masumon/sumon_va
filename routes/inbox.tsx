import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { router, useLocalSearchParams } from 'expo-router';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKit } from '../src/ui/AppKit';
import { fonts } from '../src/theme';
import { NAV_BAR_GAP, NAV_BAR_HEIGHT } from '../src/ui/PrimaryNav';
import { NocturneSheet, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { Pill, Section } from '../src/va/chat/ChatKit';
import { NocturneIcon } from '../src/ui/nocturne/NocturneIcons';
import { AppIcon } from '../src/ui/AppIcon';
import { va, type Contact, type View as InboxView } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { ContactRow } from '../src/va/ContactRow';
import { num } from '../src/va/bd';

// Module-level list helpers: stable identities, so the FlatList and its memoised
// rows are not re-rendered by every poll/render of the screen around them.
const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);

const VIEWS: { key: InboxView; bn: string; en: string }[] = [
  // Owner 2026-12-18: the lists he works from first, then the groups, then the rest — plain words only.
  { key: 'waiting', bn: 'উত্তর বাকি', en: 'Waiting' },
  { key: 'urgent', bn: 'জরুরি', en: 'Urgent' },
  { key: 'drafts', bn: 'উত্তর তৈরি', en: 'Replies ready' },
  { key: 'all', bn: 'সব', en: 'All' },
  { key: 'family', bn: 'পরিবার', en: 'Family' },
  { key: 'business', bn: 'ব্যবসা', en: 'Business' },
  { key: 'personal', bn: 'ব্যক্তিগত', en: 'Personal' },
  { key: 'vip', bn: 'গুরুত্বপূর্ণ মানুষ', en: 'Important people' },
  { key: 'held', bn: 'আটকে থাকা', en: 'Held' },
  { key: 'failed', bn: 'পাঠানো যায়নি', en: 'Failed' },
  { key: 'social', bn: 'সামাজিক', en: 'Social' },
  { key: 'spam', bn: 'অদরকারি', en: 'Spam' },
  { key: 'done', bn: 'শেষ হয়েছে', en: 'Done' },
];


const VIEW_HINT: Partial<Record<InboxView, { bn: string; en: string }>> = {
  waiting: { bn: 'যাদের এখনো উত্তর দেওয়া হয়নি। উত্তর তৈরি থাকলে সবুজ ➤ চাপলেই চলে যায়।', en: 'People waiting for a reply. Tap the green send if a reply is ready.' },
  urgent: { bn: 'জরুরি ও গুরুত্বপূর্ণ বার্তা—আগে এগুলো দেখুন।', en: 'Urgent messages: look at these first.' },
  held: { bn: 'আটকে থাকা জরুরি জানান—এগুলোর এখনো উত্তর হয়নি। কম জরুরিগুলো এখন অ্যালার্ম দেয়নি, সকালের সারাংশে একসঙ্গে জানাবে। উত্তর দিলে বা শেষ করলে এখান থেকে যাবে।', en: 'Waiting urgent messages — still waiting for a reply. Less urgent ones get no alarm now and are told together in the morning summary. Answering or marking done removes them.' },
  drafts: { bn: 'সহকারী উত্তর লিখে রেখেছে। তালিকা থেকেই ➤ চেপে পাঠান, ✕ চেপে বাদ দিন, বা ভেতরে ঢুকে বদলান।', en: 'The assistant prepared a reply. Send it from the list or open to edit.' },
  failed: { bn: 'এই উত্তরগুলো যায়নি। নাম চাপুন, বিকল্প উপায়ে (অ্যাপে/SMS) আবার পাঠান।', en: 'These did not go out. Open to retry via app or SMS.' },
  all: { bn: 'সবাই — নতুন ও জরুরি বার্তা আগে।', en: 'Everyone — newest and urgent first.' },
};

/** The list's first two rows are the small intro and the sticky search+filter
 *  bar; every row after them is one chat. Scrolling leaves only search+filter
 *  pinned at the top — the rest of the screen belongs to the chat list. */
type Row = { kind: 'intro' } | { kind: 'sticky' } | { kind: 'state' } | { kind: 'contact'; contact: Contact };
const rowKey = (r: Row) => (r.kind === 'contact' ? r.contact.id : r.kind);
const RowSeparator = ({ leadingItem }: { leadingItem: Row }) => (leadingItem.kind === 'contact' ? <View style={{ height: 8 }} /> : null);

export default function InboxScreen() {
  const { bn } = useKit();
  const { dark, pal, ctx } = useNocturnePalette();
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
  const [filterOpen, setFilterOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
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
  // Counts on the three main tabs (same numbers as Home), so the owner sees at once where work is waiting.
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const tabCount = (k: InboxView): number => (k === 'waiting' ? ov.data?.waiting : k === 'urgent' ? ov.data?.urgent : k === 'drafts' ? ov.data?.drafts : 0) ?? 0;
  const shown = useMemo(() => (items.length > 0 ? items : (list.data?.items ?? [])), [items, list.data]);
  const rows = useMemo<Row[]>(
    () => [{ kind: 'intro' }, { kind: 'sticky' }, { kind: 'state' }, ...shown.map((contact) => ({ kind: 'contact' as const, contact }))],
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
          ? (bn ? `${num(r.sent ?? 0, true)}টি খসড়া পাঠানো হয়েছে` : `Sent ${r.sent ?? 0} drafts`)
          : action === 'mark_done'
            ? (bn ? `${num(r.count ?? 0, true)}টি চ্যাট শেষ হয়েছে` : `Marked ${r.count ?? 0} done`)
            : (bn ? `${num(r.count ?? 0, true)}টি চ্যাট মুছে ফেলা হয়েছে` : `Deleted ${r.count ?? 0} chats`);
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
  // Owner 2026-12-22: opening the inbox on an empty "উত্তর বাকি" looked broken ("এখানে কেউ নেই" with
  // 1,870 people). When nothing waits and the owner did not pick a list, show everyone — newest first.
  const autoAll = useRef(!fromLink);
  useEffect(() => {
    if (autoAll.current && view === 'waiting' && !term && list.data && list.data.total === 0) { autoAll.current = false; pickView('all'); }
    else if (list.data) autoAll.current = false;
  }, [list.data, view, term, pickView]);
  // Stable row callbacks: a memoised ContactRow only re-renders when its own
  // contact/selection changes, not on every keystroke in the search box.
  const pageRef = useRef(page);
  const reloadRef = useRef(list.reload);
  useEffect(() => { pageRef.current = page; reloadRef.current = list.reload; });
  const rowChanged = useCallback(() => { if (pageRef.current === 1) void reloadRef.current(); else setPage(1); }, []);

  const viewMeta = VIEWS.find((v) => v.key === view) ?? VIEWS[0]!;
  const primaryViews: InboxView[] = ['waiting', 'urgent', 'drafts'];
  const isSecondaryView = !primaryViews.includes(view);

  const intro = (
    <View style={{ gap: 8, paddingBottom: 2 }}>
      {/* এক লাইনে স্ট্যাটাস + WhatsApp সংযোগ + অ্যাকশন মেনু (ডান-বাম স্ক্রল ছাড়াই) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 2 }}>
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 19, fontFamily: fonts.bold, color: pal.textPrimary }}>
          {bn ? `${viewMeta.bn} · ${num(total, true)} জন` : `${viewMeta.en} · ${total}`}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'WhatsApp Business যুক্ত আছে — সংযোগ দেখুন' : 'WhatsApp Business connected — see connection'}
            hitSlop={6}
            onPress={() => router.push('/channels' as never)}
            style={({ pressed }) => [{
              flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 34, paddingHorizontal: 10,
              borderRadius: 999, borderWidth: 1, borderColor: ctx.emerald.border, backgroundColor: ctx.emerald.soft,
              opacity: pressed ? 0.8 : 1,
            }]}
          >
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: ctx.emerald.base }} />
            <Text numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold, color: dark ? ctx.emerald.hi : '#047857' }}>
              {bn ? 'WhatsApp' : 'WhatsApp'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? 'ইনবক্স অ্যাকশন মেনু খুলুন' : 'Open inbox actions menu'}
            hitSlop={6}
            onPress={() => setToolsOpen(true)}
            style={({ pressed }) => [{
              flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 34, paddingHorizontal: 11,
              borderRadius: 999, borderWidth: 1,
              borderColor: selectMode ? ctx.emerald.border : pal.glassBorder,
              backgroundColor: selectMode ? ctx.emerald.soft : pal.glass,
              opacity: pressed ? 0.8 : 1,
            }]}
          >
            <AppIcon name="tune-variant" size={15} color={selectMode ? (dark ? ctx.emerald.hi : '#047857') : pal.textPrimary} />
            <Text numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold, color: selectMode ? (dark ? ctx.emerald.hi : '#047857') : pal.textPrimary }}>
              {bn ? 'কাজ ▾' : 'Actions ▾'}
            </Text>
          </Pressable>
        </View>
      </View>
      {selectMode ? (
        <Section style={{ gap: 8, paddingVertical: 10 }}>
          <Text style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.semibold, color: pal.textSecondary }}>
            {selectedIds.length > 0 ? (bn ? `${num(selectedIds.length, true)} জন বাছাই করা হয়েছে` : `${selectedIds.length} selected`) : (bn ? 'নামের ওপর চাপ দিয়ে বেছে নিন।' : 'Tap people to select them.')}
          </Text>
          {selectedIds.length > 0 ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pill flex tone="primary" icon="check" disabled={bulkBusy} label={bn ? 'কাজ শেষ' : 'Done'} onPress={() => void runBulk('mark_done')} />
              <Pill flex tone="danger" icon="delete-outline" disabled={bulkBusy} label={bn ? 'মুছুন' : 'Delete'} onPress={() => setAskBulkDelete(true)} />
            </View>
          ) : null}
        </Section>
      ) : null}
    </View>
  );

  // #69 (audit 2026-12-22): the hint, the spam box and the empty/error card change with the filter — they now sit BELOW
  // the pinned search + filter row, so that row never moves and the next tap lands where the eye expects.
  const viewState = (
    <View style={{ gap: 8, paddingTop: 2 }}>
      {VIEW_HINT[view] ? (
        <Text style={{ fontSize: 12, lineHeight: 18, fontFamily: fonts.medium, color: pal.textMuted }}>
          {bn ? VIEW_HINT[view]!.bn : VIEW_HINT[view]!.en}
        </Text>
      ) : null}
      {view === 'spam' ? (
        <Section tone="danger" style={{ gap: 8 }}>
          <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: pal.textSecondary }}>
            {bn
              ? 'অপারেটর ও দোকানের অফার এখানে ৩ দিন থাকে, তারপর নিজে মুছে যায়। ভুল করে কেউ এলে তার মেনুতে “কোন ভাগের মানুষ” বদলে দিন।'
              : 'Operator and shop offers stay here 3 days, then delete themselves.'}
          </Text>
          {/* #73: nothing to delete — no red button */}
          {items.length > 0 ? <Pill tone="danger" icon="delete-sweep-outline" label={bn ? 'সব অদরকারি এখনই মুছুন' : 'Delete all spam now'} onPress={() => setAskClear(true)} /> : null}
        </Section>
      ) : null}
      <Status
        loading={list.loading && shown.length === 0}
        error={shown.length ? null : list.error}
        onRetry={list.reload}
        retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'}
        empty={!list.loading && !list.error && shown.length === 0}
        emptyTitle={bn ? 'এখানে কেউ নেই' : 'Nobody here'}
        emptyHint={view === 'held'
          ? (bn ? 'কোনো জরুরি বার্তা আটকে নেই — হয় উত্তর দেওয়া হয়েছে, নয়তো শেষ করা হয়েছে।' : 'No urgent message is waiting — they were answered or marked done.')
          : (bn ? 'নতুন বার্তা এলে এখানে দেখা যাবে।' : 'New messages will appear here.')}
      />
    </View>
  );

  const stickyBar = (
    <View style={{ gap: 7, paddingTop: 4, paddingBottom: 8, backgroundColor: pal.bgCanvas1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 13, minHeight: 44, borderRadius: 14, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }}>
        <NocturneIcon name="search" size={17} color={pal.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={bn ? 'নাম, নম্বর বা কথার বিষয় খুঁজুন…' : 'Search name, number or topic…'}
          placeholderTextColor={pal.textMuted}
          style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontFamily: fonts.medium, color: pal.textPrimary, paddingVertical: 6 }}
        />
        {q ? (
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'মুছুন' : 'Clear'} onPress={() => setQ('')} hitSlop={12} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginRight: -8 }}>
            <NocturneIcon name="close" size={16} color={pal.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {/* ডান-বাম স্ক্রল ছাড়াই ৪টি ফিট ট্যাব: ৩টি মূল তালিকা + "সব ফিল্টার ▾" ক্লিক মেনু */}
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {primaryViews.map((k) => {
          const v = VIEWS.find((x) => x.key === k)!;
          const active = view === k;
          return (
            <Pressable
              key={k}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => pickView(k)}
              style={({ pressed }) => [{
                flex: 1, minHeight: 36, paddingHorizontal: 6, borderRadius: 11, borderWidth: 1,
                alignItems: 'center', justifyContent: 'center',
                borderColor: active ? ctx.emerald.border : pal.glassBorder,
                backgroundColor: active ? ctx.emerald.base : pal.glass,
                opacity: pressed ? 0.8 : 1,
              }]}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={{ fontSize: 12, lineHeight: 16, fontFamily: fonts.bold, color: active ? '#FFFFFF' : pal.textSecondary }}>
                {bn ? v.bn : v.en}{tabCount(k) > 0 ? ` ${num(tabCount(k), bn)}` : ''}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? 'সব ফিল্টার তালিকা খুলুন' : 'Open all inbox filters'}
          onPress={() => setFilterOpen(true)}
          style={({ pressed }) => [{
            flex: 1, minHeight: 36, paddingHorizontal: 6, borderRadius: 11, borderWidth: 1,
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3,
            borderColor: isSecondaryView ? ctx.emerald.border : pal.glassBorder,
            backgroundColor: isSecondaryView ? ctx.emerald.base : pal.glass,
            opacity: pressed ? 0.8 : 1,
          }]}
        >
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 12, lineHeight: 16, fontFamily: fonts.bold, color: isSecondaryView ? '#FFFFFF' : pal.textPrimary }}>
            {isSecondaryView ? (bn ? viewMeta.bn : viewMeta.en) : (bn ? 'আরও ▾' : 'More ▾')}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const renderItem = ({ item }: { item: Row }) => {
    if (item.kind === 'intro') return intro;
    if (item.kind === 'sticky') return stickyBar;
    if (item.kind === 'state') return viewState;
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
        title={bn ? 'সব অদরকারি বার্তা মুছবেন?' : 'Delete all spam?'}
        description={bn ? 'অদরকারি ভাগের সব বার্তা মুছে যাবে। পরিবার ও গুরুত্বপূর্ণ মানুষ কখনো মোছা হয় না।' : 'Every message in the spam folder is deleted.'}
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

      {/* Virtualised list: only rows on/near the screen render. Row 1 (search+
          filter) stays pinned while scrolling; the intro scrolls away. */}
      <FlatList
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={rowKey}
        renderItem={renderItem}
        stickyHeaderIndices={[1]}
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={{ paddingBottom: NAV_BAR_HEIGHT + NAV_BAR_GAP + insets.bottom + 28 }}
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
            <Pill icon="chevron-down" label={bn ? 'আরও দেখান' : 'Load more'} onPress={() => setPage((p) => p + 1)} />
          </View>
        ) : null}
      />

      {/* সব ১৩টি ফিল্টার — ক্লিক করলেই সুন্দর গ্রিডে আসবে (কোনো ডান-বাম স্ক্রল নেই) */}
      <NocturneSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        title={bn ? 'ইনবক্স ফিল্টার বাছুন' : 'Choose inbox filter'}
        subtitle={bn ? 'এক ট্যাপে যেকোনো তালিকা খুলুন' : 'Tap any list to open'}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 18 }}>
          {VIEWS.map((v) => {
            const active = view === v.key;
            return (
              <Pressable
                key={v.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => { pickView(v.key); setFilterOpen(false); }}
                style={({ pressed }) => [{
                  flexBasis: '48%', flexGrow: 1, minHeight: 44, paddingHorizontal: 12, paddingVertical: 10,
                  borderRadius: 13, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                  borderColor: active ? ctx.emerald.border : pal.glassBorder,
                  backgroundColor: active ? ctx.emerald.soft : pal.glass,
                  opacity: pressed ? 0.78 : 1,
                }]}
              >
                <Text numberOfLines={1} style={{ fontSize: 13, lineHeight: 18, fontFamily: fonts.bold, color: active ? (dark ? ctx.emerald.hi : '#047857') : pal.textPrimary, flex: 1 }}>
                  {bn ? v.bn : v.en}
                </Text>
                {active ? <AppIcon name="check" size={16} color={dark ? ctx.emerald.hi : '#047857'} /> : null}
              </Pressable>
            );
          })}
        </View>
      </NocturneSheet>

      {/* সব ৪টি ইনবক্স অ্যাকশন — ক্লিক করলেই পরিষ্কার তালিকা আসবে */}
      <NocturneSheet
        visible={toolsOpen}
        onClose={() => setToolsOpen(false)}
        title={bn ? 'ইনবক্সের দ্রুত কাজ' : 'Quick inbox actions'}
        subtitle={bn ? 'যেকোনো কাজে চাপ দিন' : 'Tap an action'}
      >
        <View style={{ gap: 8, paddingBottom: 18 }}>
          {([
            {
              key: 'org', icon: 'auto-fix' as const,
              title: bn ? 'সাজিয়ে দিন' : 'Organize inbox',
              sub: bn ? 'সব বার্তা সাজিয়ে খসড়া উত্তর তৈরি করবে ও স্প্যাম আলাদা করবে' : 'Organize messages, prepare drafts and clear spam',
              disabled: bulkBusy,
              onPress: () => { setToolsOpen(false); if (!bulkBusy) void runBulk('auto_organize'); },
            },
            {
              key: 'send', icon: 'send-check-outline' as const,
              title: bn ? 'সব উত্তর পাঠান' : 'Send all ready replies',
              sub: bn ? 'তৈরি থাকা সব খসড়া উত্তর একসঙ্গে পাঠিয়ে দেবে' : 'Approve and send all ready drafts',
              disabled: bulkBusy,
              onPress: () => { setToolsOpen(false); if (!bulkBusy) void runBulk('approve_all_drafts'); },
            },
            {
              key: 'sel', icon: selectMode ? ('close' as const) : ('checkbox-multiple-marked-outline' as const),
              title: selectMode ? (bn ? 'বাছাই বন্ধ করুন' : 'Stop selecting') : (bn ? 'বেছে নিন' : 'Select multiple'),
              sub: bn ? 'কয়েকজনকে একসাথে বেছে কাজ শেষ বা মুছুন' : 'Select multiple chats to mark done or delete',
              disabled: false,
              onPress: () => { setToolsOpen(false); setSelectMode((v) => !v); setSelectedIds([]); },
            },
            {
              key: 'all', icon: 'forum-outline' as const,
              title: bn ? 'সব কথোপকথন ও কল' : 'All conversations & calls',
              sub: bn ? 'হোয়াটসঅ্যাপ ও কল লগ একসাথে দেখুন' : 'View all messages and call logs',
              disabled: false,
              onPress: () => { setToolsOpen(false); router.push('/communication' as never); },
            },
          ]).map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              disabled={item.disabled}
              onPress={item.onPress}
              style={({ pressed }) => [{
                flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 54, paddingHorizontal: 13, paddingVertical: 10,
                borderRadius: 14, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glass,
                opacity: item.disabled ? 0.45 : pressed ? 0.78 : 1,
              }]}
            >
              <View style={{ width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: ctx.emerald.soft, borderWidth: 1, borderColor: ctx.emerald.border }}>
                <AppIcon name={item.icon} size={18} color={dark ? ctx.emerald.hi : '#047857'} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 13.5, lineHeight: 19, fontFamily: fonts.bold, color: pal.textPrimary }}>{item.title}</Text>
                <Text numberOfLines={2} style={{ fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium, color: pal.textSecondary }}>{item.sub}</Text>
              </View>
              <AppIcon name="chevron-right" size={18} color={pal.textMuted} />
            </Pressable>
          ))}
        </View>
      </NocturneSheet>
    </Page>
  );
}
