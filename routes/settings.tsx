/**
 * SUMONIX AI — সেটিংস ও গাইড (1:1 with renderSettings() in docs/new impliment/sumonix-ai-app-final.html).
 * Top: "নীতিমালা ও সুরক্ষা কন্ট্রোল" — every row is real: a switch only where the server really has one
 * (urgent alerts, Telegram), and rules that can never be turned off say "সবসময় চালু" instead of a fake switch.
 * Then "অ্যাপিয়ারেন্স ও অ্যাক্সেসিবিলিটি" (reduce motion, language, day/night, text size, clear phone data,
 * safe logout). Everything from the old page stays below: quick setup links, automatic work, app lock + PIN,
 * backup, SMS history, alarm strength, phone-number sign-in, passkey, quiet nights, about, unpair, version.
 */
import { useEffect, useState } from 'react';
import * as LocalAuthentication from 'expo-local-authentication';
import { StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import {
  ChipScroll, ContextBadge, GlassCard, NocturneButton, NocturneSwitch, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import { NocturneIcon, type NocturneIconName } from '../src/ui/nocturne/NocturneIcons';
import { useAppPreferences } from '../src/app/AppPreferences';
import { SmsHistoryCard } from '../src/va/SmsHistoryCard';
import { BackupCard } from '../src/va/BackupCard';
import { va, type Limits, errTone } from '../src/va/api';
import { clearOfflineCache, useLoad } from '../src/va/hooks';
import { Page } from '../src/va/Page';
import { useShell } from '../src/va/shell';
import { THEME_OPTIONS, type ThemeChoice } from '../src/va/labels';
import { getStatus, passkeyRegister, setAlertLevels, testAlertLevel, unpair, unsentWarning } from '../modules/va-bridge';
import { APP_VERSION, SERVER } from '../src/va/config';
import { num } from '../src/va/bd';

type Lang = 'bn' | 'en';
const SIZES = ['0.9', '1', '1.1', '1.2'] as const;
const CAPS = ['3', '5', '8', '12'] as const;
const FROM = ['21:00', '22:00', '23:00', '00:00'] as const;
const TO = ['05:00', '06:00', '07:00', '08:00'] as const;
const LEVELS = ['0', '1', '2', '3'] as const;

/** One row: title + hint on the left, a switch (or an "always on" badge) on the right. */
function Row({ title, hint, value, onChange, locked, last }: { title: string; hint?: string; value?: boolean; onChange?: (v: boolean) => void; locked?: boolean; last?: boolean }) {
  const { bn, pal } = useNocturnePalette();
  return (
    <View style={[s.rowLine, { borderBottomWidth: last ? 0 : 1, borderBottomColor: pal.glassBorder }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.rowTitle, { color: pal.textPrimary }]}>{title}</Text>
        {hint ? <Text style={[s.meta, { color: pal.textSecondary }]}>{hint}</Text> : null}
      </View>
      {locked ? <ContextBadge tone="emerald" label={bn ? 'সবসময় চালু' : 'Always on'} /> : <NocturneSwitch value={!!value} onChange={(v) => onChange?.(v)} accessibilityLabel={title} />}
    </View>
  );
}

function Title({ children, color }: { children: string; color?: string }) {
  const { pal } = useNocturnePalette();
  return <Text style={[s.cardTitle, { color: color ?? pal.textPrimary }]}>{children}</Text>;
}

function Choice<T extends string>({ label, items, value, onChange }: { label: string; items: { key: T; label: string }[]; value?: T; onChange: (k: T) => void }) {
  const { pal } = useNocturnePalette();
  return (
    <View style={{ gap: 4 }}>
      <Text style={[s.meta, { color: pal.textSecondary }]}>{label}</Text>
      <ChipScroll items={items} value={value} onChange={onChange} />
    </View>
  );
}

function Input(props: React.ComponentProps<typeof TextInput>) {
  const { pal } = useNocturnePalette();
  return <TextInput placeholderTextColor={pal.textMuted} {...props} style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]} />;
}

/** Fingerprint / face sign-in: the phone makes its own passkey once (kept in the owner's Google account). */
function PasskeyCard() {
  const { bn, pal } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const r = await passkeyRegister(SERVER);
      if (r.ok) showSnackbar(bn ? 'হয়ে গেছে ✓ — পরের বার আঙুলের ছাপ বা মুখ দিয়ে ঢুকতে পারবেন' : 'Fingerprint sign-in created ✓', 'success');
      else if (!r.cancelled) showSnackbar(r.error || (bn ? 'বানানো যায়নি, আবার চেষ্টা করুন' : 'Could not create fingerprint sign-in'), 'danger');
    } finally { setBusy(false); }
  };
  return (
    <GlassCard style={{ gap: 8 }}>
      <Title>{bn ? 'আঙুলের ছাপ বা মুখ দিয়ে ঢোকা' : 'Sign in with fingerprint or face'}</Title>
      <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'একবার বানিয়ে নিলে ঢোকার সময় শুধু আঙুলের ছাপ বা মুখ লাগবে। এটি আপনার Google অ্যাকাউন্টে নিরাপদে থাকে।' : 'Create it once and sign in with just a fingerprint or face.'}</Text>
      <NocturneButton size="sm" disabled={busy} label={busy ? '…' : (bn ? 'এই ফোনে চালু করুন' : 'Create on this phone')} onPress={() => void make()} />
    </GlassCard>
  );
}

/** Sign in with a phone number as well as the e-mail: the number is saved on the server and only replaces the username. */
function LoginPhone() {
  const { bn, pal } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const cur = useLoad(() => va.loginPhone(), 'login-phone');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await va.setLoginPhone(phone); setPhone(''); await cur.reload(); showSnackbar(bn ? 'ফোন নম্বর সংরক্ষণ হয়েছে' : 'Phone number saved', 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };
  const ok = phone.replace(/\D/g, '').length >= 10;
  return (
    <GlassCard style={{ gap: 8 }}>
      <Title>{bn ? 'ফোন নম্বর দিয়ে ঢোকা' : 'Sign in with phone number'}</Title>
      <Text style={[s.body, { color: pal.textSecondary }]}>
        {cur.data?.set
          ? (bn ? `এখন সেট আছে: ${cur.data.masked}। ঢোকার সময় ইমেইলের জায়গায় এই নম্বর লিখলেও চলবে। পাসওয়ার্ড তবুও লাগবে।` : `Currently set: ${cur.data.masked}. The password is still needed.`)
          : (bn ? 'নম্বর সেট করলে ঢোকার সময় ইমেইলের জায়গায় নম্বর লিখলেও চলবে। পাসওয়ার্ড তবুও লাগবে।' : 'Set a number to use it instead of the e-mail. The password is still needed.')}
      </Text>
      <Input value={phone} onChangeText={(v) => setPhone(v.replace(/[^0-9+]/g, '').slice(0, 15))} keyboardType="numeric" placeholder="01XXXXXXXXX" />
      <NocturneButton size="sm" disabled={busy || !ok} label={bn ? 'সংরক্ষণ করুন' : 'Save'} onPress={() => void save()} />
    </GlassCard>
  );
}

/** How hard each kind of alert shakes and rings. Picking a level rings it once. */
function AlertStrength() {
  const { bn, pal } = useNocturnePalette();
  const [st, setSt] = useState(() => getStatus());
  const label = (v: string) => (v === '0' ? (bn ? 'বন্ধ' : 'Off') : v === '1' ? (bn ? 'কম' : 'Soft') : v === '2' ? (bn ? 'মাঝারি' : 'Medium') : (bn ? 'জোরে' : 'Strong'));
  const save = (u: number, i: number, n: number, vol: number) => { setAlertLevels(u, i, n, vol); setSt(getStatus()); };
  const rows: { key: 'alertUrgent' | 'alertImportant' | 'alertNormal'; bn: string; en: string }[] = [
    { key: 'alertUrgent', bn: 'জরুরি (পরিবার, দুর্ঘটনা…)', en: 'Urgent (family, emergency…)' },
    { key: 'alertImportant', bn: 'গুরুত্বপূর্ণ (ক্লায়েন্ট, ★ চিহ্নিত)', en: 'Important (clients, starred)' },
    { key: 'alertNormal', bn: 'সাধারণ নতুন বার্তা', en: 'Ordinary new messages' },
  ];
  return (
    <GlassCard style={{ gap: 10 }}>
      <Title>{bn ? 'অ্যালার্মের আওয়াজ ও কম্পন' : 'Alarm sound and vibration'}</Title>
      <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'কোন ধরনের বার্তায় ফোন কতটা কাঁপবে আর বাজবে, তা বেছে নিন। বেছে নিলেই একবার বেজে শোনাবে।' : 'Choose how much the phone shakes and rings. Picking one rings it once.'}</Text>
      {rows.map((r) => (
        <Choice<(typeof LEVELS)[number]> key={r.key} label={bn ? r.bn : r.en} items={LEVELS.map((v) => ({ key: v, label: label(v) }))} value={String(st[r.key]) as (typeof LEVELS)[number]}
          onChange={(v) => { const n = Number(v); save(r.key === 'alertUrgent' ? n : st.alertUrgent, r.key === 'alertImportant' ? n : st.alertImportant, r.key === 'alertNormal' ? n : st.alertNormal, st.alertVolume); testAlertLevel(n, st.alertVolume); }} />
      ))}
      <Choice<'1' | '2' | '3'> label={bn ? 'জরুরির আওয়াজ কত জোরে' : 'How loud for urgent'}
        items={(['1', '2', '3'] as const).map((v) => ({ key: v, label: v === '1' ? (bn ? 'আস্তে' : 'Low') : v === '2' ? (bn ? 'মাঝারি' : 'Medium') : (bn ? 'সর্বোচ্চ' : 'Max') }))}
        value={String(st.alertVolume) as '1' | '2' | '3'} onChange={(v) => { save(st.alertUrgent, st.alertImportant, st.alertNormal, Number(v)); testAlertLevel(st.alertUrgent, Number(v)); }} />
      <NocturneButton variant="secondary" size="sm" icon="bell" label={bn ? 'জরুরি অ্যালার্ম পরীক্ষা' : 'Test the urgent alarm'} onPress={() => testAlertLevel(st.alertUrgent, st.alertVolume)} />
    </GlassCard>
  );
}

export default function SettingsScreen() {
  const [confirm, setConfirm] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const [more, setMore] = useState(false);
  const db = useSQLiteContext();
  const { bn, pal, ctx } = useNocturnePalette();
  const p = useAppPreferences();
  const promptLogout = useShell((st) => st.promptLogout);
  const { showSnackbar } = useAppFeedback();
  const channels = useLoad(() => va.channels(), 'channels');
  const acfg = useLoad(() => va.assistantConfig(), 'assistant-config');
  const cfg = acfg.data?.config;
  const autoCfg = cfg?.automation;
  const limits = channels.data?.limits;
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [askOffPin, setAskOffPin] = useState(false);
  const [offPin, setOffPin] = useState('');
  // Fingerprint/face enrolment on this phone — the biometric switch only means something when the phone has one set up.
  const [bio, setBio] = useState<boolean | null>(null);
  useEffect(() => {
    void (async () => {
      try { setBio((await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())); }
      catch { setBio(false); }
    })();
  }, []);

  const saved = () => showSnackbar(bn ? 'সেটিংস সংরক্ষিত ✓' : 'Settings saved ✓', 'success');
  const saveCfg = async (patch: Record<string, unknown>) => {
    try { await va.saveAssistantConfig(patch); await acfg.reload(); saved(); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };
  const saveLimits = async (patch: Partial<Limits>) => {
    try { await va.saveConfig({ limits: patch }); await channels.reload(); saved(); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };
  const saveAuto = (patch: Record<string, unknown>) => saveCfg({ automation: { ...(autoCfg ?? {}), ...patch } });

  const turnOffLock = async () => {
    try {
      const has = await LocalAuthentication.hasHardwareAsync();
      const enrolled = has ? await LocalAuthentication.isEnrolledAsync() : false;
      if (!enrolled) { setAskOffPin(true); return; }
      const res = await LocalAuthentication.authenticateAsync({ promptMessage: bn ? 'তালা বন্ধ করতে পরিচয় যাচাই করুন' : 'Verify identity to turn off app lock', cancelLabel: bn ? 'বাতিল' : 'Cancel', disableDeviceFallback: true });
      if (!res.success) { setAskOffPin(true); showSnackbar(bn ? 'আঙুলের ছাপ মেলেনি — বর্তমান PIN দিয়ে বন্ধ করুন' : 'Verify current PIN to turn off lock', 'info'); return; }
      await p.setAppLockPin(null); setAskOffPin(false); setOffPin('');
      showSnackbar(bn ? 'অ্যাপের তালা বন্ধ করা হয়েছে' : 'App lock turned off', 'info');
    } catch { setAskOffPin(true); }
  };

  // Owner 2026-12-17: every setting in ONE place, in five plain groups — no switch hidden on another page.
  const groups: { title: string; links: { icon: NocturneIconName; title: string; sub: string; href: string }[] }[] = [
    { title: bn ? '১. সহকারী' : '1. Assistant', links: [
      { icon: 'list', title: bn ? 'নিয়ম ও অবস্থা' : 'Rules & status', sub: bn ? 'নিজে উত্তর না খসড়া, পরিবার ও ব্যবসার নিয়ম' : 'Auto or draft, family and business rules', href: '/rules' },
      { icon: 'cpu', title: bn ? 'অনলাইন বুদ্ধি' : 'Online brain', sub: bn ? 'বিনা খরচের চাবি — একটা না চললে অন্যটা' : 'Free keys — one fails, the next answers', href: '/ai' },
      { icon: 'ai', title: bn ? 'ফোনের নিজের বুদ্ধি' : 'Phone brain', sub: bn ? 'পরীক্ষায় পাস করলে তবেই যুক্ত হয়' : 'Connected only after it passes a test', href: '/ondevice' },
    ] },
    { title: bn ? '২. সংযোগ' : '2. Connections', links: [
      { icon: 'whatsapp', title: bn ? 'WhatsApp Business' : 'WhatsApp Business', sub: bn ? 'একমাত্র বার্তার মাধ্যম — চালু বা বন্ধ' : 'The only message channel — on or off', href: '/channels' },
      { icon: 'send', title: bn ? 'Telegram বট সংযোগ করুন' : 'Connect Telegram bot', sub: bn ? 'এক ট্যাপে বটের বার্তা আসার পথ চালু করুন' : 'Turn on the Telegram link', href: '/m/telegram' },
    ] },
    { title: bn ? '৩. ফোন' : '3. Phone', links: [
      { icon: 'check', title: bn ? 'ফোনের অনুমতি' : 'Phone permissions', sub: bn ? 'বার্তা পড়া ও নিজে পাঠানোর অনুমতি' : 'Read and send permissions', href: '/setup' },
      { icon: 'shield', title: bn ? 'Vivo ব্যাটারি সাজানো' : 'Vivo battery setup', sub: bn ? 'অ্যাপ যেন পেছনে বন্ধ না হয়' : 'So the app keeps running', href: '/vivo-setup' },
      { icon: 'bell', title: bn ? 'সব ঠিক আছে কি না' : 'Is everything OK?', sub: bn ? 'সমস্যা থাকলে এক চাপে ঠিক করুন' : 'Find and fix problems', href: '/health' },
    ] },
    { title: bn ? '৪. তালা ও গোপনীয়তা' : '4. Lock & privacy', links: [
      { icon: 'shield', title: bn ? 'অ্যাপের তালা' : 'App lock', sub: bn ? 'PIN বা আঙুলের ছাপ' : 'PIN or fingerprint', href: '/lock-setup' },
    ] },
    { title: bn ? '৫. সাহায্য ও পরীক্ষা' : '5. Help & tests', links: [
      { icon: 'bookmark', title: bn ? 'অ্যাপ চেনানো' : 'App tour', sub: bn ? 'কোন পাতায় কী আছে' : 'What is where', href: '/tour' },
      { icon: 'list', title: bn ? '৫০০ পরীক্ষা' : '500 tests', sub: bn ? 'কোন কথায় কী উত্তর দেবে' : 'How it answers each case', href: '/simulate' },
      { icon: 'grid', title: bn ? 'অ্যাপ সম্পর্কে' : 'About', sub: bn ? 'সংস্করণ ও তথ্য' : 'Version & info', href: '/about' },
    ] },
  ];


  return (
    <Page title={bn ? 'সেটিংস' : 'Settings'} subtitle={bn ? 'সব সেটিং এক জায়গায়' : 'Every setting in one place'}>
      <GlassCard style={{ gap: 2 }}>
        {groups.map((g) => (<View key={g.title} style={{ gap: 6, marginBottom: 8 }}>
        <Title>{g.title}</Title>
        {g.links.map((it) => (
          <GlassCard key={it.href} onPress={() => router.push(it.href as never)} accessibilityLabel={it.title} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, marginTop: 6 }}>
            <View style={[s.iconBox, { backgroundColor: ctx.emerald.soft, borderColor: ctx.emerald.border }]}><NocturneIcon name={it.icon} size={17} color={ctx.emerald.hi} /></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[s.rowTitle, { color: pal.textPrimary }]}>{it.title}</Text>
              <Text style={[s.meta, { color: pal.textSecondary }]}>{it.sub}</Text>
            </View>
            <Text style={{ color: pal.textMuted, fontSize: 16 }}>›</Text>
          </GlassCard>
        ))}
        </View>))}
      </GlassCard>
      <GlassCard style={{ gap: 2 }}>
        <Title>{bn ? 'নীতিমালা ও সুরক্ষা কন্ট্রোল' : 'Policy & safety controls'}</Title>
        <Row locked title={bn ? 'মালিকের সাথে প্রধান ভাষা সিলেটি' : 'Understands and speaks your Sylheti'} hint={bn ? 'কঠিন বিষয় সিলেটিতে সহজ করে বুঝাবে।' : 'Explains hard things simply in Sylheti.'} />
        <Row locked title={bn ? 'গ্রাহকের ভাষাভিত্তিক উত্তর (সিলেটি/বাংলা/EN)' : 'Reply in each person’s language'} hint={bn ? 'গ্রাহকের ভাষা অনুযায়ী স্বাভাবিক উত্তর।' : 'Learned from chats; your choice wins.'} />
        <Row locked title={bn ? 'ব্যক্তিগত ও ABO-র কথা সম্পূর্ণ আলাদা' : 'Personal and ABO kept strictly apart'} hint={bn ? 'মালিকের অনুমতি ছাড়া এক মোডের তথ্য অন্য মোডে নয়।' : 'Nothing crosses over without your OK.'} />
        <Row locked title={bn ? 'WhatsApp Business-এর সাথে সংযোগ' : 'Link with WhatsApp Business'} hint={bn ? 'আপনার WhatsApp Business অ্যাপ আগের মতোই চলবে।' : 'Your WhatsApp Business app keeps working as before.'} />
        <Row title={bn ? 'জরুরি খবর সাথে সাথে জানানো' : 'Tell me urgent news at once'} hint={bn ? 'বন্ধ করলে জরুরি খবরও শুধু তালিকায় থাকবে।' : 'Off: urgent news only waits in the list.'}
          value={cfg?.notify?.urgent ?? true} onChange={(v) => void saveCfg({ notify: { ...(cfg?.notify ?? {}), urgent: v } })} />
        <Row last title={bn ? 'Telegram বিকল্প Owner Alert চ্যানেল' : 'Telegram as backup alert channel'} hint={bn ? 'কানেক্টর বিচ্ছিন্ন হলে মালিককে জরুরি Alert।' : 'If the link drops, you are told on Telegram.'}
          value={cfg?.channels?.telegram?.enabled ?? false} onChange={(v) => void saveCfg({ channels: { ...(cfg?.channels ?? {}), telegram: { ...(cfg?.channels?.telegram ?? {}), enabled: v } } })} />
      </GlassCard>

      <GlassCard style={{ gap: 10 }}>
        <Title>{bn ? 'অ্যাপিয়ারেন্স ও অ্যাক্সেসিবিলিটি' : 'Appearance & accessibility'}</Title>
        <Row last title={bn ? 'Reduced Motion (অ্যানিমেশন কমান)' : 'Reduced motion'} value={p.reduceMotion} onChange={(v) => void p.setReduceMotion(v)} />
        <Choice<Lang> label={bn ? 'ভাষা' : 'Language'} items={[{ key: 'bn', label: 'বাংলা' }, { key: 'en', label: 'English' }]} value={p.language} onChange={(l) => void p.setLanguage(l)} />
        <Choice<ThemeChoice> label={bn ? 'দিন ও রাত' : 'Day and night'} items={THEME_OPTIONS.map((t) => ({ key: t.value, label: bn ? t.bn : t.en }))} value={p.themeSetting} onChange={(t) => void p.setThemeMode(t)} />
        <Choice<(typeof SIZES)[number]> label={bn ? 'লেখার মাপ' : 'Text size'} value={String(p.textScale) as (typeof SIZES)[number]}
          items={SIZES.map((v) => ({ key: v, label: v === '0.9' ? (bn ? 'ছোট' : 'Small') : v === '1' ? (bn ? 'স্বাভাবিক' : 'Normal') : v === '1.1' ? (bn ? 'বড়' : 'Large') : (bn ? 'আরও বড়' : 'Larger') }))}
          onChange={(v) => void p.setTextScale(Number(v))} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <NocturneButton variant="secondary" size="sm" label={bn ? 'ডেটা রিসেট' : 'Clear phone data'} onPress={() => setAskReset(true)} style={{ flex: 1 }} />
          <NocturneButton variant="danger" size="sm" label={bn ? 'নিরাপদ লগআউট' : 'Safe logout'} onPress={promptLogout} style={{ flex: 1 }} />
        </View>
      </GlassCard>


      <GlassCard style={{ gap: 2 }}>
        <Title>{bn ? 'নিজে নিজে কাজ' : 'Automatic work'}</Title>
        <Row title={bn ? 'পুরোনো বিজ্ঞাপন নিজে পরিষ্কার' : 'Clean old ads by itself'} hint={bn ? '৩ দিনের পুরোনো বিজ্ঞাপন ও অফার নিজে থেকেই সরে যাবে।' : 'Old ads clear by themselves after 3 days.'} value={autoCfg?.auto_spam_clean ?? true} onChange={(v) => void saveAuto({ auto_spam_clean: v })} />
        <Row title={bn ? 'উত্তর দিলে কাজ শেষ ধরা' : 'Finish the task when you reply'} hint={bn ? 'আপনি নিজে উত্তর দিলে বা কল ফেরত দিলে বাকি কাজ নিজেই শেষ হয়ে যাবে।' : 'Open tasks finish when you reply or call back.'} value={autoCfg?.auto_callback_done ?? true} onChange={(v) => void saveAuto({ auto_callback_done: v })} />
        <Row last title={bn ? 'প্রতিদিন সকালের সারাংশ' : 'Morning summary every day'} hint={bn ? 'প্রতিদিন সকালে জরুরি বার্তা ও কাজের সারাংশ দ্বিতীয় WhatsApp ও Telegram-এ যাবে।' : 'Morning summary to the second WhatsApp and Telegram.'} value={autoCfg?.daily_briefing ?? true} onChange={(v) => void saveAuto({ daily_briefing: v })} />
      </GlassCard>

      <GlassCard tone="ocean" style={{ gap: 8 }}>
        <Title color="#7DD3FC">{bn ? 'সুরক্ষা' : 'Safety'}</Title>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <ContextBadge tone={p.appLockEnabled ? 'emerald' : 'gold'} label={p.appLockEnabled ? (bn ? 'তালা চালু ✓' : 'Lock on ✓') : (bn ? 'তালা বন্ধ' : 'Lock off')} />
          <ContextBadge tone={p.blockScreenshots ? 'emerald' : 'muted'} label={p.blockScreenshots ? (bn ? 'স্ক্রিনশট লুকানো ✓' : 'Screen hidden ✓') : (bn ? 'স্ক্রিনশট খোলা' : 'Screen visible')} />
        </View>
        <Row title={bn ? 'ছবি তোলা ও সাম্প্রতিক অ্যাপে লুকান' : 'Hide from screenshots and recents'} hint={bn ? 'চালু থাকলে ব্যাংক ও ব্যক্তিগত চ্যাটের স্ক্রিনশট কেউ তুলতে পারবে না।' : 'Nobody can capture your chats.'} value={p.blockScreenshots} onChange={(v) => void p.setBlockScreenshots(v)} />
        <Row last title={bn ? 'আঙুলের ছাপ বা মুখ দিয়ে খোলা' : 'Open with fingerprint / face'}
          hint={bio === false ? (bn ? 'এই ফোনে আঙুলের ছাপ বা ফেস আনলক সেট করা নেই। আগে ফোনের সেটিংসে গিয়ে সেট করুন।' : 'No fingerprint or face set up on this phone yet.') : (bn ? 'চালু থাকলে অ্যাপ খুলতে PIN-এর বদলে আঙুলের ছাপ বা মুখ চলবে।' : 'When on, fingerprint/face opens the app instead of the PIN.')}
          value={bio === true && p.appLockBiometric} onChange={(v) => { if (bio === true) void p.setAppLockBiometric(v); }} />
        <Text style={[s.rowTitle, { color: pal.textPrimary }]}>{p.appLockEnabled ? (bn ? 'অ্যাপের তালা চালু আছে (PIN ও আঙুলের ছাপ)' : 'App lock is on') : (bn ? 'অ্যাপের তালা বন্ধ আছে' : 'App lock is off')}</Text>
        <Input value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secureTextEntry placeholder={bn ? 'নতুন PIN (৪–৮ সংখ্যা)' : 'New PIN (4–8 digits)'} />
        <Input value={pinAgain} onChangeText={(v) => setPinAgain(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secureTextEntry placeholder={bn ? 'একই PIN আবার লিখুন' : 'Repeat the PIN'} />
        {pinAgain.length > 0 && pin !== pinAgain ? <Text style={[s.meta, { color: ctx.danger.hi }]}>{bn ? 'দুটো PIN মিলছে না, আবার লিখুন' : 'The two PINs do not match'}</Text> : null}
        <NocturneButton size="sm" variant="ocean" label={p.appLockEnabled ? (bn ? 'PIN বদলান' : 'Change PIN') : (bn ? 'অ্যাপের তালা চালু করুন' : 'Turn on app lock')} disabled={pin.length < 4 || pin !== pinAgain}
          onPress={() => { void p.setAppLockPin(pin).then(() => { setPin(''); setPinAgain(''); showSnackbar(bn ? 'অ্যাপের তালা চালু হয়েছে' : 'App lock is on', 'success'); }); }} />
        {p.appLockEnabled ? <NocturneButton variant="secondary" size="sm" label={bn ? 'অ্যাপের তালা বন্ধ করুন' : 'Turn off app lock'} onPress={() => void turnOffLock()} /> : null}
        {p.appLockEnabled && askOffPin ? (
          <View style={{ gap: 6 }}>
            <Input value={offPin} onChangeText={(v) => setOffPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secureTextEntry placeholder={bn ? 'বন্ধ করতে বর্তমান PIN দিন' : 'Enter current PIN'} />
            <NocturneButton variant="danger" size="sm" label={bn ? 'PIN যাচাই করে লক বন্ধ করুন' : 'Verify PIN & turn off'} disabled={offPin.length < 4}
              onPress={() => {
                void (async () => {
                  const ok = await p.verifyAppLockPin(offPin);
                  if (!ok) { setOffPin(''); showSnackbar(bn ? 'ভুল PIN — তালা চালুই আছে' : 'Wrong PIN — app lock kept on', 'danger'); return; }
                  await p.setAppLockPin(null); setAskOffPin(false); setOffPin('');
                  showSnackbar(bn ? 'অ্যাপের তালা বন্ধ করা হয়েছে' : 'App lock turned off', 'info');
                })();
              }} />
          </View>
        ) : null}
      </GlassCard>

      <BackupCard />

      <NocturneButton variant="ghost" label={more ? (bn ? 'কম দেখুন ▲' : 'Show less ▲') : (bn ? 'আরও দেখুন (অ্যালার্ম, ঢোকা, SMS ও ফোন) ▼' : 'More (alarms, sign-in, SMS & phone) ▼')} onPress={() => setMore(!more)} />
      {more ? (
        <View style={{ gap: 12 }}>
          <SmsHistoryCard />
          <AlertStrength />
          <LoginPhone />
          <PasskeyCard />
          <GlassCard style={{ gap: 10 }}>
            <Title>{bn ? 'জরুরি অ্যালার্ম ও রাতের নীরবতা' : 'Urgent alarms and quiet nights'}</Title>
            {limits ? (
              <>
                <Choice<(typeof CAPS)[number]> label={bn ? 'দিনে সর্বোচ্চ জরুরি জানান' : 'Max urgent alerts a day'} items={CAPS.map((c) => ({ key: c, label: num(c, bn) }))} value={String(limits.urgent_per_day) as (typeof CAPS)[number]} onChange={(c) => void saveLimits({ urgent_per_day: Number(c) })} />
                <Choice<(typeof FROM)[number]> label={bn ? 'রাতে চুপ থাকা শুরু' : 'Quiet time starts'} items={FROM.map((c) => ({ key: c, label: num(c, bn) }))} value={limits.quiet_from as (typeof FROM)[number]} onChange={(c) => void saveLimits({ quiet_from: c })} />
                <Choice<(typeof TO)[number]> label={bn ? 'চুপ থাকার সময় শেষ' : 'Quiet time ends'} items={TO.map((c) => ({ key: c, label: num(c, bn) }))} value={limits.quiet_to as (typeof TO)[number]} onChange={(c) => void saveLimits({ quiet_to: c })} />
                <Row last title={bn ? 'চুপ থাকার সময়ে শুধু সবচেয়ে জরুরি' : 'Only the most urgent in quiet time'} hint={bn ? 'বাকি খবর সকালে একসাথে পাবেন।' : 'Everything else waits until morning.'} value={limits.quiet_urgent_only} onChange={(v) => void saveLimits({ quiet_urgent_only: v })} />
              </>
            ) : <Text style={[s.body, { color: pal.textSecondary }]}>{channels.error ?? (bn ? 'তথ্য আসছে…' : 'Loading…')}</Text>}
          </GlassCard>
          <GlassCard style={{ gap: 8 }}>
            <Title>{bn ? 'এই ফোন ও সংস্করণ' : 'This phone and version'}</Title>
            <NocturneButton variant="secondary" size="sm" label={bn ? 'অ্যাপ সম্পর্কে' : 'About the app'} onPress={() => router.push('/about' as never)} />
            <NocturneButton variant="danger" size="sm" label={bn ? 'এই ফোনের সংযোগ বিচ্ছিন্ন করুন' : 'Unpair this phone'} onPress={() => setConfirm(true)} />
            <Text style={[s.body, { color: pal.textSecondary }]}>
              {bn ? 'অন্য কোনো ফোন হারিয়ে গেলে: নিজের Telegram বটে /phones লিখুন, সেই ফোনের পাশে “বাতিল করুন” চাপুন। সেটি সঙ্গে সঙ্গে আর কিছু দেখতে বা পাঠাতে পারবে না।' : 'Lost another phone? Send /phones to your own Telegram bot and tap “revoke” next to it.'}
            </Text>
            <Text style={[s.meta, { color: pal.textMuted }]}>{bn ? 'সংস্করণ' : 'Version'} {num(APP_VERSION, bn)}</Text>
          </GlassCard>
        </View>
      ) : null}

      <AppConfirmDialog visible={askReset} icon="delete-outline" title={bn ? 'ফোনে জমা পুরোনো তথ্য মুছবেন?' : 'Clear data kept on this phone?'}
        description={bn ? 'শুধু এই ফোনে রাখা পুরোনো কপি মুছবে; সার্ভারের বার্তা, নিয়ম ও আপনার পছন্দ যেমন আছে থাকবে। পরে সব আবার নতুন করে আসবে।' : 'Only the copy on this phone is cleared; messages, rules and choices on the server stay.'}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'মুছুন' : 'Clear'} onCancel={() => setAskReset(false)}
        onConfirm={async () => { setAskReset(false); await clearOfflineCache(db); showSnackbar(bn ? 'ফোনের জমা তথ্য মোছা হয়েছে' : 'Phone data cleared', 'success'); }} />
      <AppConfirmDialog visible={confirm} danger icon="link-off" title={bn ? 'সংযোগ বিচ্ছিন্ন করবেন?' : 'Unpair this phone?'}
        description={(bn ? 'এই ফোন থেকে আর বার্তা যাবে না, জরুরি জানানও আসবে না। আবার জোড়া লাগাতে নতুন কোড লাগবে।' : 'This phone will stop sending messages and will not get urgent alerts. You need a new code to pair again.') + unsentWarning(bn)}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'বিচ্ছিন্ন করুন' : 'Unpair'} onCancel={() => setConfirm(false)}
        onConfirm={async () => { setConfirm(false); try { await va.logout(); } catch { /* offline: still sign out here */ } await clearOfflineCache(db); unpair(); router.replace('/login' as never); }} />
    </Page>
  );
}

const s = StyleSheet.create({
  cardTitle: { fontSize: 14.5, lineHeight: 21, fontFamily: fonts.displayBold, marginBottom: 2 },
  rowLine: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  rowTitle: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold },
  body: { fontSize: 11.8, lineHeight: 17, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.medium },
  iconBox: { width: 34, height: 34, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, fontSize: 13, fontFamily: fonts.medium },
});
