import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useAppFeedback } from '../ui/AppFeedback';
import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshRelativeDate, formatBangladeshTime } from '../i18n/date-time';
import type { ThemeColors } from '../theme';
import { va, errTone, type Contact } from './api';
import { useShell } from './shell';
import { localizeMediaText } from './mediaText';
import { BrandLogo, brandFor } from './BrandLogo';
import { displayName, initialOf } from './labels';
import { sourceLabel } from './modules';
import { fillOwner } from './bd';

/**
 * UX demo 2026-12-16 ("আপনার সিদ্ধান্ত লাগবে"): one big card per person who needs the owner.
 * Who + which app + when, one line of what they want, the assistant's ready reply, and
 * three large buttons — পাঠান / বদলান (opens the chat) / ✕ (drop the draft). With no draft
 * the card offers "উত্তর দিন" (open chat) and "শেষ" (mark done) instead.
 */
export const DecisionCard = memo(function DecisionCard({ contact, onOpen, onChanged }: { contact: Contact; onOpen: (c: Contact) => void; onChanged?: () => void }) {
  const { colors, language } = useAppPreferences();
  const bn = language === 'bn';
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { showSnackbar } = useAppFeedback();
  const refreshAll = useShell((st) => st.refresh);
  const [busy, setBusy] = useState(false);
  const name = displayName(contact);
  const urgent = contact.priority === 1;
  const when = contact.ago || (contact.last_message_at
    ? (formatBangladeshRelativeDate(contact.last_message_at, language) === (bn ? 'আজ' : 'Today')
      ? formatBangladeshTime(contact.last_message_at, language)
      : formatBangladeshRelativeDate(contact.last_message_at, language))
    : '');
  const app = contact.source_label || sourceLabel(contact.phone, contact.channel, bn);
  const need = localizeMediaText(contact.need || contact.summary || contact.purpose || contact.preview, bn).replace(/\n+/g, ' · ')
    || (bn ? 'নতুন কিছু এসেছে — খুলে দেখুন' : 'Something new — open to see');
  const draft = contact.draft_id && contact.draft_body ? fillOwner(contact.draft_body, null, { bn }) : '';
  // The list sends only the first 160 letters of a reply; the whole reply is what goes out.
  const draftCut = (contact.draft_body?.length ?? 0) >= 160;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); refreshAll(); onChanged?.(); showSnackbar(ok, 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${app}. ${need}`}
      onPress={() => onOpen(contact)}
      style={({ pressed }) => [s.card, urgent && s.urgent, pressed && { opacity: 0.94 }]}
    >
      <View style={s.who}>
        <View style={s.avatar}>
          <Text style={s.avatarText}>{initialOf(name)}</Text>
          <View style={s.badge}><BrandLogo brand={brandFor(contact.channel, contact.phone)} size={16} /></View>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text numberOfLines={1} style={[s.name, { flex: 1, minWidth: 0 }]}>{name}</Text>
            {when ? <Text style={s.when}>{when}</Text> : null}
          </View>
          <Text numberOfLines={1} style={s.sub}>{app}</Text>
        </View>
        {urgent ? <View style={s.chip}><Text style={s.chipText}>{bn ? 'জরুরি' : 'Urgent'}</Text></View> : null}
      </View>
      {/* With no summary yet the list's preview can be the ready reply itself — never show the same words twice. */}
      {draft && need.trim() === draft.trim() ? null : <Text numberOfLines={3} style={s.need}>{need}</Text>}
      {draft ? (
        <View style={s.draft}>
          <Text style={s.draftLabel}>{bn ? 'সহকারী লিখে রেখেছে:' : 'Ready reply:'}</Text>
          <Text numberOfLines={4} style={s.draftText}>{draftCut ? `${draft.trimEnd()}…` : draft}</Text>
          {draftCut ? <Text style={s.draftMore}>{bn ? 'পুরোটা দেখতে “বদলান” চাপুন' : 'Tap Edit to see all of it'}</Text> : null}
        </View>
      ) : null}
      <View style={s.acts}>
        {draft ? (
          <>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void act(() => va.approve(contact.draft_id!), bn ? `${name}-কে পাঠানো হয়েছে` : `Sent to ${name}`)}
              style={({ pressed }) => [s.btn, s.primary, (busy || pressed) && { opacity: 0.7 }]}>
              <AppIcon name="send" size={18} color={colors.onPrimary} />
              <Text style={[s.btnText, { color: colors.onPrimary }]}>{busy ? (bn ? 'পাঠাচ্ছি…' : 'Sending…') : (bn ? 'পাঠান' : 'Send')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => onOpen(contact)} style={({ pressed }) => [s.btn, s.secondary, pressed && { opacity: 0.7 }]}>
              <AppIcon name="pencil-outline" size={18} color={colors.primary} />
              <Text style={[s.btnText, { color: colors.primary }]}>{bn ? 'বদলান' : 'Edit'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'খসড়া বাদ দিন' : 'Discard draft'} disabled={busy}
              onPress={() => void act(() => va.discard(contact.draft_id!), bn ? 'খসড়া বাদ দেওয়া হয়েছে' : 'Draft discarded')}
              style={({ pressed }) => [s.btn, s.quiet, pressed && { opacity: 0.7 }]}>
              <AppIcon name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </>
        ) : (
          <>
            <Pressable accessibilityRole="button" onPress={() => onOpen(contact)} style={({ pressed }) => [s.btn, s.primary, pressed && { opacity: 0.7 }]}>
              <AppIcon name="message-reply-text-outline" size={18} color={colors.onPrimary} />
              <Text style={[s.btnText, { color: colors.onPrimary }]}>{bn ? 'উত্তর দিন' : 'Reply'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy}
              onPress={() => void act(() => va.patchContact(contact.id, { state: 'done' }), bn ? 'শেষ হিসেবে রাখা হয়েছে' : 'Marked done')}
              style={({ pressed }) => [s.btn, s.secondary, (busy || pressed) && { opacity: 0.7 }]}>
              <AppIcon name="check" size={18} color={colors.primary} />
              <Text style={[s.btnText, { color: colors.primary }]}>{bn ? 'শেষ' : 'Done'}</Text>
            </Pressable>
          </>
        )}
      </View>
    </Pressable>
  );
});

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  card: { backgroundColor: c.surface, borderRadius: 22, padding: 16, gap: 10, borderWidth: 1, borderColor: c.border },
  urgent: { borderColor: c.danger, borderWidth: 2 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: c.primaryTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '800', color: c.primary },
  badge: { position: 'absolute', right: -3, bottom: -3, width: 20, height: 20, borderRadius: 10, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  name: { fontSize: 17, fontWeight: '800', color: c.textPrimary },
  sub: { fontSize: 13.5, color: c.textMuted, marginTop: 1 },
  when: { fontSize: 13, color: c.textMuted, flexShrink: 0 },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: c.danger },
  chipText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  need: { fontSize: 16, lineHeight: 24, color: c.textPrimary },
  draft: { backgroundColor: c.primaryTint, borderRadius: 14, padding: 12, borderLeftWidth: 4, borderLeftColor: c.primary },
  draftLabel: { fontSize: 13, fontWeight: '800', color: c.primary, marginBottom: 3 },
  draftText: { fontSize: 15.5, lineHeight: 23, color: c.textPrimary },
  draftMore: { fontSize: 12.5, color: c.textSecondary, marginTop: 4 },
  acts: { flexDirection: 'row', gap: 8 },
  btn: { flex: 1, minHeight: 52, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  primary: { backgroundColor: c.primary },
  secondary: { backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.primary },
  quiet: { flex: 0, width: 56, backgroundColor: c.surfaceMuted },
  btnText: { fontSize: 16, fontWeight: '800' },
});
