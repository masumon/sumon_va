/**
 * "সহকারী কতটা ঠিক" — আস্থার সিঁড়ি (রোডম্যাপ ধাপ ২, ২০২৬-১২-১৬)।
 * গত ৭ দিনে সহকারীর খসড়া আপনি কতবার না বদলে পাঠিয়েছেন — মানুষের ধরন অনুযায়ী। যে ধরনে প্রমাণ যথেষ্ট (অন্তত ১০টা
 * সিদ্ধান্ত, ৯৫% না বদলে), শুধু সেখানেই এক চাপে "নিজে উত্তর" চালু করা যায়; বাকি সব খসড়াই থাকে।
 * নিচে "কী শিখল" — ভুল শেখা হলে "ভুলে যান" (মোছে না, আর ব্যবহার হয় না)।
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { Card, useKit } from '../src/ui/AppKit';
import { va, errTone, type TrustRow } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';

export default function TrustScreen() {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const rep = useLoad(() => va.trust(7), 'trust-7');
  const learned = useLoad(() => va.learned(), 'learned');
  const [ask, setAsk] = useState<TrustRow | null>(null);
  const [busy, setBusy] = useState(false);
  const d = rep.data;
  const pct = (p: number | null) => (p === null ? '—' : `${num(p, true)}%`);

  const start = async (row: TrustRow) => {
    setBusy(true);
    try {
      await va.trustStart(row.category);
      showSnackbar(bn ? `সহকারী চালু — শুধু “${row.label_bn}” ধরনে নিজে উত্তর দেবে` : 'Assistant on for this kind only', 'success');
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

  return (
    <Page title={bn ? 'সহকারী কতটা ঠিক' : 'How right is the assistant'} subtitle={bn ? 'গত ৭ দিনের হিসাব' : 'Last 7 days'} back={bn ? 'আরও' : 'More'}
      onRefresh={() => { void rep.reload(); void learned.reload(); }} refreshing={rep.loading && !!rep.data}>
      <Status loading={rep.loading && !rep.data} error={rep.data ? null : rep.error} onRetry={rep.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {d ? (
        <Card icon="shield-check-outline" title={bn ? 'মোট হিসাব' : 'Overall'} onPress={() => router.push({ pathname: '/inbox', params: { view: 'drafts' } } as never)}>
          <Text style={{ fontSize: 28, fontWeight: '800', color: colors.textPrimary }}>{pct(d.overall.as_is_pct)}</Text>
          <Text style={{ color: colors.textSecondary }}>
            {bn
              ? `আপনি দেখেছেন ${num(d.overall.decided, true)}টি খসড়া: না বদলে পাঠিয়েছেন ${num(d.overall.as_is, true)}, বদলে ${num(d.overall.edited, true)}, বাতিল ${num(d.overall.rejected, true)}। নিজে গেছে ${num(d.overall.auto, true)}, অপেক্ষায় ${num(d.overall.waiting, true)}।`
              : `${d.overall.decided} decided: ${d.overall.as_is} unchanged, ${d.overall.edited} edited, ${d.overall.rejected} rejected.`}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 12.5, marginTop: 6 }}>
            {d.assistant_on && d.mode === 'auto'
              ? (bn ? 'সহকারী এখন চালু — শুধু “চালু” লেখা ধরনে নিজে উত্তর দেয়।' : 'Assistant is on.')
              : (bn ? 'সহকারী এখন বন্ধ — সব উত্তর খসড়া হয়ে আপনার অপেক্ষায় থাকে।' : 'Assistant is off — everything stays a draft.')}
          </Text>
        </Card>
      ) : null}

      {d ? (
        <Card icon="account-group-outline" title={bn ? 'মানুষের ধরন অনুযায়ী' : 'By kind of person'}>
          <Text style={{ color: colors.textMuted, fontSize: 12.5 }}>
            {bn ? `কোনো ধরনে নিজে উত্তর চালু করা যায় যখন অন্তত ${num(d.min_decided, true)}টি খসড়া দেখেছেন আর ${num(d.ready_pct, true)}% না বদলে গেছে।` : ''}
          </Text>
          {d.by_category.length === 0 ? <Text style={{ color: colors.textSecondary, marginTop: 6 }}>{bn ? 'গত ৭ দিনে সহকারীর কোনো খসড়া নেই।' : 'No drafts in the last 7 days.'}</Text> : null}
          {d.by_category.map((r) => {
            const need = Math.max(0, d.min_decided - r.decided);
            return (
              <Pressable key={r.category} accessibilityRole="button" accessibilityLabel={r.label_bn} onPress={() => router.push({ pathname: '/inbox', params: { view: r.category } } as never)} style={({ pressed }) => [{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 }, pressed && { opacity: 0.7 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{r.label_bn}</Text>
                  <Text style={{ color: colors.textSecondary }}>{pct(r.as_is_pct)}</Text>
                  {r.auto_on ? <AppBadge tone="success" label={bn ? 'নিজে উত্তর চালু' : 'Auto on'} />
                    : r.ready ? <AppBadge tone="primary" label={bn ? 'প্রস্তুত' : 'Ready'} />
                      : <AppBadge tone="neutral" label={bn ? 'শুধু খসড়া' : 'Drafts only'} />}
                </View>
                <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
                  {bn ? `দেখেছেন ${num(r.decided, true)} · না বদলে ${num(r.as_is, true)} · বদলে ${num(r.edited, true)} · বাতিল ${num(r.rejected, true)}${!r.ready && need > 0 ? ` · আরও ${num(need, true)}টি দেখলে বোঝা যাবে` : ''}` : ''}
                </Text>
                {r.ready && !r.auto_on ? (
                  <View style={{ alignSelf: 'flex-start' }}>
                    <AppButton icon="robot-outline" label={bn ? 'এই ধরনে নিজে উত্তর চালু করুন' : 'Turn on for this kind'} disabled={busy} onPress={() => setAsk(r)} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </Card>
      ) : null}

      <Card icon="school-outline" title={bn ? 'সহকারী কী শিখেছে' : 'What it learned'}>
        <Text style={{ color: colors.textMuted, fontSize: 12.5 }}>{bn ? 'আপনার অনুমোদন, সংশোধন আর 👍/👎 থেকে। ভুল শেখা হলে “ভুলে যান” চাপুন।' : ''}</Text>
        {(learned.data ?? []).filter((x) => x.status !== 'forgotten').slice(0, 30).map((x) => (
          <Pressable key={`${x.contact_id}-${x.id}`} accessibilityRole="button" accessibilityLabel={x.name} onPress={() => router.push({ pathname: '/contact', params: { id: x.contact_id } } as never)} style={({ pressed }) => [{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, gap: 2 }, pressed && { opacity: 0.7 }]}>
            <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
              {x.name}{x.status === 'rejected' ? (bn ? ' · এভাবে লিখবে না' : ' · avoid') : (bn ? ' · এভাবে লিখবে' : ' · good')}
            </Text>
            {x.private ? <Text style={{ color: colors.textMuted, fontSize: 12.5 }}>{bn ? 'গোপন চ্যাট — লেখা দেখানো হয় না' : 'Private chat'}</Text> : (
              <>
                <Text style={{ color: colors.textSecondary, fontSize: 12.5 }}>{bn ? 'তিনি: ' : 'They: '}{x.input}</Text>
                <Text style={{ color: colors.textPrimary, fontSize: 12.5 }}>{bn ? 'উত্তর: ' : 'Reply: '}{x.output}</Text>
              </>
            )}
            <View style={{ alignSelf: 'flex-start', marginTop: 4 }}>
              <AppButton variant="secondary" label={bn ? 'ভুলে যান' : 'Forget'} onPress={() => void forget(x.contact_id, x.id)} />
            </View>
          </Pressable>
        ))}
        {learned.data && learned.data.filter((x) => x.status !== 'forgotten').length === 0 ? <Text style={{ color: colors.textSecondary }}>{bn ? 'এখনো কিছু শেখা হয়নি।' : 'Nothing learned yet.'}</Text> : null}
      </Card>

      <AppConfirmDialog visible={!!ask} icon="robot-outline"
        title={bn ? `“${ask?.label_bn ?? ''}” ধরনে নিজে উত্তর চালু করবেন?` : 'Turn on automatic replies?'}
        description={bn ? 'সহকারী চালু হবে, কিন্তু নিজে উত্তর দেবে শুধু এই ধরনের (আর আগে থেকে প্রমাণিত) মানুষকে। বাকি সবার জন্য খসড়াই থাকবে। প্রতি রাতে টেলিগ্রামে জানাবে কাকে কী পাঠাল। যেকোনো সময় বন্ধ করা যায়।' : ''}
        confirmLabel={bn ? 'চালু করুন' : 'Turn on'} cancelLabel={bn ? 'না' : 'No'}
        onCancel={() => setAsk(null)}
        onConfirm={() => { const r = ask; setAsk(null); if (r) void start(r); }} />
    </Page>
  );
}
