import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { router, useLocalSearchParams } from 'expo-router';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKit } from '../src/ui/AppKit';
import { fonts, layout } from '../src/theme';
import { ChipScroll, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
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
type Row = { kind: 'intro' } | { kind: 'sticky' } | { kind: 'contact'; contact: Contact };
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
  // Stable row callbacks: a memoised ContactRow only re-renders when its own
  // contact/selection changes, not on every keystroke in the search box.
  const pageRef = useRef(page);
  const reloadRef = useRef(list.reload);
  useEffect(() => { pageRef.current = page; reloadRef.current = list.reload; });
  const rowChanged = useCallback(() => { if (pageRef.current === 1) void reloadRef.current(); else setPage(1); }, []);

  const viewMeta = VIEWS.find((v) => v.key === view) ?? VIEWS[0]!;
  const intro = (
    <View style={{ gap: 8, paddingBottom: 2 }}>
      {/* শিরোনাম + কয়জন + সংযোগ স্ট্যাটাস পিল (এক লাইনে কম্প্যাক্ট) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 2 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 22, lineHeight: 28, fontFamily: fonts.displayBold, color: pal.textPrimary }}>{bn ? 'ইনবক্স' : 'Inbox'}</Text>
          <Text numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium, color: pal.textMuted }}>
            {bn ? `${viewMeta.bn} · ${num(total, true)} জন` : `${viewMeta.en} · ${total}`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? 'WhatsApp Business যুক্ত আছে — সংযোগ দেখুন' : 'WhatsApp Business connected — see connection'}
          hitSlop={6}
          onPress={() => router.push('/channels' as never)}
          style={({ pressed }) => [{
            flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, paddingHorizontal: 10,
            borderRadius: 999, borderWidth: 1, borderColor: ctx.emerald.border, backgroundColor: ctx.emerald.soft,
            opacity: pressed ? 0.8 : 1,
          }]}
        >
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: ctx.emerald.base }} />
          <Text numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold, color: dark ? ctx.emerald.hi : '#047857' }}>
            {bn ? 'WhatsApp যুক্ত' : 'WhatsApp'}
          </Text>
          <AppIcon name="chevron-right" size={15} color={dark ? ctx.emerald.hi : '#047857'} />
        </Pressable>
      </View>

      {/* কম্প্যাক্ট হরাইজন্টাল কুইক অ্যাকশন টুলবার (সব ৪টি কাজ অক্ষত, স্ক্রিনে চ্যাট তালিকাকে অগ্রাধিকার) */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
        {([
          {
            key: 'org', icon: 'auto-fix' as const, label: bn ? 'সাজিয়ে দিন' : 'Organize',
            a11y: bn ? 'সহকারী সব বার্তা সাজাবে ও উত্তর লিখে রাখবে' : 'Organize all messages',
            disabled: bulkBusy, active: false,
            onPress: () => { if (!bulkBusy) void runBulk('auto_organize'); },
          },
          {
            key: 'send', icon: 'send-check-outline' as const, label: bn ? 'সব উত্তর পাঠান' : 'Send all',
            a11y: bn ? 'তৈরি থাকা সব উত্তর একসঙ্গে পাঠান' : 'Send all ready replies',
            disabled: bulkBusy, active: false,
            onPress: () => { if (!bulkBusy) void runBulk('approve_all_drafts'); },
          },
          {
            key: 'sel', icon: selectMode ? ('close' as const) : ('checkbox-multiple-marked-outline' as const),
            label: selectMode ? (bn ? 'বাছাই বন্ধ' : 'Stop') : (bn ? 'বেছে নিন' : 'Select'),
            a11y: selectMode ? (bn ? 'বাছাই শেষ করুন' : 'Stop selecting') : (bn ? 'কয়েকজনকে বেছে একসঙ্গে কাজ করুন' : 'Select several'),
            disabled: false, active: selectMode,
            onPress: () => { setSelectMode((v) => !v); setSelectedIds([]); },
          },
          {
            key: 'all', icon: 'forum-outline' as const, label: bn ? 'সব কথোপকথন' : 'All chats',
            a11y: bn ? 'সব কথোপকথন ও কল দেখুন' : 'See all conversations and calls',
            disabled: false, active: false,
            onPress: () => router.push('/communication' as never),
          },
        ]).map((act) => (
          <Pressable
            key={act.key}
            accessibilityRole="button"
            accessibilityLabel={act.a11y}
            accessibilityState={{ selected: act.active, disabled: act.disabled }}
            disabled={act.disabled}
            onPress={act.onPress}
            style={({ pressed }) => [{
              flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12,
              borderRadius: 12, borderWidth: 1,
              borderColor: act.active ? ctx.emerald.border : pal.glassBorder,
              backgroundColor: act.active ? ctx.emerald.soft : pal.glass,
              opacity: act.disabled ? 0.45 : pressed ? 0.78 : 1,
            }]}
          >
            <AppIcon name={act.icon} size={17} color={act.active ? (dark ? ctx.emerald.hi : '#047857') : (dark ? ctx.emerald.hi : '#059669')} />
            <Text numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 17, fontFamily: fonts.bold, color: act.active ? (dark ? ctx.emerald.hi : '#047857') : pal.textPrimary }}>
              {act.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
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
          <Pill tone="danger" icon="delete-sweep-outline" disabled={items.length === 0} label={bn ? 'সব অদরকারি এখনই মুছুন' : 'Delete all spam now'} onPress={() => setAskClear(true)} />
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
    <View style={{ gap: 6, paddingTop: 6, paddingBottom: 6, backgroundColor: pal.bgCanvas1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, minHeight: 44, borderRadius: 14, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }}>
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
      {/* HTML .chip-scroll: every list one tap away */}
      <ChipScroll
        items={VIEWS.map((v) => ({ key: v.key, label: bn ? v.bn : v.en }))}
        value={view}
        onChange={(k) => pickView(k)}
      />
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
            <Pill icon="chevron-down" label={bn ? 'আরও দেখান' : 'Load more'} onPress={() => setPage((p) => p + 1)} />
          </View>
        ) : null}
      />
    </Page>
  );
}
