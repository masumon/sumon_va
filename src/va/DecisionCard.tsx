import { memo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { useAppFeedback } from '../ui/AppFeedback';
import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshRelativeDate, formatBangladeshTime } from '../i18n/date-time';
import { fonts } from '../theme';
import { ContextBadge, GlassCard, NocturneButton, NocturneAvatar, useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { va, errTone, type Contact } from './api';
import { useShell } from './shell';
import { localizeMediaText } from './mediaText';
import { BrandLogo, brandFor } from './BrandLogo';
import { displayName, initialOf } from './labels';
import { sourceLabel } from './modules';
import { fillOwner } from './bd';

/**
 * SUMONIX AI (Nocturne) — "মালিকের অনুমোদন তালিকা" card, 1:1 with the HTML approval card.
 * Family = ocean card, urgent (P1) = danger card, everyone else = gold card.
 * Same real actions as before: send the ready reply (approve), edit (open chat), drop the draft;
 * with no draft: reply (open chat) or mark done.
 */
export const DecisionCard = memo(function DecisionCard({ contact, onOpen, onChanged }: { contact: Contact; onOpen: (c: Contact) => void; onChanged?: () => void }) {
  const { language } = useAppPreferences();
  const { pal, ctx } = useNocturnePalette();
  const bn = language === 'bn';
  const { showSnackbar } = useAppFeedback();
  const refreshAll = useShell((st) => st.refresh);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const name = displayName(contact);
  const urgent = contact.priority === 1;
  const tone = urgent ? 'danger' : contact.is_family ? 'ocean' : 'gold';
  const when = contact.ago || (contact.last_message_at
    ? (formatBangladeshRelativeDate(contact.last_message_at, language) === (bn ? 'আজ' : 'Today')
      ? formatBangladeshTime(contact.last_message_at, language)
      : formatBangladeshRelativeDate(contact.last_message_at, language))
    : '');
  const app = contact.source_label || sourceLabel(contact.phone, contact.channel, bn);
  const need = localizeMediaText(contact.need || contact.summary || contact.purpose || contact.preview, bn).replace(/\n+/g, ' · ')
    || (bn ? 'নতুন কিছু এসেছে — খুলে দেখুন' : 'Something new — open to see');
  const draft = contact.draft_id && contact.draft_body ? fillOwner(contact.draft_body, null, { bn }) : '';
  const draftLong = draft.length > 110;
  const prio = urgent ? (bn ? 'জরুরি' : 'Urgent') : contact.is_family ? (bn ? 'পরিবার' : 'Family') : (bn ? 'অনুমোদন' : 'Approval');

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); refreshAll(); onChanged?.(); showSnackbar(ok, 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  return (
    <GlassCard tone={tone} onPress={() => onOpen(contact)} accessibilityLabel={`${name}, ${app}. ${need}`} style={s.card}>
      <View style={s.metaRow}>
        <ContextBadge tone={urgent ? 'danger' : contact.is_family ? 'ocean' : 'gold'} label={`${prio} • ${name}`} />
        {when ? <Text style={[s.when, { color: pal.textMuted }]}>{when}</Text> : null}
      </View>
      <View style={s.who}>
        <View>
          <NocturneAvatar initials={initialOf(name)} size={38} />
          <View style={[s.brand, { backgroundColor: pal.bgCanvas1 }]}><BrandLogo brand={brandFor(contact.channel, contact.phone)} size={14} /></View>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={2} style={[s.title, { color: pal.textPrimary }]}>{draft && need.trim() === draft.trim() ? name : need}</Text>
          <Text numberOfLines={1} style={[s.sub, { color: pal.textMuted }]}>{app}</Text>
        </View>
      </View>
      {draft ? (
        <View style={[s.draft, { borderLeftColor: ctx.emerald.base }]}>
          <View style={s.metaRow}>
            <Text style={[s.draftLabel, { color: ctx.emerald.hi }]}>{bn ? 'সহকারী লিখে রেখেছে' : 'Ready reply'}</Text>
            {draftLong ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                hitSlop={8}
                onPress={() => setExpanded((v) => !v)}
              >
                <Text style={[s.draftToggle, { color: pal.textSecondary }]}>
                  {expanded ? (bn ? 'ছোট করুন ▴' : 'Less ▴') : (bn ? 'পুরোটা ▾' : 'More ▾')}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <Text numberOfLines={expanded ? undefined : 2} style={[s.draftText, { color: pal.textSecondary }]}>{draft}</Text>
        </View>
      ) : null}
      <View style={s.acts}>
        {draft ? (
          <>
            <NocturneButton size="sm" variant="primary" style={{ flex: 1 }} disabled={busy}
              label={busy ? (bn ? 'পাঠাচ্ছি…' : 'Sending…') : (bn ? 'অনুমোদন দিন' : 'Approve')}
              onPress={() => void act(() => va.approve(contact.draft_id!), bn ? `${name}-কে পাঠানো হয়েছে` : `Sent to ${name}`)} />
            <NocturneButton size="sm" variant="secondary" disabled={busy} label={bn ? 'বদলান' : 'Edit'} onPress={() => onOpen(contact)} />
            <NocturneButton size="sm" variant="danger" disabled={busy} label={bn ? 'বাতিল' : 'Drop'}
              onPress={() => void act(() => va.discard(contact.draft_id!), bn ? 'খসড়া বাদ দেওয়া হয়েছে' : 'Draft discarded')} />
          </>
        ) : (
          <>
            <NocturneButton size="sm" variant="primary" style={{ flex: 1 }} label={bn ? 'উত্তর দিন' : 'Reply'} onPress={() => onOpen(contact)} />
            <NocturneButton size="sm" variant="secondary" disabled={busy} label={bn ? 'শেষ' : 'Done'}
              onPress={() => void act(() => va.patchContact(contact.id, { state: 'done' }), bn ? 'শেষ হিসেবে রাখা হয়েছে' : 'Marked done')} />
          </>
        )}
      </View>
    </GlassCard>
  );
});

const s = StyleSheet.create({
  card: { paddingVertical: 10, paddingHorizontal: 11, gap: 6 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  when: { fontSize: 11, fontFamily: fonts.medium },
  who: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brand: { position: 'absolute', right: -3, bottom: -3, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  title: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold },
  sub: { fontSize: 11, lineHeight: 15, fontFamily: fonts.medium, marginTop: 1 },
  draft: { backgroundColor: 'rgba(16, 185, 129, 0.09)', borderRadius: 11, paddingVertical: 7, paddingHorizontal: 9, borderLeftWidth: 3, gap: 2 },
  draftLabel: { fontSize: 11, fontFamily: fonts.bold, color: '#34D399' },
  draftToggle: { fontSize: 11, fontFamily: fonts.bold },
  draftText: { fontSize: 12.5, lineHeight: 18.5, fontFamily: fonts.medium },
  acts: { flexDirection: 'row', gap: 6, marginTop: 1 },
});
