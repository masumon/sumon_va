import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime } from '../src/i18n/date-time';
import { va, type Contact } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { BrandLogo } from '../src/va/BrandLogo';
import { Page, Status } from '../src/va/Page';
import { ContactRow } from '../src/va/ContactRow';
import { Choices, Pill, Section, useChatColors } from '../src/va/chat/ChatKit';
import { num } from '../src/va/bd';
import { fonts } from '../src/theme';

/** Owner 2026-12-17/18: only WhatsApp Business is read (plus the phone's own calls). The old hub with
 *  WhatsApp Personal / e-mail / Facebook / Messenger / SMS tabs pointed at connections that no longer exist. */
type Tab = 'chats' | 'calls';
const WA_SOURCES = ['whatsapp', 'notif:com.whatsapp.w4b'];

/** One stable row handler for the whole list (see ContactRow: per-row closures defeat its memo). */
const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);

/** "সব কথোপকথন": every WhatsApp Business chat (not only the ones waiting, like the inbox) + the phone's calls. */
export default function CommunicationHubScreen() {
  const { bn, language } = useKit();
  const k = useChatColors();
  const [tab, setTab] = useState<Tab>('chats');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(25);

  // Only the open tab fetches/polls.
  const list = useLoad(() => va.contacts('all', q.trim(), 1, WA_SOURCES), `comm:wa:${q.trim()}`, 20000, { enabled: tab === 'chats' });
  const calls = useLoad(() => va.callLog(30), 'comm-calls', 20000, { enabled: tab === 'calls' });

  const term = q.trim().toLowerCase();
  const callItems = (calls.data?.items ?? []).filter((it) => !term || it.name.toLowerCase().includes(term));
  const chats = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  return (
    <Page
      title={bn ? 'সব কথোপকথন' : 'All conversations'}
      subtitle={bn ? 'WhatsApp Business-এর সব চ্যাট ও ফোনের কল' : 'Every WhatsApp Business chat and the phone calls'}
      onRefresh={() => { void (tab === 'calls' ? calls.reload() : list.reload()); }}
      refreshing={tab === 'calls' ? calls.loading : list.loading}
      bottomPadding={96}
    >
      <Choices<Tab>
        options={['chats', 'calls']}
        value={tab}
        labelOf={(t) => (t === 'chats' ? (bn ? 'WhatsApp Business চ্যাট' : 'WhatsApp Business chats') : (bn ? 'ফোনের কল' : 'Phone calls'))}
        onChange={(t) => { setTab(t); setQ(''); setLimit(25); }}
      />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 13, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: k.pal.glassBorder, backgroundColor: k.pal.glassDeep }}>
        <AppIcon name="magnify" size={18} color={k.pal.textMuted} />
        <TextInput
          value={q}
          onChangeText={(v) => { setQ(v); setLimit(25); }}
          placeholder={tab === 'chats' ? (bn ? 'নাম, নম্বর বা কথা খুঁজুন…' : 'Search name, number or words…') : (bn ? 'নাম দিয়ে কল খুঁজুন…' : 'Search calls by name…')}
          placeholderTextColor={k.pal.textMuted}
          accessibilityLabel={bn ? 'খুঁজুন' : 'Search'}
          style={{ flex: 1, minWidth: 0, fontSize: 14, fontFamily: fonts.medium, color: k.pal.textPrimary, paddingVertical: 8 }}
        />
        {q ? (
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'খোঁজা মুছুন' : 'Clear'} onPress={() => setQ('')} hitSlop={10} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="close" size={17} color={k.pal.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {tab === 'chats' ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <BrandLogo brand="whatsapp-business" size={18} />
            <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, fontFamily: fonts.bold, color: k.pal.textSecondary }}>
              {bn ? `মোট ${num(total, true)}টি কথোপকথন` : `${total} conversations`}
            </Text>
            <Pill tone="soft" icon="link-variant" label={bn ? 'সংযোগ' : 'Connection'} onPress={() => router.push('/channels' as never)} />
          </View>
          <Status loading={list.loading && !list.data} error={list.data ? null : list.error} onRetry={list.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'}
            empty={!list.loading && !list.error && chats.length === 0}
            emptyTitle={q.trim() ? (bn ? 'এই নামে কিছু মেলেনি' : 'Nothing matches') : (bn ? 'এখনো কোনো চ্যাট নেই' : 'No chats yet')}
            emptyHint={q.trim() ? (bn ? 'অন্য নাম বা শব্দ লিখে দেখুন।' : 'Try another name or word.') : (bn ? 'WhatsApp Business-এ বার্তা এলেই এখানে দেখা যাবে।' : 'Chats appear here once WhatsApp Business messages arrive.')} />
          <View style={{ gap: 8 }}>
            {chats.slice(0, limit).map((c) => (
              <ContactRow key={c.id} contact={c} onPress={openContact} onChanged={list.reload} />
            ))}
          </View>
          {chats.length > limit ? (
            <Pill label={bn ? 'আরও দেখান' : 'Show more'} icon="chevron-down" onPress={() => setLimit((v) => v + 25)} />
          ) : null}
        </>
      ) : (
        <>
          <Status loading={calls.loading && !calls.data} error={calls.data ? null : calls.error} onRetry={calls.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
          <Section icon="phone-outline" title={bn ? `গত ৩০ দিনের কল (${num(callItems.length, true)}টি)` : `Calls in 30 days (${callItems.length})`}>
            {callItems.length === 0 ? (
              <Text style={{ fontSize: 13, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? 'এই সময়ে কোনো কলের খবর নেই।' : 'No calls in this time.'}</Text>
            ) : (
              <View style={{ gap: 7 }}>
                {callItems.slice(0, limit).map((it, i) => {
                  let when = it.at;
                  try { if (it.at) when = formatBangladeshDateTime(it.at, language); } catch { /* keep raw */ }
                  return (
                    <LinearGradient key={`${it.at}-${i}`} colors={k.inGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: it.missed ? k.ctx.danger.border : k.pal.glassBorder }}>
                      <View style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: it.missed ? k.ctx.danger.soft : k.ctx.emerald.soft }}>
                        <AppIcon name={it.missed ? 'phone-missed' : 'phone'} size={18} color={it.missed ? k.danger : k.accent} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={{ fontSize: 14, lineHeight: 20, fontFamily: fonts.bold, color: k.pal.textPrimary }}>{it.name}</Text>
                        <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.medium, color: it.missed ? k.danger : k.pal.textMuted }}>
                          {it.missed ? (bn ? 'মিসড কল' : 'Missed call') : (bn ? 'কল' : 'Call')}{it.duration_text ? ` · ${it.duration_text}` : ''} · {when}
                        </Text>
                      </View>
                    </LinearGradient>
                  );
                })}
              </View>
            )}
            {callItems.length > limit ? <Pill label={bn ? 'আরও দেখান' : 'Show more'} icon="chevron-down" onPress={() => setLimit((v) => v + 25)} /> : null}
            <Pill tone="soft" icon="phone-log-outline" label={bn ? 'পুরো কলের খাতা খুলুন' : 'Open the full call log'} onPress={() => router.push('/call-log' as never)} />
          </Section>
        </>
      )}
    </Page>
  );
}
