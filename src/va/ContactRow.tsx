import { memo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { AppIcon } from '../ui/AppIcon';
import { useAppFeedback } from '../ui/AppFeedback';
import { useShell } from './shell';
import { localizeMediaText } from './mediaText';
import { va, errTone } from './api';
import { AppText as Text } from '../ui/AppText';
import { LinearGradient } from 'expo-linear-gradient';
import { ContextBadge, HonestStatusBadge, NocturneAvatar, useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import type { HonestStatus, NocturneContext } from '../theme/nocturne';
import { BrandLogo, SenderAvatar, brandFor } from './BrandLogo';
import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshRelativeDate, formatBangladeshTime } from '../i18n/date-time';
import { fonts } from '../theme';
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
  const { language } = useAppPreferences();
  const { pal, ctx } = useNocturnePalette();
  const bn = language === 'bn';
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
  // SUMONIX (HTML inbox card): context badge · control mode · honest status · "N নতুন".
  const cat = categoryMeta(contact.category);
  const ctxBadge: { tone: NocturneContext | 'muted'; label: string } = contact.is_blocked || contact.category === 'spam'
    ? { tone: 'danger', label: bn ? 'ঝুঁকি/স্প্যাম' : 'Risk/Spam' }
    : contact.is_family
      ? { tone: 'ocean', label: bn ? 'পরিবার' : 'Family' }
      : contact.category === 'business' || contact.category === 'partner' || contact.category === 'office'
        ? { tone: 'gold', label: bn ? 'ABO বিজনেস' : 'ABO Business' }
        : { tone: 'emerald', label: cat ? (bn ? cat.bn : cat.en) : (bn ? 'ব্যক্তিগত' : 'Personal') };
  const modeLabel = contact.state === 'owner'
    ? (bn ? 'মালিক হাতে' : 'Owner Taking Over')
    : contact.mode === 'auto' ? (bn ? 'স্বয়ংক্রিয়' : 'Auto Reply')
      : contact.mode === 'draft' ? (bn ? 'খসড়া অনুমোদন' : 'Draft Approval')
        : contact.mode === 'notify' || contact.mode === 'telegram' ? (bn ? 'শুধু জানান' : 'Notify Only')
          : (bn ? 'নিয়ম অনুযায়ী' : 'By rules');
  const honest: HonestStatus = contact.is_blocked ? 'Blocked' : contact.draft_id ? 'Draft' : contact.state === 'done' ? 'Completed' : 'Pending';
  const ringColor = urgent ? ctx.danger.border : selected ? ctx.emerald.border : contact.is_vip ? ctx.gold.border : pal.glassBorder;
  return (
    <ReanimatedSwipeable ref={swipe} enabled={canFinish} friction={2} overshootRight={false} dragOffsetFromRight={-36} dragOffsetFromLeft={36} renderRightActions={finishPane}>
      <Pressable
        android_ripple={{ color: 'rgba(52,211,153,0.10)' }}
        accessibilityRole="button"
        accessibilityLabel={[displayName(contact), contact.unread > 0 ? (bn ? `${num(contact.unread, true)}টি নতুন বার্তা` : `${contact.unread} new`) : '', previewText].filter(Boolean).join(', ')}
        onPress={() => (selectable ? onToggleSelect?.(contact.id) : onPress(contact))}
        onLongPress={() => (selectable ? onToggleSelect?.(contact.id) : setMenu(true))}
        delayLongPress={350}
        style={({ pressed }) => [{ backgroundColor: pal.bgCanvas1, borderRadius: 18 }, pressed && styles.pressed]}
      >
        <LinearGradient
          colors={selected ? [ctx.emerald.cardStart, ctx.emerald.cardEnd] : urgent ? [ctx.danger.cardStart, ctx.danger.cardEnd] : [pal.glassCardStart, pal.glassCardEnd]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.row, { borderColor: ringColor }]}
        >
          <View style={styles.topRow}>
            {selectable ? (
              <AppIcon name={selected ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={selected ? ctx.emerald.hi : pal.textMuted} />
            ) : null}
            {brand === 'gmail' ? (
              <SenderAvatar name={displayName(contact)} size={38} badge="gmail" />
            ) : (
              <View>
                <NocturneAvatar initials={initialOf(displayName(contact))} size={38} />
                <View style={[styles.avatarBadge, { backgroundColor: pal.bgCanvas1, borderColor: pal.bgCanvas1 }]}><BrandLogo brand={brand} size={14} /></View>
              </View>
            )}
            <View style={styles.main}>
              <View style={styles.top}>
                <Text numberOfLines={1} style={[styles.name, { color: pal.textPrimary }]}>{displayName(contact)}</Text>
                <View style={styles.rightMeta}>
                  <Text style={[styles.when, { color: pal.textMuted }]}>{when}</Text>
                  <ChatMenuButton contact={contact} size={18} shown={menu} onShownChange={setMenu} />
                </View>
              </View>
              <Text numberOfLines={1} style={[styles.preview, { color: pal.textSecondary }]}>
                {contact.purpose || previewText}
              </Text>
              <View style={styles.subRow}>
                <ContextBadge tone={ctxBadge.tone} label={ctxBadge.label} />
                <ContextBadge tone="muted" label={modeLabel} />
                <HonestStatusBadge status={honest} />
                {contact.is_vip ? <ContextBadge tone="gold" label={bn ? 'গুরুত্বপূর্ণ' : 'VIP'} /> : null}
                {!contact.is_vip && !contact.is_family && contact.priority <= 2 ? <ContextBadge tone={contact.priority === 1 ? 'danger' : 'gold'} label={bn ? pr.bn : pr.en} /> : null}
                {contact.unread > 0 ? <ContextBadge tone="danger" label={bn ? `${num(contact.unread, true)} নতুন` : `${contact.unread} new`} /> : null}
              </View>
              <Text numberOfLines={1} style={[styles.source, { color: pal.textMuted }]}>
                {contact.source_label || sourceLabel(contact.phone, contact.channel, bn)}
              </Text>
            </View>
          </View>
          {contact.draft_id && contact.draft_body ? (
            <View style={[styles.draftBar, { borderTopColor: pal.glassBorder }]}>
              <Text numberOfLines={1} style={[styles.draftPreview, { color: pal.textSecondary }]}>
                {bn ? 'খসড়া: ' : 'Draft: '}“{fillOwner(contact.draft_body, null, { bn })}”
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'খসড়া পাঠান' : 'Send draft'}
                disabled={sendingDraft}
                hitSlop={6}
                onPress={() => { void sendDraftInline(); }}
                style={[styles.draftBtn, { backgroundColor: ctx.emerald.base, opacity: sendingDraft ? 0.6 : 1 }]}
              >
                {sendingDraft ? <ActivityIndicator size="small" color="#FFFFFF" /> : <AppIcon name="send" size={18} color="#FFFFFF" />}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'খসড়া বাদ দিন' : 'Discard draft'}
                disabled={sendingDraft}
                hitSlop={6}
                onPress={() => { void discardDraftInline(); }}
                style={[styles.draftBtn, { backgroundColor: 'transparent', borderWidth: 1, borderColor: ctx.danger.border, opacity: sendingDraft ? 0.6 : 1 }]}
              >
                <AppIcon name="close" size={18} color={ctx.danger.hi} />
              </Pressable>
            </View>
          ) : null}
        </LinearGradient>
      </Pressable>
    </ReanimatedSwipeable>
  );
});

const styles = StyleSheet.create({
  row: { gap: 6, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 18, borderWidth: 1, minHeight: 72 },
  pressed: { opacity: 0.92, transform: [{ scale: 0.99 }] },
  finish: { width: 80, marginLeft: 6, borderRadius: 18, backgroundColor: '#10B981', alignItems: 'center', justifyContent: 'center', gap: 2 },
  finishText: { color: '#FFFFFF', fontSize: 12, fontFamily: fonts.bold },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  avatarBadge: { position: 'absolute', right: -3, bottom: -3, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, overflow: 'hidden' },
  main: { flex: 1, minWidth: 0, gap: 2 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, fontFamily: fonts.displayBold },
  rightMeta: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  when: { fontSize: 10.5, fontFamily: fonts.medium },
  subRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5, marginTop: 4 },
  source: { fontSize: 10.5, lineHeight: 15, fontFamily: fonts.medium, marginTop: 3 },
  preview: { fontSize: 11.5, lineHeight: 17, fontFamily: fonts.medium },
  draftBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 6, borderTopWidth: 1 },
  draftPreview: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 18, fontFamily: fonts.medium },
  draftBtn: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
