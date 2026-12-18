import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { fonts } from '../src/theme';
import {
  ContextBadge, GlassCard, NocturneButton, NocturneSwitch, NocturneTabs, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import { Choices, GlassInput } from '../src/va/chat/ChatKit';
import { errTone, va, type PaymentRecord, type QuickCatalogItem } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';

type BizTab = 'shop' | 'pay';
type PayMethod = 'বিকাশ' | 'নগদ' | 'রকেট' | 'ব্যাংক';
const PAY_METHODS: readonly PayMethod[] = ['বিকাশ', 'নগদ', 'রকেট', 'ব্যাংক'];

function paymentBadge(state: string, bn: boolean): { label: string; tone: 'emerald' | 'ocean' | 'gold' | 'danger' | 'muted' } {
  if (state === 'VERIFIED') return { label: bn ? 'নিশ্চিত' : 'Checked', tone: 'emerald' };
  if (state === 'CUSTOMER_CONFIRMED') return { label: bn ? 'গ্রাহক হ্যাঁ বলেছেন' : 'Customer confirmed', tone: 'ocean' };
  if (state === 'CUSTOMER_DENIED') return { label: bn ? 'গ্রাহক না বলেছেন' : 'Customer denied', tone: 'danger' };
  if (state === 'CANCELLED') return { label: bn ? 'বাতিল' : 'Cancelled', tone: 'muted' };
  if (state === 'WAITING_FOR_REPLY' || state === 'CONFIRMATION_SENT') return { label: bn ? 'উত্তরের অপেক্ষায়' : 'Waiting reply', tone: 'gold' };
  if (state === 'CONTACT_AMBIGUOUS') return { label: bn ? 'একাধিক নাম মিলেছে' : 'Multiple matches', tone: 'gold' };
  if (state === 'CONTACT_NOT_FOUND') return { label: bn ? 'নম্বর পাওয়া যায়নি' : 'Not found', tone: 'danger' };
  return { label: bn ? 'অনুমোদনের অপেক্ষায়' : 'Needs approval', tone: 'gold' };
}

/**
 * Clean 2-tab Business Hub ("দোকান ও পেমেন্ট"):
 *   1. ABO Enterprise local store catalog & quick 1-tap price search
 *   2. bKash / Nagad / Rocket / Bank payment verification ledger
 * Compact Nocturne UI with inline heading info toggle; all existing workflows preserved.
 */
export default function ShopAndPaymentsScreen() {
  const { bn, pal, ctx } = useNocturnePalette();
  const language = bn ? 'bn' : 'en';
  const { showSnackbar } = useAppFeedback();
  const [tab, setTab] = useState<BizTab>('shop');
  const [busy, setBusy] = useState(false);
  const [payInfoOpen, setPayInfoOpen] = useState(false);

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
      <Status loading={status.loading && !st && !abo.data && !payments.data} error={(st || abo.data || payments.data) ? null : status.error} onRetry={reloadAll} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />

      {(st || abo.data || payments.data) ? (
        <>
          {/* Compact summary header + 3 stat tiles */}
          <GlassCard tone="gold" style={{ gap: 10 }}>
            <View style={{ gap: 3 }}>
              <View style={styles.rowBetween}>
                <Text style={[styles.title, { color: pal.textPrimary }]}>{bn ? 'দোকান ও পেমেন্ট' : 'Shop & payments'}</Text>
                <ContextBadge tone="gold" label={bn ? 'ব্যক্তিগত থেকে আলাদা' : 'Business only'} />
              </View>
              <Text style={[styles.sub, { color: pal.textSecondary }]}>
                {bn ? 'দাম খুঁজুন, পেমেন্ট যাচাই করুন। দোকানের তথ্য ব্যক্তিগত চ্যাটে যাবে না।' : 'Find prices, verify payments. Shop facts never enter personal chats.'}
              </Text>
            </View>
            <View style={styles.statRow}>
              <Pressable accessibilityRole="button" onPress={() => setTab('shop')} style={[styles.statTile, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}>
                <Text style={[styles.statVal, { color: pal.textPrimary }]}>{n(counts.products ?? 0)}</Text>
                <Text style={[styles.statLbl, { color: pal.textSecondary }]}>{bn ? 'পণ্য' : 'Products'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setTab('shop')} style={[styles.statTile, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}>
                <Text style={[styles.statVal, { color: pal.textPrimary }]}>{n((counts.services ?? 0) + (counts.combos ?? 0))}</Text>
                <Text style={[styles.statLbl, { color: pal.textSecondary }]}>{bn ? 'সেবা ও কম্বো' : 'Services'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setTab('pay')} style={[styles.statTile, { borderColor: ctx.gold.border, backgroundColor: ctx.gold.soft }]}>
                <Text style={[styles.statVal, { color: ctx.gold.hi }]}>{n(st?.payments_total ?? payments.data?.items?.length ?? 0)}</Text>
                <Text style={[styles.statLbl, { color: pal.textSecondary }]}>{bn ? 'পেমেন্ট' : 'Payments'}</Text>
              </Pressable>
            </View>
          </GlassCard>

          <NocturneTabs<BizTab>
            accent="gold"
            value={tab}
            onChange={setTab}
            items={[
              { key: 'shop', label: bn ? 'দোকানের তালিকা' : 'Shop list' },
              { key: 'pay', label: bn ? 'পেমেন্ট যাচাই' : 'Payments' },
            ]}
          />

          {tab === 'shop' ? (
            <>
              <GlassCard style={{ gap: 10 }}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.secTitle, { color: pal.textPrimary }]}>{bn ? 'পণ্য চালু/বন্ধ ও তালিকা' : 'Products on/off & list'}</Text>
                  <NocturneButton
                    size="sm"
                    variant="gold"
                    label={busy ? (bn ? 'হালনাগাদ…' : 'Syncing…') : (bn ? 'হালনাগাদ' : 'Sync')}
                    disabled={busy}
                    onPress={() => void act(() => va.syncAboCache(), bn ? 'দোকানের তালিকা হালনাগাদ হয়েছে' : 'Catalog updated')}
                  />
                </View>

                <Text style={[styles.meta, { color: pal.textSecondary }]}>
                  {bn ? 'পণ্য' : 'Products'}: {n(counts.products ?? 0)} · {bn ? 'সেবা' : 'Services'}: {n(counts.services ?? 0)} · {bn ? 'কম্বো' : 'Combos'}: {n(counts.combos ?? 0)} · {bn ? 'ডেলিভারি এলাকা' : 'Zones'}: {n(counts.delivery_zones ?? 0)}
                </Text>
                <Text style={[styles.meta, { color: abo.data?.last_error ? ctx.danger.hi : pal.textMuted }]}>
                  {bn ? 'সর্বশেষ হালনাগাদ: ' : 'Last updated: '}
                  {abo.data?.synced_at ? formatBangladeshDateTime(/[zZ]|[+-]\d\d:?\d\d$/.test(abo.data.synced_at) ? abo.data.synced_at : `${abo.data.synced_at}Z`, language) : (bn ? 'এখনো আনা হয়নি' : 'Not updated yet')}
                  {abo.data?.last_error ? (bn ? ' · সংযোগে সমস্যা, পরে আবার চেষ্টা হবে' : ' · Retry pending') : ''}
                </Text>

                <View style={[styles.toggleGroup, { borderTopColor: pal.glassBorder }]}>
                  <View style={styles.toggleRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.toggleLbl, { color: pal.textPrimary }]}>{bn ? 'ব্যবসায়িক চ্যাটে দোকানের তথ্য ব্যবহার' : 'Use shop facts in business chats'}</Text>
                      <Text style={[styles.meta, { color: pal.textMuted }]}>{bn ? 'ব্যক্তিগত ও পরিবারের চ্যাটে দোকানের কোনো তথ্য কখনোই যাবে না।' : 'Strictly blocked from personal & family chats.'}</Text>
                    </View>
                    <NocturneSwitch
                      accessibilityLabel={bn ? 'ব্যবসায়িক চ্যাটে দোকানের তথ্য ব্যবহার' : 'Use shop facts in business chats'}
                      value={Boolean(st?.abo?.enabled)}
                      onChange={(v) => void act(() => va.saveAssistantConfig({ abo: { ...(st?.abo || {}), enabled: v, info: v } }), bn ? 'সংরক্ষণ হয়েছে' : 'Saved')}
                    />
                  </View>
                  <View style={[styles.toggleRow, { borderTopWidth: 1, borderTopColor: pal.glassBorder, paddingTop: 9 }]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.toggleLbl, { color: pal.textPrimary }]}>{bn ? 'গ্রাহক দাম চাইলে সংরক্ষিত দাম বলা' : 'Quote saved prices when asked'}</Text>
                      <Text style={[styles.meta, { color: pal.textMuted }]}>{bn ? 'শুধু সংরক্ষিত সঠিক দাম বলবে, আন্দাজে কিছু বলবে না।' : 'Only quotes checked stored prices.'}</Text>
                    </View>
                    <NocturneSwitch
                      accessibilityLabel={bn ? 'গ্রাহক দাম চাইলে সংরক্ষিত দাম বলা' : 'Quote saved prices when asked'}
                      value={Boolean(st?.abo?.prices)}
                      onChange={(v) => void act(() => va.saveAssistantConfig({ abo: { ...(st?.abo || {}), prices: v } }), bn ? 'সংরক্ষণ হয়েছে' : 'Saved')}
                    />
                  </View>
                  <View style={[styles.toggleRow, { borderTopWidth: 1, borderTopColor: pal.glassBorder, paddingTop: 9 }]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.toggleLbl, { color: pal.textPrimary }]}>{bn ? '৬ ঘণ্টা পরপর স্বয়ংক্রিয় হালনাগাদ' : 'Auto-refresh every 6 hours'}</Text>
                    </View>
                    <NocturneSwitch
                      accessibilityLabel={bn ? '৬ ঘণ্টা পরপর স্বয়ংক্রিয় হালনাগাদ' : 'Auto-refresh every 6 hours'}
                      value={st?.abo?.auto_sync !== false}
                      onChange={(v) => void act(() => va.saveAssistantConfig({ abo: { ...(st?.abo || {}), auto_sync: v } }), bn ? 'সংরক্ষণ হয়েছে' : 'Saved')}
                    />
                  </View>
                </View>
              </GlassCard>

              <GlassCard style={{ gap: 10 }}>
                <Text style={[styles.secTitle, { color: pal.textPrimary }]}>{bn ? 'দাম খুঁজুন' : 'Find a price'}</Text>
                <GlassInput
                  label={bn ? 'পণ্য বা সেবার নাম লিখুন — চাপে কপি হবে' : 'Type a product or service name'}
                  value={shopQuery}
                  onChangeText={(q) => void searchCatalog(q)}
                  placeholder={bn ? 'যেমন: চার্জার, ব্যানার, রাউটার…' : 'Search catalog…'}
                />
                <View style={styles.list}>
                  {catalogRows.length === 0 ? (
                    <View style={{ alignItems: 'center', gap: 8, paddingVertical: 10 }}>
                      <Text style={[styles.sub, { color: pal.textMuted, textAlign: 'center' }]}>
                        {bn ? 'এখনো কোনো পণ্য আনা হয়নি। হালনাগাদ বাটনে চেপে তালিকা আনুন।' : 'No items stored yet. Tap Sync above.'}
                      </Text>
                      <NocturneButton size="sm" variant="secondary" label={bn ? 'এখনই আনুন' : 'Refresh'} onPress={() => void act(() => va.syncAboCache(), bn ? 'তালিকা হালনাগাদ হয়েছে' : 'Updated')} />
                    </View>
                  ) : (
                    catalogRows.map((item: QuickCatalogItem) => (
                      <Pressable
                        key={`${item.kind}-${item.name}`}
                        accessibilityRole="button"
                        onPress={() => {
                          void Clipboard.setStringAsync(item.snippet).then(() =>
                            showSnackbar(bn ? `কপি হয়েছে: ${item.name}` : `Copied: ${item.name}`, 'success'),
                          );
                        }}
                        style={({ pressed }) => [
                          styles.rowCard,
                          { borderColor: pal.glassBorder, backgroundColor: pal.glass, opacity: pressed ? 0.82 : 1 },
                        ]}
                      >
                        <View style={styles.grow}>
                          <Text style={[styles.itemTitle, { color: pal.textPrimary }]}>{item.name}</Text>
                          <Text style={[styles.meta, { color: pal.textSecondary }]}>{item.snippet}</Text>
                        </View>
                        <ContextBadge tone="emerald" label={bn ? 'কপি' : 'Copy'} />
                      </Pressable>
                    ))
                  )}
                </View>
              </GlassCard>
            </>
          ) : (
            <>
              <GlassCard style={{ gap: 10 }}>
                {/* Heading + inline compact info toggle aligned together */}
                <View style={styles.rowBetween}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
                    <AppIcon name="cash-check" size={18} color={ctx.gold.hi} />
                    <Text style={[styles.secTitle, { color: pal.textPrimary }]} numberOfLines={1}>
                      {bn ? 'নতুন পেমেন্ট যাচাই' : 'New payment check'}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: payInfoOpen }}
                    accessibilityLabel={bn ? 'নতুন পেমেন্ট যাচাই সম্পর্কে বিস্তারিত' : 'Details about payment check'}
                    hitSlop={10}
                    onPress={() => setPayInfoOpen((v) => !v)}
                    style={({ pressed }) => [
                      styles.inlineInfoBtn,
                      {
                        borderColor: payInfoOpen ? ctx.ocean.border : pal.glassBorder,
                        backgroundColor: payInfoOpen ? ctx.ocean.soft : 'transparent',
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    <AppIcon name={payInfoOpen ? 'information' : 'information-outline'} size={15} color={payInfoOpen ? ctx.ocean.hi : pal.textMuted} />
                    <Text style={[styles.inlineInfoText, { color: payInfoOpen ? ctx.ocean.hi : pal.textSecondary }]}>
                      {bn ? 'বিস্তারিত' : 'Info'}
                    </Text>
                    <AppIcon name={payInfoOpen ? 'chevron-up' : 'chevron-down'} size={14} color={payInfoOpen ? ctx.ocean.hi : pal.textMuted} />
                  </Pressable>
                </View>

                {payInfoOpen ? (
                  <View style={[styles.infoBox, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}>
                    <Text style={[styles.sub, { color: pal.textSecondary }]}>
                      {bn
                        ? 'গ্রাহকের নাম বা নম্বর ও টাকার পরিমাণ লিখে রাখলে সহকারী আপনার অনুমোদন নিয়ে গ্রাহকের কাছে ভদ্রভাবে জানতে চাইবে এবং উত্তর এলে জানাবে।'
                        : 'Prepares a polite payment check and notifies you when the customer replies.'}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.stack}>
                  <GlassInput
                    label={bn ? 'গ্রাহকের নাম বা মোবাইল নম্বর' : 'Customer name or phone'}
                    value={payTarget}
                    onChangeText={setPayTarget}
                    placeholder={bn ? 'যেমন: করিম ট্রেডার্স বা 017XXXXXXXX' : 'Name or phone'}
                  />
                  <GlassInput
                    label={bn ? 'টাকার পরিমাণ (৳)' : 'Amount (BDT)'}
                    value={payAmount}
                    onChangeText={(v) => setPayAmount(v.replace(/[^0-9.]/g, ''))}
                    keyboardType="number-pad"
                    placeholder="2500"
                  />
                  <View style={{ gap: 5 }}>
                    <Text style={[styles.meta, { color: pal.textSecondary }]}>{bn ? 'পেমেন্ট মাধ্যম' : 'Payment method'}</Text>
                    <Choices<PayMethod>
                      options={PAY_METHODS}
                      value={payMethod}
                      labelOf={(m) => m}
                      onChange={(m) => setPayMethod(m)}
                    />
                  </View>
                  <GlassInput
                    label={bn ? 'নোট বা অর্ডার নম্বর (ঐচ্ছিক)' : 'Note (optional)'}
                    value={payNote}
                    onChangeText={setPayNote}
                    placeholder={bn ? 'যেমন: অর্ডার #ABO-1042' : 'Optional note'}
                  />
                  <NocturneButton
                    size="lg"
                    variant="primary"
                    icon="check"
                    label={busy ? (bn ? 'প্রস্তুত হচ্ছে…' : 'Preparing…') : (bn ? 'পেমেন্ট যাচাই প্রস্তুত করুন' : 'Prepare Payment Check')}
                    disabled={busy || !payTarget.trim() || !(Number(payAmount) > 0)}
                    onPress={() =>
                      void act(async () => {
                        await va.paymentCheck({ target_query: payTarget.trim(), amount: Number(payAmount), method: payMethod, note: payNote.trim() });
                        setPayTarget('');
                        setPayAmount('');
                        setPayNote('');
                      }, bn ? 'পেমেন্ট যাচাই প্রস্তুত হয়েছে' : 'Payment check created')
                    }
                  />
                </View>
              </GlassCard>

              <GlassCard style={{ gap: 10 }}>
                <Text style={[styles.secTitle, { color: pal.textPrimary }]}>{bn ? 'পেমেন্ট যাচাইয়ের খাতা' : 'Payment check book'}</Text>
                {(payments.data?.items ?? []).length === 0 ? (
                  <Text style={[styles.sub, { color: pal.textMuted, textAlign: 'center', paddingVertical: 8 }]}>
                    {bn ? 'এখনো কোনো পেমেন্ট যাচাই যোগ করা হয়নি।' : 'No payment checks yet.'}
                  </Text>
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
                            { borderColor: pal.glassBorder, backgroundColor: pal.glass },
                            pressed && { opacity: 0.82 },
                          ]}
                        >
                          <View style={styles.rowBetween}>
                            <Text style={[styles.itemTitle, { color: pal.textPrimary, flex: 1 }]}>
                              {p.contact_name || p.target_query} · ৳{n(p.amount)} ({p.method})
                            </Text>
                            <ContextBadge tone={b.tone} label={b.label} />
                          </View>
                          {p.note ? <Text style={[styles.meta, { color: pal.textSecondary }]}>{p.note}</Text> : null}
                          {p.customer_reply ? (
                            <Text style={[styles.sub, { color: ctx.emerald.hi }]}>
                              {bn ? `গ্রাহকের উত্তর: “${p.customer_reply}”` : `Customer reply: “${p.customer_reply}”`}
                            </Text>
                          ) : null}

                          <View style={styles.payActions}>
                            {p.state === 'PENDING_APPROVAL' && p.contact_id ? (
                              <NocturneButton size="sm" variant="primary" icon="send" label={bn ? 'জিজ্ঞাসা পাঠান' : 'Send Ask'} disabled={busy} onPress={() => void act(() => va.paymentApprove(p.id), bn ? 'জিজ্ঞাসা পাঠানো হয়েছে' : 'Sent')} />
                            ) : null}
                            {p.state !== 'VERIFIED' && p.state !== 'CANCELLED' ? (
                              <>
                                <NocturneButton size="sm" variant="secondary" icon="check" label={bn ? 'টাকা পেয়েছি' : 'Mark Paid'} disabled={busy} onPress={() => void act(() => va.paymentResolve(p.id, 'verify'), bn ? 'নিশ্চিত করা হয়েছে' : 'Checked')} />
                                <NocturneButton size="sm" variant="ghost" label={bn ? 'বাতিল' : 'Cancel'} disabled={busy} onPress={() => void act(() => va.paymentResolve(p.id, 'cancel'), bn ? 'বাতিল করা হয়েছে' : 'Cancelled')} />
                              </>
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </GlassCard>
            </>
          )}
        </>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold },
  secTitle: { fontSize: 14.5, lineHeight: 20, fontFamily: fonts.displayBold },
  itemTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.bold },
  sub: { fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium },
  meta: { fontSize: 11.5, lineHeight: 17, fontFamily: fonts.medium },
  statRow: { flexDirection: 'row', gap: 8 },
  statTile: { flex: 1, borderRadius: 13, borderWidth: 1, paddingVertical: 9, paddingHorizontal: 8, alignItems: 'center', gap: 2 },
  statVal: { fontSize: 18, lineHeight: 23, fontFamily: fonts.bold },
  statLbl: { fontSize: 11, lineHeight: 15, fontFamily: fonts.semibold },
  toggleGroup: { borderTopWidth: 1, paddingTop: 10, gap: 9 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toggleLbl: { fontSize: 13, lineHeight: 18, fontFamily: fonts.semibold },
  inlineInfoBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 28, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1 },
  inlineInfoText: { fontSize: 11.5, lineHeight: 15, fontFamily: fonts.semibold },
  infoBox: { borderRadius: 12, paddingVertical: 9, paddingHorizontal: 11, borderWidth: 1 },
  stack: { gap: 10 },
  list: { gap: 8 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  rowCard: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    minHeight: 54,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  payCard: { paddingVertical: 11, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, gap: 6 },
  payActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
});
