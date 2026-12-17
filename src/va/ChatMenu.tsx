import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import type { IconName } from '../ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../ui/AppFeedback';
import { useAppPreferences } from '../app/AppPreferences';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts, spacing } from '../theme';
import { va, type Category, type Contact, errTone } from './api';
import { menuAnchor } from './chatScroll';
import { CATEGORY, CATEGORY_KEYS, categoryMeta, MODE, displayName, identLine } from './labels';
import { BrandLogo, brandFor, brandName } from './BrandLogo';
import { useShell } from './shell';

type Item = { key: string; icon: IconName; bn: string; en: string; hintBn?: string; hintEn?: string; on?: boolean; danger?: boolean; run: () => void | Promise<unknown> };

/** The ⋮ button for one chat. Everything you can do with this person lives here, exactly like WhatsApp's chat menu.
 * মালিকের নির্দেশ (2026-12-08): নিচ থেকে ওঠা শিট নয় — ডান-উপরে ছোট ড্রপডাউন (menuAnchor),
 * ⋮ বোতামের ঠিক নিচে বসে। */
export function ChatMenuButton({ contact, onChanged, size = 22, shown, onShownChange, onOpenInfo, onOpenSearch, onOpenInApp }: { contact: Contact; onChanged?: () => void; size?: number; shown?: boolean; onShownChange?: (v: boolean) => void; onOpenInfo?: () => void; onOpenSearch?: () => void; onOpenInApp?: () => void }) {
  const refreshAll = useShell((st) => st.refresh);
  const { colors, language } = useAppPreferences();
  const { dark, pal, ctx } = useNocturnePalette();
  const tint = dark ? ctx.emerald.hi : '#047857';
  const bn = language === 'bn';
  // P2-6: no "চ্যাট খুলুন" when the menu is opened from inside that very chat.
  const inThisChat = usePathname() === '/contact';
  // The menu can also be opened from outside (a long press on the chat row), so it may be controlled.
  const [localOpen, setLocalOpen] = useState(false);
  const open = shown ?? localOpen;
  const setOpen = (v: boolean) => { setLocalOpen(v); onShownChange?.(v); };
  const [sub, setSub] = useState<'mode' | 'category' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const anchor = menuAnchor({ insetsTop: insets.top, screenWidth: width, screenHeight: height });
  // menuAnchor sizes the drop-down from the screen WIDTH (×1.15) when the height
  // is small, so on a short/landscape phone the menu could run past the bottom
  // edge with its lowest items unreachable. Clamp it to the viewport.
  const menuMaxHeight = Math.max(160, Math.min(anchor.maxHeight, height - anchor.top - 16));
  const { showSnackbar } = useAppFeedback();
  const c = contact;

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); (onChanged ?? refreshAll)(); if (ok) showSnackbar(ok, 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };
  const patch = (p: Parameters<typeof va.patchContact>[1], ok?: string) => act(() => va.patchContact(c.id, p), ok);
  const go = (path: string, extra?: Record<string, string>) => { setOpen(false); router.push({ pathname: path, params: { id: c.id, ...(extra ?? {}) } } as never); };
  const openInfo = () => {
    setOpen(false);
    if (inThisChat && onOpenInfo) onOpenInfo();
    else router.push({ pathname: '/contact', params: { id: c.id, info: '1' } } as never);
  };

  // মালিক ২০২৬-১২-১৬: "৩ ডট"-এর সব কাজ সাজানো — ওপরে এক সারিতে ছোট আইকন (রোজকার কাজ),
  // তারপর তিনটা ছোট ভাগ: কে উত্তর দেবে · এই মানুষ · আরও। একই কাজ দুবার নেই
  // (আগে "ট্যাগ ও নোট" আর "পুরোনো চ্যাট" দুটোই একই তথ্য-পাতা খুলত — এখন একটা)।
  const quick: Item[] = [
    ...(inThisChat ? [] : [{ key: 'open', icon: 'message-text-outline', bn: 'চ্যাট', en: 'Chat', run: () => go('/contact') } as Item]),
    ...(inThisChat && onOpenSearch ? [{ key: 'search', icon: 'magnify', bn: 'খুঁজুন', en: 'Search', run: () => { setOpen(false); onOpenSearch(); } } as Item] : []),
    ...(inThisChat && onOpenInApp ? [{ key: 'open_app', icon: 'open-in-new', bn: 'অ্যাপে', en: 'In app', run: () => { setOpen(false); onOpenInApp(); } } as Item] : []),
    { key: 'task', icon: 'checkbox-marked-circle-plus-outline', bn: 'কাজ যোগ', en: 'Add task', run: () => act(() => va.addTask(`${displayName(c)}: ${bn ? 'উত্তর দিন' : 'reply'}`, undefined, c.id), bn ? 'কাজ যোগ হয়েছে' : 'Task added') },
    c.unread > 0 || c.state !== 'done'
      ? { key: 'done', icon: 'check-circle-outline', bn: 'শেষ', en: 'Done', run: () => patch({ state: 'done' }, bn ? 'শেষ হিসেবে রাখা হয়েছে' : 'Marked done') }
      : { key: 'reopen', icon: 'restore', bn: 'আবার খুলুন', en: 'Reopen', run: () => patch({ state: 'assistant' }, bn ? 'আবার খোলা হয়েছে' : 'Reopened') },
  ];
  // Inside the chat the "how it answers" choice sits on the page itself (owner 2026-12-18: nothing twice),
  // so this group is shown only when the menu opens from the inbox (long press on a row).
  const groups: { title: { bn: string; en: string }; items: Item[] }[] = [
    ...(inThisChat ? [] : [{
      title: { bn: 'কে উত্তর দেবে', en: 'Who replies' },
      items: [
        c.state !== 'owner'
          ? { key: 'mine', icon: 'hand-front-right-outline', bn: 'আমি নিজে দেখব', en: "I'll handle it", run: () => patch({ state: 'owner' }, bn ? 'আপনি নিজে দেখছেন' : 'You took over') }
          : { key: 'give', icon: 'robot-outline', bn: 'সহকারীর হাতে দিন', en: 'Hand back to the assistant', run: () => patch({ state: 'assistant' }, bn ? 'সহকারীকে ফেরানো হয়েছে' : 'Handed back') },
        { key: 'mode', icon: 'tune-variant', bn: 'উত্তরের ধরন', en: 'Reply style', hintBn: MODE[c.mode].bn, hintEn: MODE[c.mode].en, run: () => setSub('mode') },
      ] as Item[],
    }]),
    {
      title: { bn: 'এই মানুষ', en: 'This person' },
      items: [
        { key: 'profile', icon: 'account-outline', bn: 'ব্যক্তিগত তথ্য', en: 'Personal details', run: () => go('/profile') },
        { key: 'family', icon: 'account-heart-outline', bn: 'পরিবার', en: 'Family', on: c.is_family, run: () => patch({ is_family: !c.is_family }, bn ? (!c.is_family ? 'পরিবার হিসেবে চিহ্নিত হয়েছে' : 'পরিবার থেকে সরানো হয়েছে') : (!c.is_family ? 'Marked as family' : 'Removed from family')) },
        { key: 'vip', icon: 'star-outline', bn: 'গুরুত্বপূর্ণ', en: 'Important', on: c.is_vip, run: () => patch({ is_vip: !c.is_vip }, bn ? (!c.is_vip ? 'গুরুত্বপূর্ণ করা হয়েছে' : 'গুরুত্বপূর্ণ সরানো হয়েছে') : (!c.is_vip ? 'VIP added' : 'VIP removed')) },
        { key: 'category', icon: 'shape-outline', bn: 'কোন ভাগের মানুষ', en: 'Group', hintBn: categoryMeta(c.category)?.bn ?? 'সহকারী নিজে ঠিক করবে', hintEn: categoryMeta(c.category)?.en ?? 'decided by itself', run: () => setSub('category') },
      ],
    },
    {
      title: { bn: 'আরও', en: 'More' },
      items: [
        { key: 'details', icon: 'card-account-details-outline', bn: 'নোট, সম্পর্ক ও আরও', en: 'Notes, relation & more', run: openInfo },
        { key: 'block', icon: 'block-helper', bn: 'ব্লক', en: 'Block', on: c.is_blocked, run: () => patch({ is_blocked: !c.is_blocked }, bn ? (!c.is_blocked ? 'ব্লক করা হয়েছে' : 'ব্লক খোলা হয়েছে') : (!c.is_blocked ? 'Blocked' : 'Unblocked')) },
        { key: 'clear', icon: 'delete-sweep-outline', bn: 'কথোপকথন মুছুন', en: 'Clear chat', danger: true, run: () => { setOpen(false); setConfirm(true); } },
      ],
    },
  ];

  const render = (i: Item): ReactNode => (
    <Pressable key={i.key} accessibilityRole={i.on !== undefined ? 'switch' : 'button'} accessibilityState={i.on !== undefined ? { checked: i.on } : undefined} onPress={() => void i.run()} style={({ pressed }) => [styles.row, pressed && { backgroundColor: pal.glass }]}>
      <View style={[styles.iconTile, { borderWidth: 1, borderColor: i.danger ? ctx.danger.border : ctx.emerald.border, backgroundColor: i.danger ? ctx.danger.soft : ctx.emerald.soft }]}>
        <AppIcon name={i.icon} size={19} color={i.danger ? colors.danger : tint} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: i.danger ? colors.danger : pal.textPrimary, fontSize: 14.5, lineHeight: 20, fontFamily: fonts.semibold }}>{bn ? i.bn : i.en}</Text>
        {i.hintBn ? <Text style={{ color: pal.textMuted, fontSize: 12, lineHeight: 17, fontFamily: fonts.medium }}>{bn ? i.hintBn : i.hintEn}</Text> : null}
      </View>
      {i.on !== undefined ? <AppIcon name={i.on ? 'toggle-switch' : 'toggle-switch-off-outline'} size={34} color={i.on ? ctx.emerald.base : pal.textMuted} /> : null}
    </Pressable>
  );
  const quickRow = (
    <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: pal.glassBorder, marginBottom: 4 }}>
      {quick.map((i) => (
        <Pressable key={i.key} accessibilityRole="button" accessibilityLabel={bn ? i.bn : i.en} onPress={() => void i.run()} hitSlop={4}
          style={({ pressed }) => ({ alignItems: 'center', gap: 4, minWidth: 60, opacity: pressed ? 0.6 : 1 })}>
          <View style={[styles.quickIcon, { borderWidth: 1, borderColor: ctx.emerald.border, backgroundColor: ctx.emerald.soft }]}><AppIcon name={i.icon} size={21} color={tint} /></View>
          <Text numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold, color: pal.textSecondary }}>{bn ? i.bn : i.en}</Text>
        </Pressable>
      ))}
    </View>
  );

  const close = () => { setOpen(false); setSub(null); };
  const choice = (label: string, active: boolean, onPress: () => void) => (
    <Pressable key={label} accessibilityRole="radio" accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: pal.glass }]}>
      <AppIcon name={active ? 'radiobox-marked' : 'radiobox-blank'} size={22} color={active ? ctx.emerald.base : pal.textMuted} />
      <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, color: pal.textPrimary, fontFamily: active ? fonts.bold : fonts.medium }}>{label}</Text>
    </Pressable>
  );

  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={bn ? `${displayName(c)} — মেনু` : 'Chat menu'} onPress={() => setOpen(true)} hitSlop={size <= 18 ? 8 : 0} style={size <= 18 ? styles.dotsSmall : styles.dots}>
        <AppIcon name="dots-vertical" size={size} color={pal.textSecondary} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
        <Pressable style={[styles.veil, { backgroundColor: colors.overlay }]} accessibilityRole="button" onPress={close} accessibilityLabel={bn ? 'বন্ধ' : 'Close'} />
        <View style={{ position: 'absolute', top: anchor.top, right: anchor.right, width: anchor.width, maxHeight: menuMaxHeight, borderRadius: 20, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: dark ? '#0B1421' : '#F7FBFC', overflow: 'hidden', padding: 6, opacity: busy ? 0.85 : 1 }}>
          <View style={[styles.head, { borderBottomColor: pal.glassBorder }]}>
            <BrandLogo brand={brandFor(c.channel, c.phone)} size={38} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.displayBold, fontSize: 16, lineHeight: 22, color: pal.textPrimary }}>{displayName(c)}</Text>
              <Text numberOfLines={1} style={{ color: pal.textMuted, fontSize: 12, lineHeight: 17, fontFamily: fonts.medium }}>{[brandName(brandFor(c.channel, c.phone)), identLine(c)].filter(Boolean).join(' · ')}</Text>
            </View>
            {sub ? <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'পেছনে' : 'Back'} onPress={() => setSub(null)} hitSlop={8} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="arrow-left" size={22} color={pal.textPrimary} /></Pressable> : <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'বন্ধ' : 'Close'} onPress={close} hitSlop={8} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="close" size={22} color={pal.textPrimary} /></Pressable>}
          </View>
          <ScrollView style={{ maxHeight: Math.max(100, menuMaxHeight - 60) }}>
            {sub === 'mode' ? (['inherit', 'auto', 'telegram', 'draft', 'notify'] as const).map((m) => choice(bn ? MODE[m].bn : MODE[m].en, c.mode === m, () => { void patch({ mode: m }, bn ? '✓ উত্তরের ধরন বদলানো হয়েছে' : '✓ Reply style updated'); close(); }))
              : sub === 'category' ? (CATEGORY_KEYS as readonly Category[]).map((k) => choice(`${bn ? CATEGORY[k].bn : CATEGORY[k].en}: ${bn ? CATEGORY[k].hintBn : CATEGORY[k].hintEn}`, c.category === k, () => { void patch({ category: k }, bn ? 'ভাগ সংরক্ষণ হয়েছে' : 'Group saved'); close(); }))
              : <>{quickRow}{groups.map((g) => (
                <View key={g.title.en} style={{ paddingTop: 4 }}>
                  <Text style={[styles.groupTitle, { color: pal.textMuted }]}>{bn ? g.title.bn : g.title.en}</Text>
                  {g.items.map(render)}
                </View>
              ))}</>}
          </ScrollView>
        </View>
      </Modal>
      <AppConfirmDialog visible={confirm} danger icon="delete-sweep-outline" title={bn ? 'কথোপকথন মুছবেন?' : 'Delete this conversation?'}
        description={bn ? `${displayName(c)}-এর সব বার্তা মুছে যাবে। ব্যক্তি, ট্যাগ ও নোট থাকবে। এটা আর ফেরানো যাবে না।` : `All messages with ${displayName(c)} will be removed. The person, tags and notes stay. This cannot be undone.`}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'মুছুন' : 'Delete'} onCancel={() => setConfirm(false)}
        onConfirm={() => { setConfirm(false); void act(() => va.clearChat(c.id), bn ? 'চ্যাট খালি হয়েছে' : 'Chat cleared'); }} />
    </>
  );
}

const styles = StyleSheet.create({
  dots: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  dotsSmall: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  veil: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.smd, paddingHorizontal: spacing.smd, paddingVertical: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  iconTile: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  quickIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  groupTitle: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 2 },
});
