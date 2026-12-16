import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { AppIcon, type IconName } from '../src/ui/AppIcon';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va, type Contact } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { BrandLogo, type BrandKey } from '../src/va/BrandLogo';
import { Page, Status } from '../src/va/Page';
import { ContactRow } from '../src/va/ContactRow';

type CatKey = 'whatsapp-business' | 'whatsapp-personal' | 'email' | 'facebook' | 'messenger' | 'calls' | 'sms';

const CATS: { key: CatKey; bn: string; en: string; icon: IconName; brand?: BrandKey; sources: string[]; settingsHref: string }[] = [
  { key: 'whatsapp-business', bn: 'WhatsApp Business (Co Existence)', en: 'WhatsApp Business (Co Existence)', icon: 'whatsapp', brand: 'whatsapp-business', sources: ['whatsapp', 'notif:com.whatsapp.w4b'], settingsHref: '/m/whatsapp-business' },
  { key: 'whatsapp-personal', bn: 'WhatsApp Personal', en: 'WhatsApp Personal', icon: 'whatsapp', brand: 'whatsapp', sources: ['notif:com.whatsapp'], settingsHref: '/m/whatsapp-personal' },
  { key: 'email', bn: 'ইমেইল', en: 'Email', icon: 'email-outline', brand: 'gmail', sources: ['email', 'notif:com.google.android.gm'], settingsHref: '/m/email' },
  { key: 'facebook', bn: 'Facebook', en: 'Facebook', icon: 'facebook', brand: 'facebook', sources: ['notif:com.facebook.katana', 'notif:com.facebook.lite'], settingsHref: '/m/facebook' },
  { key: 'messenger', bn: 'Messenger', en: 'Messenger', icon: 'facebook-messenger', brand: 'messenger', sources: ['notif:com.facebook.orca', 'notif:com.facebook.mlite'], settingsHref: '/m/messenger' },
  { key: 'calls', bn: 'কল', en: 'Calls', icon: 'phone-outline', sources: [], settingsHref: '/call-log' },
  { key: 'sms', bn: 'SMS', en: 'SMS', icon: 'message-text-outline', brand: 'sms', sources: ['sms'], settingsHref: '/m/sms' },
];

/** One stable row handler for the whole list (see ContactRow: per-row closures defeat its memo). */
const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);

/** Separate Communication Categories Hub: WhatsApp Business | WhatsApp Personal | Email | Facebook | Messenger | Calls | SMS. */
export default function CommunicationHubScreen() {
  const { bn, colors, language } = useKit();
  const [cat, setCat] = useState<CatKey>('whatsapp-business');
  const [q, setQ] = useState('');
  const active = CATS.find((c) => c.key === cat) ?? CATS[0]!;

  // Only the open category fetches/polls; the other list waits until it is opened.
  const list = useLoad(
    () => va.contacts('all', q.trim(), 1, active.sources),
    `comm:${cat}:${q.trim()}`,
    20000,
    { enabled: cat !== 'calls' },
  );
  const calls = useLoad(
    () => va.callLog(30),
    `comm-calls:${cat}`,
    20000,
    { enabled: cat === 'calls' },
  );

  const n = (v: number) => formatBangladeshNumber(v, language);
  const filteredCalls = (calls.data?.items ?? []).filter((it) => {
    const term = q.trim().toLowerCase();
    return !term || it.name.toLowerCase().includes(term) || it.channel.toLowerCase().includes(term);
  });

  return (
    <Page
      title={bn ? 'যোগাযোগ কেন্দ্র' : 'Communication Hub'}
      subtitle={bn ? 'প্রতিটি মাধ্যমের বার্তা আলাদাভাবে দেখুন' : 'See each way separately'}
      onRefresh={() => { void list.reload(); void calls.reload(); }}
      refreshing={(cat === 'calls' ? calls.loading : list.loading)}
      bottomPadding={96}
    >
      <View style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 20, backgroundColor: colors.primaryTint }}>
        <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textPrimary }}>{bn ? 'কী করবেন? ওপরে মাধ্যম বেছে নিন, তারপর নাম লিখে খুঁজুন বা তালিকা থেকে খুলুন।' : 'Pick a way above, then search or open from the list.'}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingVertical: 2, alignItems: 'center' }}>
        {CATS.map((c) => {
          const sel = c.key === cat;
          return (
            <Pressable
              key={c.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: sel }}
              onPress={() => { setCat(c.key); setQ(''); }}
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 6,
                paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, borderRadius: 999,
                backgroundColor: sel ? colors.primary : colors.surface,
                borderWidth: 1, borderColor: sel ? colors.primary : colors.border,
              }}
            >
              {c.brand ? <BrandLogo brand={c.brand} size={20} /> : <AppIcon name={c.icon} size={17} color={sel ? colors.onPrimary : colors.primary} />}
              <Text style={{ fontSize: 12.5, fontWeight: sel ? '800' : '600', color: sel ? colors.onPrimary : colors.textPrimary }}>
                {bn ? c.bn : c.en}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, minHeight: 56, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
        <AppIcon name="magnify" size={18} color={colors.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={bn ? `${active.bn}-এ খুঁজুন…` : `Search ${active.en}…`}
          placeholderTextColor={colors.textMuted}
          style={{ flex: 1, fontSize: 13.5, color: colors.textPrimary, paddingVertical: 6 }}
        />
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(active.settingsHref as never)}
          style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surfaceMuted }}
        >
          <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.primary }}>
            {bn ? 'সেটিংস' : 'Settings'}
          </Text>
        </Pressable>
      </View>

      {cat === 'calls' ? (
        <>
          <Status loading={calls.loading && !calls.data} error={calls.data ? null : calls.error} onRetry={calls.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
          <Card title={bn ? `কল ও মিসড কল (${n(filteredCalls.length)}টি)` : `Calls (${filteredCalls.length})`}>
            {filteredCalls.length === 0 ? (
              <EmptyNote icon="phone-outline" text={bn ? 'এই সময়ে কোনো কলের রেকর্ড নেই' : 'No call records'} />
            ) : (
              <View style={{ gap: 10 }}>
                {filteredCalls.slice(0, 30).map((it, i) => {
                  let when = it.at;
                  try { if (it.at) when = formatBangladeshDateTime(it.at, language); } catch { /* keep raw */ }
                  return (
                    <View key={`${it.at}-${i}`} style={{ padding: 14, borderRadius: 20, backgroundColor: colors.surfaceMuted, gap: 2 }}>
                      <Text style={{ fontWeight: '700', lineHeight: 22 }}>{it.name} · {it.missed ? (bn ? 'মিসড কল' : 'Missed call') : (bn ? 'কল' : 'Call')}</Text>
                      {it.duration_text ? <Text style={{ opacity: 0.8 }}>{it.duration_text}</Text> : null}
                      <Text style={{ opacity: 0.6, fontSize: 12 }}>{when}</Text>
                    </View>
                  );
                })}
              </View>
            )}
            <View style={{ marginTop: 10, gap: 8 }}>
              <AppButton variant="secondary" icon="phone-settings-outline" label={bn ? 'কলের সেটিংস' : 'Call settings'} onPress={() => router.push('/master-plan' as never)} />
            </View>
          </Card>
        </>
      ) : (
        <>
          <Status loading={list.loading && !list.data} error={list.data ? null : list.error} onRetry={list.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
          <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textSecondary }}>
            {bn ? `${active.bn}: মোট ${n(list.data?.total ?? 0)}টি কথোপকথন` : `${active.en}: ${list.data?.total ?? 0} conversations`}
          </Text>
          {(list.data?.items ?? []).length === 0 && !list.loading ? (
            <EmptyNote icon={active.icon} text={bn ? `${active.bn}-এ এখনো কোনো বার্তা নেই` : `No ${active.en} messages yet`} />
          ) : (
            <View style={{ gap: 8 }}>
              {(list.data?.items ?? []).slice(0, 25).map((c) => (
                <ContactRow
                  key={c.id}
                  contact={c}
                  onPress={openContact}
                  onChanged={list.reload}
                />
              ))}
            </View>
          )}
        </>
      )}
    </Page>
  );
}
