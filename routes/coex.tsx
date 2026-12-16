import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, EmptyNote, Field, Stat, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { border, spacing, typography } from '../src/theme';
import { errTone, va, type PaymentRecord, type QuickCatalogItem } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Hero, HeroStat } from '../src/va/Hero';
import { InfoHint } from '../src/va/InfoHint';
import { Page, Status } from '../src/va/Page';
import { SegmentedTabs } from '../src/va/SegmentedTabs';

type BizTab = 'shop' | 'pay';
type PayMethod = 'বিকাশ' | 'নগদ' | 'রকেট' | 'ব্যাংক';
const PAY_METHODS: readonly PayMethod[] = ['বিকাশ', 'নগদ', 'রকেট', 'ব্যাংক'];

function paymentBadge(state: string, bn: boolean): { label: string; tone: 'primary' | 'success' | 'warning' | 'danger' | 'neutral' } {
  if (state === 'VERIFIED') return { label: bn ? 'নিশ্চিত ✓' : 'Checked ✓', tone: 'success' };
  if (state === 'CUSTOMER_CONFIRMED') return { label: bn ? 'গ্রাহক হ্যাঁ বলেছেন' : 'Customer confirmed', tone: 'primary' };
  if (state === 'CUSTOMER_DENIED') return { label: bn ? 'গ্রাহক না বলেছেন' : 'Customer denied', tone: 'danger' };
  if (state === 'CANCELLED') return { label: bn ? 'বাতিল' : 'Cancelled', tone: 'neutral' };
  if (state === 'WAITING_FOR_REPLY' || state === 'CONFIRMATION_SENT') return { label: bn ? 'উত্তরের অপেক্ষায়' : 'Waiting reply', tone: 'warning' };
  if (state === 'CONTACT_AMBIGUOUS') return { label: bn ? 'একাধিক নাম মিলেছে' : 'Multiple matches', tone: 'warning' };
  if (state === 'CONTACT_NOT_FOUND') return { label: bn ? 'নম্বর পাওয়া যায়নি' : 'Not found', tone: 'danger' };
  return { label: bn ? 'অনুমোদনের অপেক্ষায়' : 'Needs approval', tone: 'warning' };
}

/**
 * Clean 2-tab Business Hub ("দোকান ও পেমেন্ট"):
 *   1. ABO Enterprise local store catalog & quick 1-tap price search
 *   2. bKash / Nagad / Rocket / Bank payment verification ledger
 * (WhatsApp Cloud setup lives inside /m/whatsapp; Voice, Teach & Sylheti live inside /rules.)
 */
export default function ShopAndPaymentsScreen() {
  const { bn, colors, language } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [tab, setTab] = useState<BizTab>('shop');
  const [busy, setBusy] = useState(false);

  const [shopQuery, setShopQuery] = useState('');
  const [shopItems, setShopItems] = useState<QuickCatalogItem[] | null>(null);
  const [payTarget, setPayTarget] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PayMethod>('বিকাশ');
  const [payNote, setPayNote] = useState('');

  const status = useLoad(() => va.coexStatus(), 'coex-status', 15000);
  const abo = useLoad(() => va.aboCache(), 'abo-cache', 20000);
  const payments = useLoad(() => va.payments(), 'coex-payments', 15000);
  const quickInit = useLoad(() => va.catalogQuick('', 12), 'coex-quick-init', 30000);

  const n = (v: number) => formatBangladeshNumber(v, language);
  const st = status.data;
  const counts = abo.data?.counts ?? st?.abo_cache?.counts ?? {};
  const catalogRows = shopItems ?? quickInit.data ?? [];

  const reloadAll = () => {
    void status.reload();
    void abo.reload();
    void payments.reload();
    void quickInit.reload();
  };

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      reloadAll();
      showSnackbar(okMsg, 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'কাজটি হয়নি' : 'Action failed'), errTone(e));
    } finally {
      setBusy(false);
    }
  };

  const searchCatalog = async (q: string) => {
    setShopQuery(q);
    try {
      setShopItems(await va.catalogQuick(q.trim(), 20));
    } catch {
      // keep previous list quietly on transient network hiccup
    }
  };

  return (
    <Page
      title={bn ? 'দোকান ও পেমেন্ট' : 'Shop & Payments'}
      back={bn ? 'হোম' : 'Home'}
      onRefresh={reloadAll}
      refreshing={!!st && (status.loading || abo.loading || payments.loading)}
    >
      <Status loading={status.loading && !st} error={st ? null : status.error} onRetry={reloadAll} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />

      {st ? (
        <>
          <Hero
            icon="storefront-outline"
            title={bn ? 'দোকান ও পেমেন্ট' : 'Shop & payments'}
            subtitle={bn ? 'দাম খুঁজুন, পেমেন্ট যাচাই করুন। দোকানের তথ্য ব্যক্তিগত চ্যাটে যাবে না।' : 'Find prices, verify payments. Shop facts never enter personal chats.'}
          >
            <View style={styles.heroStats}>
              <HeroStat value={n(counts.products ?? 0)} label={bn ? 'পণ্য' : 'Products'} onPress={() => setTab('shop')} />
              <HeroStat value={n((counts.services ?? 0) + (counts.combos ?? 0))} label={bn ? 'সেবা ও কম্বো' : 'Services'} onPress={() => setTab('shop')} />
              <HeroStat value={n(st.payments_total ?? 0)} label={bn ? 'পেমেন্ট' : 'Payments'} onPress={() => setTab('pay')} />
            </View>
          </Hero>

          <SegmentedTabs<BizTab>
            value={tab}
            onChange={setTab}
            items={[
              { key: 'shop', label: bn ? 'দোকানের তালিকা' : 'Shop list' },
              { key: 'pay', label: bn ? 'পেমেন্ট যাচাই' : 'Payments' },
            ]}
          />

          {tab === 'shop' ? (
            <>
              <Card icon="store-check-outline" title={bn ? 'পণ্য চালু/বন্ধ ও তালিকা' : 'Products on/off & list'}>
                <View style={styles.statGrid}>
                  <Stat label={bn ? 'পণ্য' : 'Products'} value={n(counts.products ?? 0)} />
                  <Stat label={bn ? 'সেবা' : 'Services'} value={n(counts.services ?? 0)} />
                  <Stat label={bn ? 'কম্বো অফার' : 'Combos'} value={n(counts.combos ?? 0)} />
                  <Stat label={bn ? 'ডেলিভারি এলাকা' : 'Delivery zones'} value={n(counts.delivery_zones ?? 0)} />
                </View>

                <Stat
                  label={bn ? 'সর্বশেষ হালনাগাদ' : 'Last updated'}
                  value={abo.data?.synced_at ? formatBangladeshDateTime(/[zZ]|[+-]\d\d:?\d\d$/.test(abo.data.synced_at) ? abo.data.synced_at : `${abo.data.synced_at}Z`, language) : (bn ? 'এখনো আনা হয়নি' : 'Not updated yet')}
                  hint={abo.data?.last_error ? (bn ? 'সংযোগে সমস্যা হয়েছে — একটু পরে আবার চেষ্টা হবে' : 'Could not connect — it will try again shortly') : undefined}
                />

                <AppButton
                  icon="sync"
                  label={bn ? 'তালিকা এখনই হালনাগাদ করুন' : 'Update list now'}
                  loading={busy}
                  onPress={() => void act(() => va.syncAboCache(), bn ? '✓ দোকানের তালিকা হালনাগাদ হয়েছে' : '✓ Catalog updated')}
                />

                <View style={styles.toggleGroup}>
                  <ToggleRow
                    icon="shield-lock-outline"
                    label={bn ? 'ব্যবসায়িক চ্যাটে দোকানের তথ্য ব্যবহার' : 'Use shop facts in business chats'}
                    hint={bn ? 'ব্যক্তিগত ও পরিবারের চ্যাটে দোকানের কোনো তথ্য কখনোই যাবে না।' : 'Strictly blocked from personal & family chats.'}
                    value={Boolean(st.abo?.enabled)}
                    onChange={(v) => void act(() => va.saveAssistantConfig({ abo: { ...(st.abo || {}), enabled: v, info: v } }), bn ? '✓ সংরক্ষণ হয়েছে' : '✓ Saved')}
                  />
                  <ToggleRow
                    icon="tag-outline"
                    label={bn ? 'গ্রাহক দাম চাইলে সংরক্ষিত দাম বলা' : 'Quote saved prices when asked'}
                    hint={bn ? 'শুধু সংরক্ষিত সঠিক দাম বলবে, আন্দাজে কিছু বলবে না।' : 'Only quotes checked stored prices.'}
                    value={Boolean(st.abo?.prices)}
                    onChange={(v) => void act(() => va.saveAssistantConfig({ abo: { ...(st.abo || {}), prices: v } }), bn ? '✓ সংরক্ষণ হয়েছে' : '✓ Saved')}
                  />
                  <ToggleRow
                    icon="autorenew"
                    label={bn ? '৬ ঘণ্টা পরপর স্বয়ংক্রিয় হালনাগাদ' : 'Auto-refresh every 6 hours'}
                    value={st.abo?.auto_sync !== false}
                    onChange={(v) => void act(() => va.saveAssistantConfig({ abo: { ...(st.abo || {}), auto_sync: v } }), bn ? '✓ সংরক্ষণ হয়েছে' : '✓ Saved')}
                  />
                </View>
              </Card>

              <Card icon="magnify" title={bn ? 'দাম খুঁজুন' : 'Find a price'}>
                <Field
                  label={bn ? 'কী করবেন? পণ্য বা সেবার নাম লিখুন, দামে চাপ দিলে কপি হবে' : 'Type a product or service name'}
                  value={shopQuery}
                  onChangeText={(q) => void searchCatalog(q)}
                  placeholder={bn ? 'যেমন: চার্জার, ব্যানার, রাউটার…' : 'Search catalog…'}
                />
                <View style={styles.list}>
                  {catalogRows.length === 0 ? (
                    <EmptyNote
                      icon="package-variant"
                      text={bn ? 'এখনো কোনো পণ্য আনা হয়নি। ওপরের বাটনে চেপে তালিকা আনুন।' : 'No items stored yet. Tap refresh above.'}
                      action={bn ? 'এখনই আনুন' : 'Refresh'}
                      onAction={() => void act(() => va.syncAboCache(), bn ? '✓ তালিকা হালনাগাদ হয়েছে' : '✓ Updated')}
                    />
                  ) : (
                    catalogRows.map((item: QuickCatalogItem) => (
                      <Pressable
                        key={`${item.kind}-${item.name}`}
                        accessibilityRole="button"
                        onPress={() => {
                          void Clipboard.setStringAsync(item.snippet).then(() =>
                            showSnackbar(bn ? `✓ কপি হয়েছে: ${item.name}` : `✓ Copied: ${item.name}`, 'success'),
                          );
                        }}
                        style={({ pressed }) => [
                          styles.rowCard,
                          {
                            borderColor: colors.border,
                            backgroundColor: colors.surface,
                            borderRadius: 24,
                            opacity: pressed ? 0.85 : 1,
                          },
                        ]}
                      >
                        <View style={styles.grow}>
                          <Text style={[typography.callout, { color: colors.textPrimary }]}>{item.name}</Text>
                          <Text style={[typography.caption, { color: colors.textSecondary }]}>{item.snippet}</Text>
                        </View>
                        <AppBadge tone="primary" label={bn ? 'কপি' : 'Copy'} />
                      </Pressable>
                    ))
                  )}
                </View>
              </Card>
            </>
          ) : (
            <>
              <Card icon="cash-check" title={bn ? 'নতুন পেমেন্ট যাচাই' : 'New payment check'}>
                <InfoHint
                  text={
                    bn
                      ? 'গ্রাহকের নাম বা নম্বর ও টাকার পরিমাণ লিখে রাখলে সহকারী আপনার অনুমোদন নিয়ে গ্রাহকের কাছে ভদ্রভাবে জানতে চাইবে এবং উত্তর এলে জানাবে।'
                      : 'Prepares a polite payment check and notifies you when the customer replies.'
                  }
                />
                <View style={styles.stack}>
                  <Field label={bn ? 'গ্রাহকের নাম বা মোবাইল নম্বর' : 'Customer name or phone'} value={payTarget} onChangeText={setPayTarget} placeholder={bn ? 'যেমন: করিম ট্রেডার্স বা 017XXXXXXXX' : 'Name or phone'} />
                  <Field label={bn ? 'টাকার পরিমাণ (৳)' : 'Amount (BDT)'} value={payAmount} onChangeText={(v) => setPayAmount(v.replace(/[^0-9.]/g, ''))} keyboardType="numeric" placeholder="2500" />
                  <ChipGroup<PayMethod> label={bn ? 'পেমেন্ট মাধ্যম' : 'Payment method'} options={PAY_METHODS} value={payMethod} labelOf={(m) => m} onChange={(m) => { if (m) setPayMethod(m); }} />
                  <Field label={bn ? 'নোট বা অর্ডার নম্বর (ঐচ্ছিক)' : 'Note (optional)'} value={payNote} onChangeText={setPayNote} placeholder={bn ? 'যেমন: অর্ডার #ABO-1042' : 'Optional note'} />
                  <AppButton
                    icon="check-decagram-outline"
                    label={bn ? 'পেমেন্ট যাচাই প্রস্তুত করুন' : 'Prepare Payment Check'}
                    loading={busy}
                    disabled={!payTarget.trim() || !(Number(payAmount) > 0)}
                    onPress={() =>
                      void act(async () => {
                        await va.paymentCheck({ target_query: payTarget.trim(), amount: Number(payAmount), method: payMethod, note: payNote.trim() });
                        setPayTarget('');
                        setPayAmount('');
                        setPayNote('');
                      }, bn ? '✓ পেমেন্ট যাচাই প্রস্তুত হয়েছে' : '✓ Payment check created')
                    }
                  />
                </View>
              </Card>

              <Card icon="format-list-checks" title={bn ? 'পেমেন্ট যাচাইয়ের খাতা' : 'Payment check book'}>
                {(payments.data?.items ?? []).length === 0 ? (
                  <EmptyNote icon="cash-multiple" text={bn ? 'এখনো কোনো পেমেন্ট যাচাই যোগ করা হয়নি।' : 'No payment checks yet.'} />
                ) : (
                  <View style={styles.list}>
                    {(payments.data?.items ?? []).map((p: PaymentRecord) => {
                      const b = paymentBadge(p.state, bn);
                      return (
                        <Pressable
                          key={p.id}
                          accessibilityRole="button"
                          disabled={!p.contact_id}
                          onPress={() => { if (p.contact_id) router.push({ pathname: '/contact', params: { id: p.contact_id } } as never); }}
                          style={({ pressed }) => [
                            styles.payCard,
                            {
                              borderColor: colors.border,
                              backgroundColor: colors.surface,
                              borderRadius: 24,
                            },
                            pressed && { opacity: 0.85 },
                          ]}
                        >
                          <View style={styles.payTop}>
                            <Text style={[typography.callout, { color: colors.textPrimary, flex: 1 }]}>
                              {p.contact_name || p.target_query} · ৳{n(p.amount)} ({p.method})
                            </Text>
                            <AppBadge tone={b.tone} label={b.label} />
                          </View>
                          {p.note ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{p.note}</Text> : null}
                          {p.customer_reply ? (
                            <Text style={[typography.label, { color: colors.primary }]}>
                              {bn ? `গ্রাহকের উত্তর: “${p.customer_reply}”` : `Customer reply: “${p.customer_reply}”`}
                            </Text>
                          ) : null}

                          <View style={styles.payActions}>
                            {p.state === 'PENDING_APPROVAL' && p.contact_id ? (
                              <AppButton icon="send" label={bn ? 'জিজ্ঞাসা পাঠান' : 'Send Ask'} loading={busy} onPress={() => void act(() => va.paymentApprove(p.id), bn ? '✓ জিজ্ঞাসা পাঠানো হয়েছে' : '✓ Sent')} />
                            ) : null}
                            {p.state !== 'VERIFIED' && p.state !== 'CANCELLED' ? (
                              <>
                                <AppButton variant="secondary" icon="check" label={bn ? 'টাকা পেয়েছি ✓' : 'Mark Paid ✓'} loading={busy} onPress={() => void act(() => va.paymentResolve(p.id, 'verify'), bn ? '✓ নিশ্চিত করা হয়েছে' : '✓ Checked')} />
                                <AppButton variant="ghost" icon="close" label={bn ? 'বাতিল' : 'Cancel'} loading={busy} onPress={() => void act(() => va.paymentResolve(p.id, 'cancel'), bn ? 'বাতিল করা হয়েছে' : 'Cancelled')} />
                              </>
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </Card>
            </>
          )}
        </>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  heroStats: { flexDirection: 'row', gap: spacing.sm },
  statGrid: { gap: 2, marginBottom: spacing.sm },
  toggleGroup: { marginTop: spacing.smd, gap: spacing.xs },
  stack: { gap: spacing.smd, marginTop: spacing.sm },
  list: { gap: 10, marginTop: spacing.smd },
  grow: { flex: 1, gap: 2 },
  rowCard: {
    padding: 16,
    minHeight: 64,
    borderWidth: border.thin,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  payCard: { padding: 16, borderWidth: border.thin, gap: spacing.xs + 2 },
  payTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  payActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
});
