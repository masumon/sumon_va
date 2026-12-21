import { memo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { AppIcon } from '../ui/AppIcon';
import { useAppFeedback } from '../ui/AppFeedback';
import { useShell } from './shell';
import { localizeMediaText } from './mediaText';
import { va, errTone } from './api';
import { AppText as Text } from '../ui/AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { NocturneAvatar, useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { BrandLogo, SenderAvatar, brandFor } from './BrandLogo';
import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshRelativeDate, formatBangladeshTime } from '../i18n/date-time';
import { fonts } from '../theme';
import type { Contact } from './api';
import { categoryMeta, displayName, initialOf } from './labels';
import { ChatMenuButton } from './ChatMenu';
import { sourceLabel } from './modules';
import { fillOwner, num } from './bd';

/** One person in the inbox (SUMONIX 2026-12-18, new design): avatar with the app's mark · name + time ·
 *  what they said · ONE quiet line saying which group and how the assistant answers · a round count of new
 *  messages. A ready reply sits under it in a gold strip — send or drop it with one tap.
 *  Swipe left = done, long press = this person's menu, select mode = tick boxes. Callbacks receive the
 *  contact/id instead of closing over it, so the list passes ONE stable handler for every row. */
export const ContactRow = memo(function ContactRow({ contact, onPress, onChanged, selectable, selected, onToggleSelect }: { contact: Contact; onPress: (contact: Contact) => void; onChanged?: () => void; selectable?: boolean; selected?: boolean; onToggleSelect?: (id: string) => void }) {
  const { language } = useAppPreferences();
  const { dark, pal, ctx } = useNocturnePalette();
  const bn = language === 'bn';
  const [menu, setMenu] = useState(false);
  const [sendingDraft, setSendingDraft] = useState(false);
  const urgent = contact.priority === 1 && (contact.unread > 0 || contact.state !== 'done');
  const important = !urgent && contact.priority === 2 && contact.state !== 'done';
  const when = contact.ago || (contact.last_message_at
    ? (formatBangladeshRelativeDate(contact.last_message_at, language) === (bn ? 'আজ' : 'Today') ? formatBangladeshTime(contact.last_message_at, language) : formatBangladeshRelativeDate(contact.last_message_at, language))
    : '');
  const refreshAll = useShell((st) => st.refresh);
  const { showSnackbar } = useAppFeedback();
  const swipe = useRef<SwipeableMethods | null>(null);
  const canFinish = contact.unread > 0 || contact.state !== 'done';
  const finish = async () => {
    swipe.current?.close();
    try { await va.patchContact(contact.id, { state: 'done' }); refreshAll(); onChanged?.(); showSnackbar(bn ? 'শেষ হিসেবে রাখা হয়েছে' : 'Marked done', 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };
  const sendDraftInline = async () => {
    if (!contact.draft_id || sendingDraft) return;
    setSendingDraft(true);
    try {
      await va.approve(contact.draft_id);
      refreshAll();
      onChanged?.();
      showSnackbar(bn ? `${displayName(contact)}-কে উত্তর পাঠানো হয়েছে` : `Reply sent to ${displayName(contact)}`, 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setSendingDraft(false);
    }
  };
  const discardDraftInline = async () => {
    if (!contact.draft_id || sendingDraft) return;
    setSendingDraft(true);
    try {
      await va.discard(contact.draft_id);  // the brain learns from it (rejected example); the person gets nothing
      refreshAll();
      onChanged?.();
      showSnackbar(bn ? 'উত্তরটি বাদ দেওয়া হয়েছে' : 'Reply dropped', 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setSendingDraft(false);
    }
  };
  const brand = brandFor(contact.channel, contact.phone);
  // The pane sits behind the see-through glass row, so it stays hidden until the row is pulled.
  const finishPane = (progress: SharedValue<number>) => (
    <FinishPane progress={progress} label={bn ? 'শেষ' : 'Done'} onPress={() => { void finish(); }} />
  );
  // A person with new activity on a linked chat or a call still says so (never "no message").
  const previewText = localizeMediaText(contact.purpose || contact.need || contact.summary || contact.preview, bn).replace(/\n+/g, ' · ')
    || (contact.unread > 0 || contact.last_message_at ? (bn ? 'নতুন কিছু এসেছে — খুলে দেখুন' : 'Something new — open to see') : (bn ? 'কোনো বার্তা নেই' : 'No message'));
  // Which group (one colour each: family ocean · business gold · personal emerald · risk red).
  const cat = categoryMeta(contact.category);
  const group: { color: string; label: string } = contact.is_blocked || contact.category === 'spam'
    ? { color: ctx.danger.base, label: bn ? 'ঝুঁকি / অদরকারি' : 'Risk / spam' }
    : contact.is_family
      ? { color: ctx.ocean.base, label: bn ? 'পরিবার' : 'Family' }
      : contact.category === 'business' || contact.category === 'partner' || contact.category === 'office'
        ? { color: ctx.gold.base, label: bn ? 'ব্যবসা' : 'Business' }
        : { color: ctx.emerald.base, label: cat ? (bn ? cat.bn : cat.en) : (bn ? 'ব্যক্তিগত' : 'Personal') };
  // How the assistant answers this person — the same plain words as inside the chat.
  const how = contact.state === 'owner'
    ? (bn ? 'আপনি সামলাচ্ছেন' : 'You handle it')
    : contact.mode === 'auto' ? (bn ? 'নিজে উত্তর দেয়' : 'Replies itself')
      : contact.mode === 'draft' ? (bn ? 'আপনি দেখে পাঠান' : 'You check first')
        : contact.mode === 'telegram' ? (bn ? 'Telegram-এ জিজ্ঞেস করে' : 'Asks on Telegram')
          : contact.mode === 'notify' ? (bn ? 'শুধু জানায়' : 'Only tells you')
            : (bn ? 'সহকারী উত্তর দেবে' : 'Assistant replies');
  const done = contact.state === 'done' && contact.unread === 0;
  const unread = contact.unread > 0;
  const ring = selected ? ctx.emerald.border : urgent ? ctx.danger.border : pal.glassBorder;
  const grad: [string, string] = selected
    ? [ctx.emerald.cardStart, ctx.emerald.cardEnd]
    : urgent && dark ? [ctx.danger.cardStart, ctx.danger.cardEnd] : [pal.glassCardStart, pal.glassCardEnd];
  const accent = dark ? ctx.emerald.hi : '#047857';
  const source = contact.source_label || sourceLabel(contact.phone, contact.channel, bn);
  return (
    <ReanimatedSwipeable ref={swipe} enabled={canFinish && !selectable} friction={2} overshootRight={false} dragOffsetFromRight={-36} dragOffsetFromLeft={36} renderRightActions={finishPane}>
      <Pressable
        android_ripple={{ color: 'rgba(52,211,153,0.10)' }}
        accessibilityRole={selectable ? 'checkbox' : 'button'}
        accessibilityState={selectable ? { checked: !!selected } : undefined}
        accessibilityLabel={[
          displayName(contact),
          urgent ? (bn ? 'জরুরি' : 'urgent') : '',
          unread ? (bn ? `${num(contact.unread, true)}টি নতুন বার্তা` : `${contact.unread} new`) : '',
          previewText,
          source,
        ].filter(Boolean).join(', ')}
        accessibilityHint={selectable ? undefined : (bn ? 'চাপলে চ্যাট খোলে, লম্বা চাপে মেনু' : 'Opens the chat; long press for the menu')}
        onPress={() => (selectable ? onToggleSelect?.(contact.id) : onPress(contact))}
        onLongPress={() => (selectable ? onToggleSelect?.(contact.id) : setMenu(true))}
        delayLongPress={350}
        style={({ pressed }) => [{ borderRadius: 18 }, pressed && styles.pressed]}
      >
        <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.row, { borderColor: ring }]}>
          {urgent ? <View style={[styles.stripe, { backgroundColor: ctx.danger.base }]} /> : null}
          <View style={styles.topRow}>
            {selectable ? (
              <AppIcon name={selected ? 'checkbox-marked-circle' : 'checkbox-blank-circle-outline'} size={24} color={selected ? ctx.emerald.base : pal.textMuted} />
            ) : null}
            {brand === 'gmail' ? (
              <SenderAvatar name={displayName(contact)} size={46} badge="gmail" />
            ) : (
              <View>
                <NocturneAvatar initials={initialOf(displayName(contact))} size={46} />
                <View style={[styles.avatarBadge, { backgroundColor: pal.bgCanvas1, borderColor: pal.bgCanvas1 }]}><BrandLogo brand={brand} size={14} /></View>
              </View>
            )}
            <View style={styles.main}>
              <View style={styles.line}>
                <Text numberOfLines={1} style={[styles.name, { color: pal.textPrimary, fontFamily: unread ? fonts.displayBold : fonts.semibold }]}>{displayName(contact)}</Text>
                {contact.is_vip ? <AppIcon name="star" size={14} color={ctx.gold.base} /> : null}
                <Text style={[styles.when, { color: unread ? accent : pal.textMuted, fontFamily: unread ? fonts.bold : fonts.medium }]}>{when}</Text>
              </View>
              <View style={styles.line}>
                <Text numberOfLines={2} style={[styles.preview, { color: unread ? pal.textPrimary : pal.textSecondary, fontFamily: unread ? fonts.semibold : fonts.regular }]}>
                  {previewText}
                </Text>
                {unread ? (
                  <View style={[styles.count, { backgroundColor: urgent ? ctx.danger.base : ctx.emerald.base }]}>
                    <Text style={styles.countText} maxFontSizeMultiplier={1.1}>{contact.unread > 99 ? '৯৯+' : num(contact.unread, bn)}</Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.metaRow}>
                <View style={[styles.dot, { backgroundColor: group.color }]} />
                <Text numberOfLines={1} style={[styles.meta, { color: pal.textMuted }]}>
                  {group.label} · {how}{done ? (bn ? ' · শেষ' : ' · done') : ''}
                </Text>
                {urgent ? <View style={[styles.tag, { backgroundColor: ctx.danger.soft, borderColor: ctx.danger.border }]}><Text style={[styles.tagText, { color: dark ? ctx.danger.hi : '#DC2626' }]}>{bn ? 'জরুরি' : 'Urgent'}</Text></View> : null}
                {important ? <View style={[styles.tag, { backgroundColor: ctx.gold.soft, borderColor: ctx.gold.border }]}><Text style={[styles.tagText, { color: dark ? ctx.gold.hi : '#B45309' }]}>{bn ? 'গুরুত্বপূর্ণ' : 'Important'}</Text></View> : null}
                <ChatMenuButton contact={contact} size={18} shown={menu} onShownChange={setMenu} />
              </View>
            </View>
          </View>
          {contact.draft_id && contact.draft_body ? (
            <View style={[styles.draftBar, { backgroundColor: ctx.gold.soft, borderColor: ctx.gold.border }]}>
              <AppIcon name="robot-outline" size={16} color={dark ? ctx.gold.hi : '#B45309'} />
              <Text numberOfLines={2} style={[styles.draftPreview, { color: pal.textPrimary }]}>
                <Text style={{ fontFamily: fonts.bold, color: dark ? ctx.gold.hi : '#B45309' }}>{bn ? 'উত্তর তৈরি: ' : 'Reply ready: '}</Text>
                {fillOwner(contact.draft_body, null, { bn })}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'উত্তরটি পাঠান' : 'Send this reply'}
                disabled={sendingDraft}
                hitSlop={4}
                onPress={() => { void sendDraftInline(); }}
                style={({ pressed }) => [styles.draftBtn, { backgroundColor: ctx.emerald.base, opacity: sendingDraft ? 0.6 : 1 }, pressed && { transform: [{ scale: 0.94 }] }]}
              >
                {sendingDraft ? <ActivityIndicator size="small" color="#FFFFFF" /> : <AppIcon name="send" size={18} color="#FFFFFF" />}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'উত্তরটি বাদ দিন' : 'Drop this reply'}
                disabled={sendingDraft}
                hitSlop={4}
                onPress={() => { void discardDraftInline(); }}
                style={({ pressed }) => [styles.draftBtn, { backgroundColor: 'transparent', borderWidth: 1, borderColor: ctx.danger.border, opacity: sendingDraft ? 0.6 : 1 }, pressed && { transform: [{ scale: 0.94 }] }]}
              >
                <AppIcon name="close" size={18} color={dark ? ctx.danger.hi : '#DC2626'} />
              </Pressable>
            </View>
          ) : null}
        </LinearGradient>
      </Pressable>
    </ReanimatedSwipeable>
  );
});

function FinishPane({ progress, label, onPress }: { progress: SharedValue<number>; label: string; onPress: () => void }) {
  const shown = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, progress.value * 1.4)) }));
  return (
    <Animated.View style={[styles.finishWrap, shown]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.finish}>
        <AppIcon name="check" size={22} color="#FFFFFF" />
        <Text style={styles.finishText}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { gap: 9, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 18, borderWidth: 1, minHeight: 76, overflow: 'hidden' },
  stripe: { position: 'absolute', left: 0, top: 10, bottom: 10, width: 3.5, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  pressed: { opacity: 0.92, transform: [{ scale: 0.99 }] },
  finishWrap: { width: 90 },
  finish: { flex: 1, width: 84, marginLeft: 6, borderRadius: 18, backgroundColor: '#10B981', alignItems: 'center', justifyContent: 'center', gap: 2 },
  finishText: { color: '#FFFFFF', fontSize: 12.5, fontFamily: fonts.bold },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  avatarBadge: { position: 'absolute', right: -3, bottom: -3, width: 19, height: 19, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, overflow: 'hidden' },
  main: { flex: 1, minWidth: 0, gap: 3 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21 },
  when: { fontSize: 11, lineHeight: 15, flexShrink: 0 },
  preview: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19 },
  count: { minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  countText: { color: '#FFFFFF', fontSize: 11, lineHeight: 15, fontFamily: fonts.bold },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1, minHeight: 30 },
  dot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  meta: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium },
  tag: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 999, borderWidth: 1, flexShrink: 0 },
  tagText: { fontSize: 10.5, lineHeight: 14, fontFamily: fonts.bold },
  draftBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 10, paddingRight: 6, paddingVertical: 6, borderRadius: 14, borderWidth: 1 },
  draftPreview: { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium },
  draftBtn: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
