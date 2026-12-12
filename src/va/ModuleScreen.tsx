import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../ui/AppText';
import { AppButton } from '../ui/AppSurface';
import { Card, ChipGroup, EmptyNote, Field, ToggleRow, useKit } from '../ui/AppKit';
import { useAppFeedback } from '../ui/AppFeedback';
import { formatBangladeshNumber } from '../i18n/date-time';
import { getStatus, isInstalled, setPackages } from '../../modules/va-bridge';
import { computeChecks, verdict } from './connect';
import { va, clearApiCache, type ChannelsInfo, type Contact, type View as InboxView, errTone } from './api';
import { useLoad } from './hooks';
import { Hero, HeroStat } from './Hero';
import { BrandLogo } from './BrandLogo';
import { Page, Status } from './Page';
import { ContactRow } from './ContactRow';
import { settingsKeyOf, type ModuleDef } from './modules';
import { PlatformSettings } from './PlatformSettings';
import { useShell } from './shell';
import { ConnectGuide } from './ConnectGuide';
import { EmailFilterCard } from './EmailFilterCard';
import { WhatsAppCoexCard } from './WhatsAppCoexCard';

/** One stable row handler for the whole list (see ContactRow: per-row closures defeat its memo). */
const openContact = (c: Contact) => router.push({ pathname: '/contact', params: { id: c.id } } as never);

/** Last known answers, kept while the app runs, so a page never flips back to "not connected" while it re-checks. */
const LAST_RECEIVED = new Map<string, number>();
const LAST: { channels: ChannelsInfo | null } = { channels: null };

const VIEWS: { key: InboxView; bn: string; en: string }[] = [
  { key: 'all', bn: 'সবাই', en: 'Everyone' }, { key: 'urgent', bn: 'জরুরি', en: 'Urgent' }, { key: 'waiting', bn: 'উত্তর বাকি', en: 'Waiting' },
  { key: 'drafts', bn: 'খসড়া', en: 'Drafts' }, { key: 'family', bn: 'পরিবার', en: 'Family' },
];

function chatSearchEmpty(q: string, bn: boolean): string {
  if (q.trim()) return bn ? 'এই নামে বা নম্বরে কাউকে পাওয়া যায়নি। অন্য নাম লিখে দেখুন।' : 'Nobody matches that name or number. Try another search.';
  return bn ? 'এখানে এখনো কেউ লেখেননি। নতুন বার্তা এলে নাম ও নম্বরসহ এখানে দেখা যাবে।' : 'Nobody has written here yet. New messages will show with name and number.';
}

/** One module (WhatsApp, Messenger, Telegram, SMS…): its own summary, its own auto-reply switch, and only its own people with their numbers. */
export function ModuleScreen({ mod }: { mod: ModuleDef }) {
  const { bn, language, colors } = useKit();
  const customApps = useShell((st) => st.customApps);
  const setCustomApps = useShell((st) => st.setCustomApps);
  const { showSnackbar } = useAppFeedback();
  const [view, setView] = useState<InboxView>('all');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Contact[]>([]);
  const [tgConnecting, setTgConnecting] = useState(false);
  // Pasted once, sent to the server, then cleared — the server stores them encrypted and never sends them back.
  const [tgToken, setTgToken] = useState('');
  const [tgOwnerId, setTgOwnerId] = useState('');
  useEffect(() => { const t = setTimeout(() => { setTerm(q); setPage(1); }, 400); return () => clearTimeout(t); }, [q]);

  const list = useLoad(async () => {
    const r = await va.contacts(view, term, page, mod.sources);
    setItems((prev) => (page === 1 ? r.items : [...prev, ...r.items]));
    return r;
  }, `${mod.key}|${view}|${term}|${page}`, 20000);
  const waiting = useLoad(() => va.contacts('waiting', '', 1, mod.sources), `${mod.key}-waiting`, 20000);
  const urgent = useLoad(() => va.contacts('urgent', '', 1, mod.sources), `${mod.key}-urgent`, 20000);
  const info = useLoad(() => va.channels(), 'channels', 30000);
  const everyone = useLoad(() => va.contacts('all', '', 1, mod.sources), `${mod.key}-everyone`, 30000);
  const watched = new Set(getStatus().packages);
  useEffect(() => { if (info.data) LAST.channels = info.data; }, [info.data]);
  useEffect(() => { if (everyone.data) LAST_RECEIVED.set(mod.key, everyone.data.total); }, [everyone.data, mod.key]);
  const d = info.data ?? LAST.channels;
  const receivedAll = everyone.data?.total ?? LAST_RECEIVED.get(mod.key);
  // Until the first answer arrives we do not know: show "checking", never a false cross.
  const checking = receivedAll === undefined || (!d && (mod.auto === 'telegram'));
  const n = (v: number) => formatBangladeshNumber(v, language);

  const save = async (patch: Record<string, unknown>) => {
    try { await va.saveConfig(patch); await info.reload(); showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };
  const toggleApp = (pkg: string, on: boolean) => {
    const next = new Set(getStatus().packages);
    if (on) next.add(pkg); else next.delete(pkg);
    setPackages([...next]);
    void info.reload();
  };

  const total = list.data?.total ?? 0;
  const verdictNow = verdict(computeChecks(mod, { bridge: getStatus(), channels: d ?? null, received: receivedAll ?? 0, installed: isInstalled }));
  const connected = !checking && verdictNow === 'ok';
  // SMS self-reply may only be switched on once both permissions are actually granted on this phone.
  const smsProof = getStatus().smsReceive && getStatus().smsSend;
  // Apps read from the phone's notifications never answer by themselves; only WhatsApp Business, the Telegram bot and SMS can.
  const isBusiness = mod.whatsapp === 'business';
  const readOnly = mod.auto === 'none' && !isBusiness;
  const connectedNote = isBusiness
    ? (bn ? 'WhatsApp Business-এর উত্তর ব্যবসার নম্বর থেকে যাবে, এই পেজের নিয়ম অনুযায়ী। ফোনের জানানোর বার্তা থেকে নিজে উত্তর বা দ্বিতীয় উত্তর যাবে না।' : 'WhatsApp Business replies go out from the business number, by the rules on this page. No self-reply or second reply comes from phone notifications.')
    : mod.whatsapp === 'personal'
      ? (bn ? 'ব্যক্তিগত WhatsApp-এর বার্তা শুধু পড়ে জানানো হবে — সহকারী নিজে উত্তর পাঠাবে না। দরকার হলে খসড়া থাকবে, আপনি দেখে পাঠাবেন।' : 'WhatsApp Personal messages are read and reported only — the assistant never replies itself. A draft is kept for you to review and send.')
    : readOnly
      ? (bn ? 'এই মাধ্যমের বার্তা সহকারী পড়ে জানাবে, নিজে উত্তর পাঠাবে না। খসড়া দেখে আপনি নিজে পাঠাবেন।' : 'The assistant reads and reports these messages; it does not send replies itself. You review a draft and send it.')
      : (bn ? 'এই মাধ্যমের বার্তা সহকারী দেখছে। নিজে উত্তর শুধু চালু করা পথেই যাবে; বাকি ক্ষেত্রে খসড়া থাকবে।' : 'The assistant is watching this way. Replies by itself go only through a path you switched on; otherwise a draft is kept.');

  return (
    <Page title={bn ? mod.bn : mod.en} subtitle={bn ? mod.hintBn : mod.hintEn} back={bn ? 'মাধ্যম ও অ্যাপ' : 'Ways and apps'} onRefresh={() => { setPage(1); void list.reload(); void waiting.reload(); void urgent.reload(); }} refreshing={list.loading && items.length > 0}>
      <Hero right={<BrandLogo brand={mod.brand} size={48} />} title={bn ? `${mod.bn} · ${checking ? 'দেখছি…' : connected ? 'সচল' : verdictNow === 'partial' ? 'প্রায় হয়ে গেছে' : 'যুক্ত নয়'}` : `${mod.en} · ${checking ? 'Checking…' : connected ? 'Active' : verdictNow === 'partial' ? 'Almost there' : 'Not connected'}`} subtitle={checking ? (bn ? 'সংযোগের অবস্থা দেখছি…' : 'Checking the connection…') : connected ? connectedNote : verdictNow === 'partial' ? (bn ? 'প্রায় হয়ে গেছে। নিচে সংযোগ পরীক্ষা করে শেষ করুন।' : 'Almost there. Run the connection test below to finish.') : readOnly ? (bn ? 'এই মাধ্যম এখনো যুক্ত হয়নি। যুক্ত করলে বার্তা পড়ে জানানো হবে, নিজে উত্তর যাবে না।' : 'This way is not connected yet. Once connected, messages are read and reported — no replies by itself.') : (bn ? 'এই মাধ্যম এখনো যুক্ত হয়নি। যুক্ত করলে এখানকার বার্তাও সহকারী দেখবে।' : 'This way is not connected yet. Connect it and the assistant will watch these messages too.')}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <HeroStat value={n(waiting.data?.total ?? 0)} label={bn ? 'অপেক্ষমাণ' : 'Waiting'} />
          <HeroStat value={n(urgent.data?.total ?? 0)} label={bn ? 'জরুরি' : 'Urgent'} />
          <HeroStat value={n(total)} label={bn ? 'এই তালিকায়' : 'In this list'} />
        </View>
      </Hero>

      <ConnectGuide mod={mod} channels={d ?? null} received={receivedAll ?? 0} pending={checking} onTested={() => { void list.reload(); void waiting.reload(); }} />

      {mod.key === 'email' && d ? (
        <Card icon="email-outline" title={bn ? 'ইমেইল চালু বা বন্ধ' : 'E-mail on or off'}>
          <ToggleRow icon="power" label={bn ? 'ইমেইল চালু' : 'E-mail on'} value={!!d.settings.email?.enabled} onChange={(v) => void save({ channels: { email: { enabled: v } } })} />
          <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textSecondary }}>{d.email?.inbound_configured ? (bn ? 'ইমেইল আসার ব্যবস্থা ঠিক আছে।' : 'E-mail receiving is set up.') : (bn ? 'ইমেইল আসার ব্যবস্থা এখনো শেষ হয়নি। সাজানো শেষ হলে এখানে জানানো হবে।' : 'E-mail receiving is not finished yet.')}</Text>
        </Card>
      ) : null}
      {mod.key === 'email' ? <EmailFilterCard /> : null}
      {isBusiness ? <WhatsAppCoexCard onSynced={() => { void list.reload(); void info.reload(); }} /> : null}

      {/* Apps read from the phone's news never answer by themselves. WhatsApp Business and the Telegram bot
          keep their own reply rules here; SMS keeps its own switch below. Each WhatsApp has its own settings. */}
      <PlatformSettings platform={settingsKeyOf(mod)} label={bn ? mod.bn : mod.en} canAuto={mod.auto !== 'none' || isBusiness} readOnlyNotification={!!mod.apps} />

      {mod.auto === 'telegram' && d ? (
        <Card icon="send-outline" title={bn ? 'টেলিগ্রাম বট' : 'Telegram bot'}>
          <Text style={{ marginBottom: 6, fontSize: 14, lineHeight: 20, color: colors.textSecondary }}>
            {d.telegram.configured
              ? (bn ? `বট যুক্ত আছে: @${d.telegram.bot ?? ''}${d.telegram.url ? ' · বার্তা আসার পথ চালু' : ' · বার্তা আসার পথ এখনো চালু হয়নি'}${d.telegram.owner_set ? ' · আপনার আইডি বসানো আছে' : ' · আপনার আইডি এখনো বসানো হয়নি'}` : `Bot connected: @${d.telegram.bot ?? ''}${d.telegram.url ? ' · messages can arrive' : ' · messages cannot arrive yet'}${d.telegram.owner_set ? ' · your id is set' : ' · your id is not set yet'}`)
              : (bn ? 'বট এখনো যুক্ত হয়নি। নিচের ঘরে গোপন চাবি বসিয়ে “সংযোগ করুন” চাপুন।' : 'The bot is not connected yet. Paste the secret key below and press “Connect”.')}
          </Text>
          {bn && d.telegram.hint_bn ? <Text style={{ marginBottom: 8, fontSize: 13.5, lineHeight: 19, color: colors.textMuted }}>{d.telegram.hint_bn}</Text> : null}
          <Field
            label={bn ? 'বটের গোপন চাবি' : 'Bot secret key'}
            value={tgToken}
            onChangeText={(v) => setTgToken(v.trim())}
            placeholder={d.telegram.configured ? (bn ? 'বসানো আছে — বদলাতে চাইলে নতুনটা বসান' : 'Already set — paste a new one only to change it') : '123456789:AA…'}
            secure
            hint={bn ? 'Telegram-এ @BotFather → /mybots → আপনার বট → API Token থেকে কপি করুন। বসানোর পর এখানে আর দেখা যাবে না, কাউকে দেখাবেন না।' : 'Copy it from @BotFather → /mybots → your bot → API Token. It is never shown here again; do not share it.'}
          />
          <Field
            label={bn ? 'আপনার Telegram আইডি' : 'Your Telegram id'}
            value={tgOwnerId}
            onChangeText={(v) => setTgOwnerId(v.replace(/[০-৯]/gu, (x) => String('০১২৩৪৫৬৭৮৯'.indexOf(x))).replace(/\D/g, '').slice(0, 20))}
            placeholder={d.telegram.owner_set ? (bn ? 'বসানো আছে — বদলাতে চাইলে নতুনটা বসান' : 'Already set — paste a new one only to change it') : (bn ? 'যেমন: 123456789' : 'e.g. 123456789')}
            keyboardType="numeric"
            hint={bn ? 'বটকে /start, তারপর /id লিখলে যে সংখ্যাটা আসবে সেটা। এটা বসালে নির্দেশ ও জরুরি খবর শুধু আপনার কাছেই যাবে।' : 'Write /start then /id to the bot and put the number here, so commands and urgent news reach only you.'}
          />
          <View style={{ marginBottom: 8 }}>
            <AppButton
              icon="link-variant-plus"
              label={bn ? 'সংযোগ করুন' : 'Connect'}
              loading={tgConnecting}
              onPress={() => {
                if (!d.telegram.configured && !tgToken) {
                  showSnackbar(bn ? 'আগে বটের গোপন চাবিটা বসান: @BotFather → /mybots → আপনার বট → API Token থেকে কপি করুন।' : 'Paste the bot secret key first: @BotFather → /mybots → your bot → API Token.', 'warning');
                  return;
                }
                setTgConnecting(true);
                void va.connectTelegram({ ...(tgToken ? { bot_token: tgToken } : {}), ...(tgOwnerId ? { owner_id: tgOwnerId } : {}) })
                  .then(async (r) => {
                    setTgToken('');
                    setTgOwnerId('');
                    clearApiCache();
                    await info.reload();
                    showSnackbar(r.owner_set
                      ? (bn ? `✓ Telegram বট যুক্ত হয়েছে: @${r.bot ?? ''}` : `✓ Telegram connected: @${r.bot ?? ''}`)
                      : (bn ? `✓ বট যুক্ত হয়েছে: @${r.bot ?? ''}। এবার বটকে /id লিখে সংখ্যাটা উপরের ঘরে বসিয়ে আবার “সংযোগ করুন” চাপুন।` : `✓ Bot connected: @${r.bot ?? ''}. Now write /id to the bot and save the number above.`), 'success');
                  })
                  .catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e)))
                  .finally(() => setTgConnecting(false));
              }}
            />
          </View>
          <ToggleRow icon="send" label={bn ? 'টেলিগ্রাম চালু' : 'Telegram on'} value={d.settings.telegram.enabled} onChange={(v) => void save({ channels: { telegram: { enabled: v } } })} />
          <ToggleRow icon="robot-outline" label={bn ? 'বট নিজে উত্তর দেবে' : 'Bot replies by itself'} hint={bn ? 'বন্ধ থাকলে শুধু খসড়া তৈরি হবে, আপনি দেখে পাঠাবেন।' : 'Off means drafts only; you review and send.'} value={d.settings.telegram.auto} onChange={(v) => void save({ channels: { telegram: { auto: v } } })} />
        </Card>
      ) : null}
      {mod.auto === 'sms' && d ? (
        <Card icon="message-text-outline" title={bn ? 'SMS ও কল' : 'SMS and calls'}>
          <ToggleRow icon="message-text-outline"
            label={bn ? 'SMS-এ নিজে উত্তর (অনুমতি ঠিক থাকলে)' : 'Reply to SMS by itself (only with permission)'}
            hint={smsProof
              ? (bn ? 'শুরুতে বন্ধ থাকে। SMS পাওয়া ও পাঠানোর অনুমতি ঠিক আছে; চালু করলেই কেবল নিয়ম অনুযায়ী নিজে পাঠাবে। বন্ধ থাকলে খসড়া দেখে আপনি পাঠাবেন।' : 'Starts off. SMS receive and send permission is in place; only if you switch this on will it send by your rules. Off means drafts for you to review and send.')
              : d.settings.device.auto_sms
                ? (bn ? 'আগে চালু করা আছে, কিন্তু SMS পাওয়া ও পাঠানোর অনুমতি এখন ঠিক নেই—তাই এখন নিজে উত্তর চলবে না। অনুমতি দিন, অথবা বন্ধ করে খসড়া পথে রাখুন।' : 'This was switched on before, but SMS receive/send permission is not in place now — so self-replies will not run. Grant permission, or switch it off and use drafts.')
                : (bn ? 'শুরুতে বন্ধ থাকে। SMS পাওয়া ও পাঠানোর অনুমতি ঠিক না হলে চালু করা যাবে না; ততক্ষণ শুধু খসড়া তৈরি হবে, আপনি দেখে পাঠাবেন।' : 'Starts off. It cannot be switched on until SMS receive and send permission is in place; until then you only get drafts to review and send.')}
            value={d.settings.device.auto_sms}
            onChange={(v) => {
              if (v && !smsProof) { showSnackbar(bn ? 'আগে SMS পাওয়া ও পাঠানোর অনুমতি দিন। ততক্ষণ শুধু খসড়া তৈরি হবে।' : 'Grant SMS receive and send permission first. Until then, drafts only.', 'warning'); return; }
              void save({ channels: { device: { auto_sms: v } } });
            }} />
          {!smsProof ? <AppButton variant="secondary" label={bn ? 'SMS পাওয়া ও পাঠানোর অনুমতি দিন' : 'Allow receiving and sending SMS'} onPress={() => router.push('/setup' as never)} /> : null}
        </Card>
      ) : null}
      {/* Phone-app platforms are read-only (see the settings card above): read, inform, draft — never self-send. */}
      {mod.apps ? (
        <Card icon="apps" title={bn ? 'যে অ্যাপের বার্তা পড়া হবে' : 'Apps that are read'}>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textMuted, marginBottom: 4 }}>{bn ? 'এখানে শুধু বার্তা পড়ার সুইচ—এতে নিজে উত্তর চালু হয় না। বন্ধ করলে ওই অ্যাপের নতুন বার্তা আর এখানে আসবে না। আগের বার্তাগুলো থেকে যাবে।' : 'These switches only control reading messages — they never turn on self-replies. Turning an app off stops new messages from arriving here. Earlier ones stay.'}</Text>
          {mod.apps.map((a) => <ToggleRow key={a.pkg} label={bn ? a.bn : a.en} value={watched.has(a.pkg)} onChange={(v) => toggleApp(a.pkg, v)} />)}
          {!getStatus().notificationAccess ? <AppButton variant="secondary" label={bn ? 'বার্তা পড়ার অনুমতি দিন' : 'Allow reading messages'} onPress={() => router.push('/setup' as never)} /> : null}
        </Card>
      ) : null}

      {mod.custom ? (
        <Card icon="cellphone-message" title={bn ? 'নিজের যোগ করা অ্যাপ' : 'App you added'}>
          <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textSecondary }}>{bn ? 'এই অ্যাপটি আপনি নিজে যোগ করেছেন। এর বার্তা শুধু পড়ে জানানো হবে, নিজে উত্তর যাবে না; খসড়া দেখে আপনি পাঠাবেন। সরিয়ে দিলে এর নতুন বার্তা আর এখানে আসবে না।' : 'You added this app yourself. Its messages are read and reported only, with drafts for you to send. Removing it stops new messages from arriving here.'}</Text>
          <AppButton variant="secondary" icon="delete-outline" label={bn ? 'এই অ্যাপটি সরিয়ে দিন' : 'Remove this app'} onPress={() => {
            void (async () => {
              try {
                const next = customApps.filter((x) => x.key !== mod.key);
                await va.saveAssistantConfig({ custom_platforms: next });
                setCustomApps(next);
                const watched = new Set(getStatus().packages);
                (mod.apps ?? []).forEach((a) => watched.delete(a.pkg));
                setPackages([...watched]);
                showSnackbar(bn ? 'অ্যাপটি সরিয়ে দেওয়া হয়েছে' : 'App removed', 'success');
                router.replace('/channels' as never);
              } catch (e) {
                showSnackbar(e instanceof Error ? e.message : (bn ? 'সরানো যায়নি। আবার চেষ্টা করুন।' : 'Could not remove it. Please try again.'), errTone(e));
              }
            })();
          }} />
        </Card>
      ) : null}

      <Text style={{ fontSize: 17, fontWeight: '800', color: colors.textPrimary, marginTop: 6 }}>{bn ? 'সাম্প্রতিক কথোপকথন' : 'Recent conversations'}</Text>
      <ChipGroup<InboxView> value={view} options={VIEWS.map((v) => v.key)} labelOf={(k) => { const v = VIEWS.find((x) => x.key === k); return v ? (bn ? v.bn : v.en) : k; }} onChange={(v) => { if (v) { setView(v); setPage(1); } }} />
      <Field label={bn ? 'খুঁজুন' : 'Search'} value={q} onChangeText={setQ} placeholder={bn ? 'নাম বা নম্বর' : 'Name or number'} />
      <Status loading={list.loading && items.length === 0} error={items.length ? null : list.error} onRetry={list.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {!list.loading && !list.error && items.length === 0 ? <EmptyNote icon="inbox-outline" text={chatSearchEmpty(q, bn)} /> : null}
      <View style={{ gap: 12 }}>
        {items.map((c) => <ContactRow key={c.id} contact={c} onPress={openContact} />)}
      </View>
      {items.length < total ? <AppButton variant="secondary" label={bn ? 'আরও দেখুন' : 'Show more'} onPress={() => setPage((p) => p + 1)} /> : null}
    </Page>
  );
}
