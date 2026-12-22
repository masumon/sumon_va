/**
 * "সহকারী কতটা ঠিক" — আস্থার সিঁড়ি (রোডম্যাপ ধাপ ২, ২০২৬-১২-১৬; নতুন সাজ ২০২৬-১২-১৮)।
 * গত ৭ দিনে সহকারীর তৈরি উত্তর আপনি কতবার না বদলে পাঠিয়েছেন — একটা বড় বৃত্তে, মানুষের ধরন অনুযায়ী দাগে।
 * যে ধরনে প্রমাণ যথেষ্ট (অন্তত ১০টা সিদ্ধান্ত, ৯৫% না বদলে), শুধু সেখানেই এক চাপে "নিজে উত্তর" চালু করা যায়।
 * নিচে "কী শিখল" — ভুল শেখা হলে "ভুলে যান" (মোছে না, আর ব্যবহার হয় না)।
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon, type IconName } from '../src/ui/AppIcon';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { useKit } from '../src/ui/AppKit';
import { SvgCircleRing } from '../src/ui/nocturne/NocturneCharts';
import { va, errTone, type TrustRow } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { Pill, RoundIcon, Section, useKitColors } from '../src/va/ui/Kit';
import { num } from '../src/va/bd';
import { fonts } from '../src/theme';

export default function TrustScreen() {
  const { bn } = useKit();
  const k = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const rep = useLoad(() => va.trust(7), 'trust-7');
  const learned = useLoad(() => va.learned(), 'learned');
  const [ask, setAsk] = useState<TrustRow | null>(null);
  const [busy, setBusy] = useState(false);
  const d = rep.data;
  // Owner audit 2026-12-22: "৭টি অপেক্ষায়" here but 1 in the inbox — use the inbox's own live count.
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const waitingNow = ov.data?.drafts ?? d?.overall.waiting ?? 0;
  const pct = (p: number | null) => (p === null ? '—' : `${num(p, true)}%`);

  const start = async (row: TrustRow) => {
    setBusy(true);
    try {
      await va.trustStart(row.category);
      showSnackbar(bn ? `চালু — শুধু “${row.label_bn}” ধরনে সহকারী নিজে উত্তর দেবে` : 'On for this kind only', 'success');
      await rep.reload();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  const forget = async (contactId: string, id: string) => {
    try {
      await va.forgetExample(contactId, id);
      showSnackbar(bn ? 'ভুলে যাওয়া হয়েছে — আর ব্যবহার হবে না' : 'Forgotten', 'success');
      await learned.reload();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    }
  };

  const stat = (icon: IconName, value: number, label: string, color: string) => (
    <View key={label} style={{ flex: 1, alignItems: 'center', gap: 3, paddingVertical: 9, borderRadius: 14, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.soft }}>
      <AppIcon name={icon} size={18} color={color} />
      <Text style={{ fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold, color: k.pal.textPrimary }}>{num(value, bn)}</Text>
      <Text numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 14, fontFamily: fonts.semibold, color: k.pal.textMuted }}>{label}</Text>
    </View>
  );
  const items = (learned.data ?? []).filter((x) => x.status !== 'forgotten');

  return (
    <Page title={bn ? 'সহকারী কতটা ঠিক' : 'How right it is'} subtitle={bn ? 'গত ৭ দিনের হিসাব' : 'Last 7 days'}
      onRefresh={() => { void rep.reload(); void learned.reload(); }} refreshing={rep.loading && !!rep.data}>
      <Status loading={rep.loading && !rep.data} error={rep.data ? null : rep.error} onRetry={rep.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {d ? (
        <Section tone="emerald">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <SvgCircleRing pct={d.overall.as_is_pct ?? 0} size={92} color={k.accent} label={pct(d.overall.as_is_pct)} />
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ fontSize: 15, lineHeight: 21, fontFamily: fonts.displayBold, color: k.pal.textPrimary }}>{bn ? 'না বদলে পাঠানো' : 'Sent unchanged'}</Text>
              <Text style={{ fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textSecondary }}>
                {bn ? `আপনি ${num(d.overall.decided, true)}টি তৈরি উত্তর দেখেছেন।` : `${d.overall.decided} replies checked.`}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: d.assistant_on && d.mode === 'auto' ? k.ctx.emerald.base : k.ctx.gold.base }} />
                <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, fontFamily: fonts.semibold, color: k.pal.textMuted }}>
                  {d.assistant_on && d.mode === 'auto' ? (bn ? 'চালু — শুধু “চালু” ধরনে নিজে উত্তর' : 'On for ready kinds') : (bn ? 'সব উত্তর আপনার দেখার অপেক্ষায়' : 'Everything waits for you')}
                </Text>
              </View>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {stat('check-all', d.overall.as_is, bn ? 'না বদলে' : 'As is', k.accent)}
            {stat('pencil-outline', d.overall.edited, bn ? 'বদলে' : 'Edited', k.gold)}
            {stat('close-circle-outline', d.overall.rejected, bn ? 'বাতিল' : 'Dropped', k.danger)}
            {stat('robot-outline', d.overall.auto, bn ? 'নিজে গেছে' : 'Auto', k.accent)}
          </View>
          <Pill tone="soft" icon="message-reply-text-outline" label={bn ? `অপেক্ষায় ${num(waitingNow, true)}টি — দেখুন` : `${waitingNow} waiting — open`} onPress={() => router.push({ pathname: '/inbox', params: { view: 'drafts' } } as never)} />
        </Section>
      ) : null}

      {d ? (
        <Section icon="account-group-outline" title={bn ? 'মানুষের ধরন অনুযায়ী' : 'By kind of person'} hint={bn ? `কোনো ধরনে নিজে উত্তর চালু করা যায় যখন অন্তত ${num(d.min_decided, true)}টি দেখেছেন আর ${num(d.ready_pct, true)}% না বদলে গেছে।` : `Needs ${d.min_decided} checked and ${d.ready_pct}% unchanged.`}>
          {d.by_category.length === 0 ? <Text style={{ fontSize: 13, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? 'গত ৭ দিনে সহকারীর কোনো তৈরি উত্তর নেই।' : 'No prepared replies in the last 7 days.'}</Text> : null}
          {d.by_category.map((r) => {
            const need = Math.max(0, d.min_decided - r.decided);
            const p = r.as_is_pct ?? 0;
            const barColor = r.auto_on || r.ready ? k.ctx.emerald.base : p >= 70 ? k.ctx.gold.base : k.ctx.danger.base;
            return (
              <Pressable key={r.category} accessibilityRole="button" accessibilityLabel={`${r.label_bn} ${pct(r.as_is_pct)}`} onPress={() => router.push({ pathname: '/inbox', params: { view: r.category } } as never)} style={({ pressed }) => [{ gap: 6, paddingVertical: 8, borderTopWidth: 1, borderTopColor: k.pal.glassBorder }, pressed && { opacity: 0.75 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, fontFamily: fonts.bold, color: k.pal.textPrimary }}>{r.label_bn}</Text>
                  <AppIcon name={r.auto_on ? 'robot-happy-outline' : r.ready ? 'check-decagram-outline' : 'file-document-edit-outline'} size={17} color={r.auto_on || r.ready ? k.accent : k.pal.textMuted} />
                  <Text style={{ fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold, color: k.pal.textPrimary }}>{pct(r.as_is_pct)}</Text>
                </View>
                <View style={{ height: 7, borderRadius: 4, backgroundColor: k.soft, overflow: 'hidden' }}>
                  <View style={{ width: `${Math.max(2, Math.min(100, p))}%`, height: 7, borderRadius: 4, backgroundColor: barColor }} />
                </View>
                <Text style={{ fontSize: 11.5, lineHeight: 17, fontFamily: fonts.medium, color: k.pal.textMuted }}>
                  {r.auto_on ? (bn ? 'নিজে উত্তর চালু · ' : 'Auto on · ') : r.ready ? (bn ? 'চালু করার জন্য প্রস্তুত · ' : 'Ready · ') : ''}
                  {bn ? `দেখেছেন ${num(r.decided, true)} · বদলে ${num(r.edited, true)} · বাতিল ${num(r.rejected, true)}${!r.ready && need > 0 ? ` · আরও ${num(need, true)}টি দেখলে বোঝা যাবে` : ''}` : `${r.decided} checked`}
                </Text>
                {r.ready && !r.auto_on ? (
                  <Pill tone="primary" icon="robot-outline" label={bn ? 'এই ধরনে নিজে উত্তর চালু করুন' : 'Turn on for this kind'} disabled={busy} onPress={() => setAsk(r)} />
                ) : null}
              </Pressable>
            );
          })}
        </Section>
      ) : null}

      <Section icon="school-outline" title={bn ? 'সহকারী কী শিখেছে' : 'What it learned'} hint={bn ? 'আপনার অনুমোদন, সংশোধন আর 👍/👎 থেকে। ভুল শেখা হলে 🗑 চাপুন।' : 'From your approvals, edits and 👍/👎.'}>
        {items.slice(0, 30).map((x) => (
          <View key={`${x.contact_id}-${x.id}`} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingTop: 9, borderTopWidth: 1, borderTopColor: k.pal.glassBorder }}>
            <AppIcon name={x.status === 'rejected' ? 'thumb-down-outline' : 'thumb-up-outline'} size={17} color={x.status === 'rejected' ? k.danger : k.accent} />
            <Pressable accessibilityRole="button" accessibilityLabel={x.name} onPress={() => router.push({ pathname: '/contact', params: { id: x.contact_id } } as never)} style={({ pressed }) => [{ flex: 1, minWidth: 0, gap: 2 }, pressed && { opacity: 0.75 }]}>
              <Text style={{ fontSize: 13.5, lineHeight: 19, fontFamily: fonts.bold, color: k.pal.textPrimary }}>
                {x.name}<Text style={{ fontFamily: fonts.medium, color: k.pal.textMuted }}>{x.status === 'rejected' ? (bn ? ' · এভাবে লিখবে না' : ' · avoid') : (bn ? ' · এভাবে লিখবে' : ' · good')}</Text>
              </Text>
              {x.private ? <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? '🔒 গোপন চ্যাট — লেখা দেখানো হয় না' : 'Private chat'}</Text> : (
                <>
                  <Text numberOfLines={2} style={{ fontSize: 12, lineHeight: 18, fontFamily: fonts.medium, color: k.pal.textSecondary }}>{bn ? 'তিনি: ' : 'They: '}{x.input}</Text>
                  <Text numberOfLines={3} style={{ fontSize: 12, lineHeight: 18, fontFamily: fonts.medium, color: k.pal.textPrimary }}>{bn ? 'উত্তর: ' : 'Reply: '}{x.output}</Text>
                </>
              )}
            </Pressable>
            <RoundIcon icon="trash-can-outline" tone="danger" size={38} accessibilityLabel={bn ? 'ভুলে যান' : 'Forget'} onPress={() => void forget(x.contact_id, x.id)} />
          </View>
        ))}
        {learned.data && items.length === 0 ? <Text style={{ fontSize: 13, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? 'এখনো কিছু শেখা হয়নি।' : 'Nothing learned yet.'}</Text> : null}
      </Section>

      <AppConfirmDialog visible={!!ask} icon="robot-outline"
        title={bn ? `“${ask?.label_bn ?? ''}” ধরনে নিজে উত্তর চালু করবেন?` : 'Turn on automatic replies?'}
        description={bn ? 'সহকারী নিজে উত্তর দেবে শুধু এই ধরনের (আর আগে থেকে প্রমাণিত) মানুষকে। বাকি সবার উত্তর আপনার দেখার অপেক্ষায় থাকবে। প্রতি রাতে Telegram-এ জানাবে কাকে কী পাঠাল। যেকোনো সময় বন্ধ করা যায়।' : 'Only this kind of person gets automatic replies.'}
        confirmLabel={bn ? 'চালু করুন' : 'Turn on'} cancelLabel={bn ? 'না' : 'No'}
        onCancel={() => setAsk(null)}
        onConfirm={() => { const r = ask; setAsk(null); if (r) void start(r); }} />
    </Page>
  );
}
