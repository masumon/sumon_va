import { memo, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { AppIcon } from '../ui/AppIcon';
import { useAppFeedback } from '../ui/AppFeedback';
import { useShell } from './shell';
import { localizeMediaText } from './mediaText';
import { va, errTone } from './api';
import { AppText as Text } from '../ui/AppText';
import { AppBadge } from '../ui/AppSurface';
import { BrandLogo, SenderAvatar, brandFor } from './BrandLogo';
import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshRelativeDate, formatBangladeshTime } from '../i18n/date-time';
import { border, radius, spacing, type ThemeColors } from '../theme';
import type { DesignTokens } from '../theme/designs';
import type { Contact } from './api';
import { categoryMeta, PRIORITY, displayName, initialOf } from './labels';
import { ChatMenuButton } from './ChatMenu';
import { sourceLabel } from './modules';
import { fillOwner, num } from './bd';

/** One person in a list: compact WhatsApp-style row (name first, badges below it) with 1-tap inline draft approval.
 *  Callbacks receive the contact/id instead of closing over it, so a list can pass ONE
 *  stable handler for every row — a fresh closure per row defeated this memo and
 *  re-rendered every visible row on each poll of the screen above. */
export const ContactRow = memo(function ContactRow({ contact, onPress, onChanged, selectable, selected, onToggleSelect }: { contact: Contact; onPress: (contact: Contact) => void; onChanged?: () => void; selectable?: boolean; selected?: boolean; onToggleSelect?: (id: string) => void }) {
  const { colors, language, design } = useAppPreferences();
  const bn = language === 'bn';
  const styles = useMemo(() => makeStyles(colors, design), [colors, design]);
  const [menu, setMenu] = useState(false);
  const [sendingDraft, setSendingDraft] = useState(false);
  const pr = PRIORITY[contact.priority] ?? PRIORITY[5]!;
  const urgent = contact.unread > 0 && contact.priority === 1;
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
      showSnackbar(bn ? `${displayName(contact)}-কে খসড়া উত্তর পাঠানো হয়েছে` : `Draft sent to ${displayName(contact)}`, 'success');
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
      showSnackbar(bn ? 'খসড়া বাদ দেওয়া হয়েছে' : 'Draft discarded', 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setSendingDraft(false);
    }
  };
  const accentLeft = contact.is_family ? colors.success : contact.is_vip ? colors.warning : urgent ? colors.danger : design.cardBorder;
  const brand = brandFor(contact.channel, contact.phone);
  const finishPane = () => (
    <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'শেষ' : 'Done'} onPress={() => { void finish(); }} style={styles.finish}>
      <AppIcon name="check" size={22} color="#FFFFFF" />
      <Text style={styles.finishText}>{bn ? 'শেষ' : 'Done'}</Text>
    </Pressable>
  );
  // Owner audit 2026-12-16: a person with new activity showed "কোনো বার্তা নেই" (the activity was on a linked chat or a call).
  const previewText = localizeMediaText(contact.need || contact.summary || contact.preview || (contact as { purpose?: string }).purpose, bn).replace(/\n+/g, ' · ')
    || (contact.unread > 0 || contact.last_message_at ? (bn ? 'নতুন কিছু এসেছে — খুলে দেখুন' : 'Something new — open to see') : (bn ? 'কোনো বার্তা নেই' : 'No message'));
  return (
    <ReanimatedSwipeable ref={swipe} enabled={canFinish} friction={2} overshootRight={false} dragOffsetFromRight={-36} dragOffsetFromLeft={36} renderRightActions={finishPane}>
      <Pressable
        android_ripple={{ color: 'rgba(128,128,128,0.12)' }}
        accessibilityRole="button"
        accessibilityLabel={[displayName(contact), contact.unread > 0 ? (bn ? `${num(contact.unread, true)}টি নতুন বার্তা` : `${contact.unread} new`) : '', previewText].filter(Boolean).join(', ')}
        onPress={() => (selectable ? onToggleSelect?.(contact.id) : onPress(contact))}
        onLongPress={() => (selectable ? onToggleSelect?.(contact.id) : setMenu(true))}
        delayLongPress={350}
        style={({ pressed }) => [styles.row, { borderLeftWidth: 4, borderLeftColor: accentLeft }, urgent && styles.urgent, selected && { borderColor: colors.primary, backgroundColor: colors.primaryTint }, pressed && styles.pressed]}
      >
        <View style={styles.topRow}>
          {selectable ? (
            <AppIcon name={selected ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={selected ? colors.primary : colors.textMuted} />
          ) : null}
          {/* P1-9: Gmail rows all showed the same red "M" — show the sender's initials in
              their own colour instead, with only a small Gmail badge in the corner. */}
          {brand === 'gmail' ? (
            <SenderAvatar name={displayName(contact)} size={46} badge="gmail" />
          ) : (
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initialOf(displayName(contact))}</Text>
              <View style={styles.avatarBadge}><BrandLogo brand={brand} size={16} /></View>
            </View>
          )}
          <View style={styles.main}>
            {/* WhatsApp-এর মতো: প্রথম সারিতে শুধু নাম + সময় — ব্যাজ নামকে চেপে
                "..." করে দিতে পারবে না; ব্যাজ দ্বিতীয় সারিতে। */}
            <View style={styles.top}>
              <Text numberOfLines={1} style={[styles.name, contact.unread > 0 && styles.bold]}>{displayName(contact)}</Text>
              <View style={styles.rightMeta}>
                <Text style={styles.when}>{when}</Text>
                <ChatMenuButton contact={contact} size={18} shown={menu} onShownChange={setMenu} />
              </View>
            </View>
            <View style={styles.subRow}>
              <Text numberOfLines={1} style={styles.source}>
                {contact.source_label || sourceLabel(contact.phone, contact.channel, bn)}
                {categoryMeta(contact.category) ? ` · ${bn ? categoryMeta(contact.category)!.bn : categoryMeta(contact.category)!.en}` : ''}
              </Text>
              {contact.is_vip ? <AppBadge label={bn ? 'গুরুত্বপূর্ণ' : 'Important'} tone="warning" /> : null}
              {contact.is_family ? <AppBadge label={bn ? 'পরিবার' : 'Family'} tone="success" /> : null}
              {contact.draft_id ? <AppBadge label={bn ? 'খসড়া' : 'Draft'} tone="primary" /> : contact.state === 'done' ? <AppBadge label={bn ? 'শেষ' : 'Done'} tone="success" /> : null}
              {!contact.is_vip && !contact.is_family && contact.priority <= 2 ? <AppBadge label={bn ? pr.bn : pr.en} tone={pr.tone} /> : null}
              {contact.unread > 0 ? (
                <View style={[styles.unreadPill, { backgroundColor: urgent ? colors.danger : colors.primary }]}>
                  <Text style={[styles.unreadText, { color: urgent ? '#FFFFFF' : colors.onPrimary }]}>{bn ? num(contact.unread, true) : contact.unread}</Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={styles.preview}>
              {contact.purpose || previewText}
            </Text>
          </View>
        </View>
        {contact.draft_id && contact.draft_body ? (
          <View style={styles.draftBar}>
            <Text numberOfLines={1} style={styles.draftPreview}>
              {bn ? 'খসড়া: ' : 'Draft: '}“{fillOwner(contact.draft_body, null, { bn })}”
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'খসড়া পাঠান' : 'Send draft'}
              disabled={sendingDraft}
              hitSlop={6}
              onPress={() => { void sendDraftInline(); }}
              style={[styles.draftBtn, { backgroundColor: colors.primary, opacity: sendingDraft ? 0.6 : 1 }]}
            >
              <Text style={[styles.draftBtnText, { color: colors.onPrimary }]}>
                {sendingDraft ? (bn ? 'পাঠানো হচ্ছে…' : 'Sending…') : (bn ? 'খসড়া পাঠান' : 'Send draft')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'খসড়া বাদ দিন' : 'Discard draft'}
              disabled={sendingDraft}
              hitSlop={6}
              onPress={() => { void discardDraftInline(); }}
              style={[styles.draftBtn, { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border, opacity: sendingDraft ? 0.6 : 1 }]}
            >
              <Text style={[styles.draftBtnText, { color: colors.textSecondary }]}>{bn ? 'বাদ দিন' : 'Discard'}</Text>
            </Pressable>
          </View>
        ) : null}
      </Pressable>
    </ReanimatedSwipeable>
  );
});

const makeStyles = (colors: ThemeColors, design: DesignTokens) => StyleSheet.create({
  row: { gap: 4, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 20, borderWidth: border.thin, borderColor: colors.border, backgroundColor: colors.surface, minHeight: 72 },
  urgent: { borderColor: colors.danger, borderWidth: border.medium },
  pressed: { opacity: 0.92 },
  finish: { width: 80, marginLeft: spacing.xs, borderRadius: 20, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center', gap: 2 },
  finishText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800', color: colors.primary },
  avatarBadge: { position: 'absolute', right: -3, bottom: -3, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.surface, overflow: 'hidden' },
  main: { flex: 1, minWidth: 0, gap: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flex: 1, minWidth: 0, color: colors.textPrimary, fontSize: 15.5, lineHeight: 21 },
  bold: { fontWeight: '800' },
  rightMeta: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  when: { color: colors.textMuted, fontSize: 11.5 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  source: { flex: 1, minWidth: 0, color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  unreadPill: { minWidth: 24, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, alignItems: 'center', flexShrink: 0 },
  unreadText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  preview: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  draftBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.border },
  draftPreview: { flex: 1, minWidth: 0, color: colors.textSecondary, fontSize: 12.5, lineHeight: 18 },
  draftBtn: { paddingHorizontal: 14, borderRadius: 999, minHeight: 48, justifyContent: 'center' },
  draftBtnText: { fontSize: 13, fontWeight: '800' },
});
