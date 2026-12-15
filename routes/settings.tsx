import { useEffect, useState } from 'react';
import * as LocalAuthentication from 'expo-local-authentication';
import { SmsHistoryCard } from '../src/va/SmsHistoryCard';
import { BackupCard } from '../src/va/BackupCard';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { Card, ChipGroup, Field, MoreBox, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppPreferences } from '../src/app/AppPreferences';
import { useSQLiteContext } from 'expo-sqlite';
import { va, type Limits, errTone } from '../src/va/api';
import { clearOfflineCache, useLoad } from '../src/va/hooks';
import { Page } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { InfoHint } from '../src/va/InfoHint';
import { DesignPicker } from '../src/va/DesignPicker';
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

/** Fingerprint / face sign-in: the phone makes its own passkey once (kept in the owner's Google account), then login needs only a touch. */
function PasskeyCard() {
  const { bn } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const r = await passkeyRegister(SERVER);
      if (r.ok) showSnackbar(bn ? 'হয়ে গেছে ✓ — পরের বার আঙুলের ছাপ বা মুখ দিয়ে ঢুকতে পারবেন' : 'Fingerprint sign-in created ✓ — next time sign in with fingerprint or face', 'success');
      else if (!r.cancelled) showSnackbar(r.error || (bn ? 'বানানো যায়নি, আবার চেষ্টা করুন' : 'Could not create fingerprint sign-in'), 'danger');
    } finally { setBusy(false); }
  };
  return (
    <Card icon="fingerprint" title={bn ? 'আঙুলের ছাপ বা মুখ দিয়ে ঢোকা' : 'Sign in with fingerprint or face'}>
      <Text style={{ lineHeight: 22, marginBottom: 8 }}>{bn ? 'কী করবেন: একবার বানিয়ে নিলে লগইনে শুধু আঙুলের ছাপ বা মুখ লাগবে। এটি আপনার Google অ্যাকাউন্টে নিরাপদে থাকে।' : 'Create it once and sign in with just a fingerprint or face. It stays safely in your Google account.'}</Text>
      <AppButton icon="fingerprint" label={bn ? 'এই ফোনে চালু করুন' : 'Create fingerprint sign-in on this phone'} loading={busy} onPress={() => void make()} accessibilityLabel={bn ? 'এই ফোনে চালু করুন' : 'Create fingerprint sign-in on this phone'} />
    </Card>
  );
}

/** Sign in with a phone number as well as the e-mail: the number is saved on the server and only replaces the username. */
function LoginPhone() {
  const { bn } = useKit();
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
    <Card icon="phone-outline" title={bn ? 'ফোন নম্বর দিয়ে ঢোকা' : 'Sign in with phone number'}>
      <InfoHint text={
        cur.data?.set
          ? (bn ? `এখন সেট আছে: ${cur.data.masked}। লগইনের সময় ইমেইলের জায়গায় এই নম্বর লিখলেও চলবে। পাসওয়ার্ড তবুও লাগবে।` : `Currently set: ${cur.data.masked}. You can type this number instead of the e-mail when signing in. The password is still needed.`)
          : (bn ? 'নম্বর সেট করলে লগইনের সময় ইমেইলের জায়গায় নম্বর লিখলেও চলবে। পাসওয়ার্ড তবুও লাগবে।' : 'Set a number to use it instead of the e-mail when signing in. The password is still needed.')} />
      {cur.data?.set ? <Text style={{ marginBottom: 6, fontWeight: '700' }}>{bn ? `সেট আছে: ${cur.data.masked}` : `Set: ${cur.data.masked}`}</Text> : null}
      <Field label={bn ? 'মোবাইল নম্বর' : 'Mobile number'} value={phone} onChangeText={(v) => setPhone(v.replace(/[^0-9+]/g, '').slice(0, 15))} keyboardType="numeric" placeholder="01XXXXXXXXX" />
      <AppButton label={bn ? 'সংরক্ষণ করুন' : 'Save'} icon="content-save-outline" loading={busy} disabled={!ok} onPress={() => void save()} />
    </Card>
  );
}

/** How hard each kind of alert shakes and rings. Test buttons let you feel it before you choose. */
function AlertStrength() {
  const { bn } = useKit();
  const [s, setS] = useState(() => getStatus());
  const label = (v: string) => (v === '0' ? (bn ? 'বন্ধ' : 'Off') : v === '1' ? (bn ? 'কম' : 'Soft') : v === '2' ? (bn ? 'মাঝারি' : 'Medium') : (bn ? 'জোরে' : 'Strong'));
  const save = (u: number, i: number, n: number, vol: number) => { setAlertLevels(u, i, n, vol); setS(getStatus()); };
  const rows: { key: 'alertUrgent' | 'alertImportant' | 'alertNormal'; bn: string; en: string }[] = [
    { key: 'alertUrgent', bn: 'জরুরি (পরিবার, দুর্ঘটনা…)', en: 'Urgent (family, emergency…)' },
    { key: 'alertImportant', bn: 'গুরুত্বপূর্ণ (ক্লায়েন্ট, ★ চিহ্নিত)', en: 'Important (clients, starred)' },
    { key: 'alertNormal', bn: 'সাধারণ নতুন বার্তা', en: 'Ordinary new messages' },
  ];
  return (
    <Card icon="vibrate" title={bn ? 'অ্যালার্মের আওয়াজ ও কম্পন' : 'Alarm sound and vibration'}>
      <InfoHint text={bn ? 'কী করবেন: কোন ধরনের বার্তায় ফোন কতটা কাঁপবে আর বাজবে, তা বেছে নিন। বেছে নিলেই একবার বেজে শোনাবে।' : 'Choose how much the phone shakes and rings for each kind of message. Press “Test” to feel it now.'} />
      {rows.map((r) => (
        <View key={r.key} style={{ marginBottom: 8 }}>
          <ChipGroup<(typeof LEVELS)[number]> label={bn ? r.bn : r.en} options={LEVELS} value={String(s[r.key]) as (typeof LEVELS)[number]} labelOf={label}
            onChange={(v) => { if (!v) return; const n = Number(v); save(r.key === 'alertUrgent' ? n : s.alertUrgent, r.key === 'alertImportant' ? n : s.alertImportant, r.key === 'alertNormal' ? n : s.alertNormal, s.alertVolume); testAlertLevel(n, s.alertVolume); }} />
        </View>
      ))}
      <ChipGroup<'1' | '2' | '3'> label={bn ? 'জরুরির আওয়াজ কত জোরে' : 'How loud for urgent'} options={['1', '2', '3']} value={String(s.alertVolume) as '1' | '2' | '3'} labelOf={(v) => (v === '1' ? (bn ? 'আস্তে' : 'Low') : v === '2' ? (bn ? 'মাঝারি' : 'Medium') : (bn ? 'সর্বোচ্চ' : 'Max'))}
        onChange={(v) => { if (v) { save(s.alertUrgent, s.alertImportant, s.alertNormal, Number(v)); testAlertLevel(s.alertUrgent, Number(v)); } }} />
      <View style={{ marginTop: 8 }}><AppButton variant="secondary" icon="vibrate" label={bn ? 'জরুরি অ্যালার্ম পরীক্ষা' : 'Test the urgent alarm'} onPress={() => testAlertLevel(s.alertUrgent, s.alertVolume)} /></View>
    </Card>
  );
}

export default function SettingsScreen() {
  const [confirm, setConfirm] = useState(false);
  const db = useSQLiteContext();
  const { bn, colors } = useKit();
  const p = useAppPreferences();
  const { showSnackbar } = useAppFeedback();
  const channels = useLoad(() => va.channels(), 'channels');
  const acfg = useLoad(() => va.assistantConfig(), 'assistant-config');
  const autoCfg = acfg.data?.config.automation;
  const limits = channels.data?.limits;
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [askOffPin, setAskOffPin] = useState(false);
  // Fingerprint/face enrolment on this phone — the app-lock biometric switch below only
  // means something when the phone itself has one set up (same check as lock-setup).
  const [bio, setBio] = useState<boolean | null>(null);
  useEffect(() => {
    void (async () => {
      try { setBio((await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())); }
      catch { setBio(false); }
    })();
  }, []);
  const [offPin, setOffPin] = useState('');

  const saveLimits = async (patch: Partial<Limits>) => {
    try { await va.saveConfig({ limits: patch }); await channels.reload(); showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };

  const saveAuto = async (patch: Record<string, unknown>) => {
    try { await va.saveAssistantConfig({ automation: { ...(autoCfg ?? {}), ...patch } }); await acfg.reload(); showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
  };

  return (
    <Page title={bn ? 'সেটিংস' : 'Settings'} subtitle={bn ? 'অ্যাপের পছন্দ ও সুরক্ষা' : 'Preferences and safety'}>
      <Hero icon="cog-outline" eyebrow={bn ? 'সেটিং ও হিসাব' : 'Settings'} title={bn ? 'সব পছন্দ এক জায়গায়' : 'Everything in one place'} subtitle={bn ? 'কী করবেন: দরকারি সুইচ বদলালেই সঙ্গে সঙ্গে সংরক্ষণ হয়ে যাবে।' : 'Change a switch and it saves right away.'} />
      <Card icon="rocket-launch-outline" title={bn ? 'মালিকের দ্রুত সাজানো' : 'Owner quick setup'}>
        {[
          { icon: 'brain' as const, title: bn ? 'AI চাবি যোগ করুন' : 'Add AI keys', sub: bn ? 'ফ্রি Gemini বা OpenRouter চাবি বসালে সহকারী সবসময় সচল থাকবে' : 'Keep multiple free AI keys active', href: '/ai' },
          { icon: 'send-circle-outline' as const, title: bn ? 'Telegram বট সংযোগ করুন' : 'Connect Telegram bot', sub: bn ? 'এক ট্যাপে বটের বার্তা আসার পথ চালু করুন' : 'Turn on the Telegram connection in 1 tap', href: '/m/telegram' },
          { icon: 'battery-charging' as const, title: bn ? 'Vivo ব্যাটারি সাজানো' : 'Vivo battery setup', sub: bn ? 'অ্যাপ না খুললেও ২–৩ দিন পেছনে চলবে' : 'Keep running for days in background', href: '/vivo-setup' },
          { icon: 'robot-outline' as const, title: bn ? 'সব চালু/বন্ধ সুইচ ও নিয়ম' : 'All on/off switch & rules', sub: bn ? 'সহকারী চালু/খসড়া এবং পরিবার ও ব্যবসার নিয়ম' : 'Assistant on/drafts and chat rules', href: '/rules' },
        ].map((item, idx) => (
          <Pressable
            key={item.href}
            accessibilityRole="button"
            onPress={() => router.push(item.href as never)}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingVertical: 8, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: colors.border, opacity: pressed ? 0.75 : 1 }]}
          >
            <View style={{ width: 34, height: 34, borderRadius: 11, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={item.icon} size={18} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: colors.textPrimary }}>{item.title}</Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary }}>{item.sub}</Text>
            </View>
            <AppIcon name="chevron-right" size={18} color={colors.textMuted} />
          </Pressable>
        ))}
      </Card>
      <Card icon="auto-fix" title={bn ? 'নিজে নিজে কাজ' : 'Automatic work'}>
        <ToggleRow icon="broom" label={bn ? 'পুরোনো বিজ্ঞাপন নিজে পরিষ্কার' : 'Clean old ads by itself'} hint={bn ? '৩ দিনের পুরোনো বিজ্ঞাপন ও অফার নিজে থেকেই সরে যাবে।' : 'Old ads and offers clear by themselves after 3 days.'} value={autoCfg?.auto_spam_clean ?? true} onChange={(v) => void saveAuto({ auto_spam_clean: v })} />
        <ToggleRow icon="phone-check-outline" label={bn ? 'উত্তর দিলে কাজ শেষ ধরা' : 'Finish the task when you reply'} hint={bn ? 'আপনি নিজে উত্তর দিলে বা কল ফেরত দিলে বাকি কাজ নিজেই শেষ হয়ে যাবে।' : 'Open tasks finish by themselves when you reply or call back.'} value={autoCfg?.auto_callback_done ?? true} onChange={(v) => void saveAuto({ auto_callback_done: v })} />
        <ToggleRow icon="weather-sunny" label={bn ? 'প্রতিদিন সকালের সারাংশ' : 'Morning summary every day'} hint={bn ? 'প্রতিদিন সকালে জরুরি বার্তা ও কাজের সারাংশ দ্বিতীয় WhatsApp ও Telegram-এ যাবে।' : 'Sends the morning summary to the second WhatsApp and Telegram.'} value={autoCfg?.daily_briefing ?? true} onChange={(v) => void saveAuto({ daily_briefing: v })} />
      </Card>

      <Card icon="translate" title={bn ? 'ভাষা' : 'Language'}>
        <ChipGroup<Lang> options={['bn', 'en']} value={p.language} labelOf={(l) => (l === 'bn' ? 'বাংলা' : 'English')} onChange={(l) => { if (l) void p.setLanguage(l); }} />
      </Card>

      <Card icon="palette-swatch-outline" title={bn ? 'অ্যাপের রং' : 'App colours'}>
        <DesignPicker />
      </Card>

      <Card icon="palette-outline" title={bn ? 'দিন, রাত ও লেখার মাপ' : 'Day, night and text size'}>
        <ChipGroup<ThemeChoice> label={bn ? 'কখন কেমন দেখাবে' : 'How it looks'} options={THEME_OPTIONS.map((t) => t.value)} value={p.themeSetting} labelOf={(v) => { const t = THEME_OPTIONS.find((x) => x.value === v); return t ? (bn ? t.bn : t.en) : v; }} onChange={(t) => { if (t) void p.setThemeMode(t); }} />
        <ChipGroup<(typeof SIZES)[number]> label={bn ? 'লেখার মাপ' : 'Text size'} options={SIZES} value={String(p.textScale) as (typeof SIZES)[number]}
          labelOf={(s) => (s === '0.9' ? (bn ? 'ছোট' : 'Small') : s === '1' ? (bn ? 'স্বাভাবিক' : 'Normal') : s === '1.1' ? (bn ? 'বড়' : 'Large') : (bn ? 'আরও বড়' : 'Larger'))} onChange={(s) => { if (s) void p.setTextScale(Number(s)); }} />
        <ToggleRow icon="motion-pause-outline" label={bn ? 'কম নড়াচড়া' : 'Reduce motion'} hint={bn ? 'পর্দার নড়াচড়া কমে যাবে, চোখে আরাম লাগবে।' : 'Less movement on screen.'} value={p.reduceMotion} onChange={(v) => void p.setReduceMotion(v)} />
      </Card>

      <Card icon="shield-lock-outline" title={bn ? 'সুরক্ষা' : 'Safety'}>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
          <AppBadge tone={p.appLockEnabled ? 'success' : 'warning'} label={p.appLockEnabled ? (bn ? 'তালা চালু ✓' : 'Lock on ✓') : (bn ? 'তালা বন্ধ' : 'Lock off')} />
          <AppBadge tone={p.blockScreenshots ? 'success' : 'neutral'} label={p.blockScreenshots ? (bn ? 'স্ক্রিনশট লুকানো ✓' : 'Screen hidden ✓') : (bn ? 'স্ক্রিনশট খোলা' : 'Screen visible')} />
        </View>
        <ToggleRow icon="cellphone-lock" label={bn ? 'ছবি তোলা ও সাম্প্রতিক অ্যাপে লুকান' : 'Hide from screenshots and recents'} hint={bn ? 'চালু থাকলে ব্যাংক ও ব্যক্তিগত চ্যাটের স্ক্রিনশট কেউ তুলতে পারবে না।' : 'Nobody can capture your chats.'}
          value={p.blockScreenshots} onChange={(v) => void p.setBlockScreenshots(v)} />
        {/* The biometric choice used to live only on the first-run lock screen, so after
            onboarding there was nowhere to turn it on or off again. */}
        <ToggleRow icon="fingerprint" label={bn ? 'আঙুলের ছাপ বা মুখ দিয়ে খোলা' : 'Open with fingerprint / face'}
          hint={bio === false ? (bn ? 'এই ফোনে আঙুলের ছাপ বা ফেস আনলক সেট করা নেই। আগে ফোনের সেটিংসে গিয়ে সেট করুন।' : 'No fingerprint or face is set up on this phone yet — set one up in the phone’s settings first.') : (bn ? 'চালু থাকলে অ্যাপ খুলতে PIN-এর বদলে আঙুলের ছাপ বা মুখ চলবে; বন্ধ করলে শুধু PIN লাগবে।' : 'When on, fingerprint/face opens the app instead of the PIN; when off, only the PIN works.')}
          value={bio === true && p.appLockBiometric} onChange={(v) => { if (bio === true) void p.setAppLockBiometric(v); }} />
        <Text style={{ marginTop: 12, fontWeight: '700' }}>{p.appLockEnabled ? (bn ? 'অ্যাপের তালা চালু আছে (PIN ও আঙুলের ছাপ)' : 'App lock is on (PIN and fingerprint)') : (bn ? 'অ্যাপের তালা বন্ধ আছে' : 'App lock is off')}</Text>
        <Field label={bn ? 'নতুন PIN (৪–৮ সংখ্যা)' : 'New PIN (4–8 digits)'} value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secure hint={bn ? 'PIN লেখার সময় দেখা যাবে না।' : 'The PIN stays hidden while you type.'} />
        <Field label={bn ? 'একই PIN আবার লিখুন' : 'Repeat the PIN'} value={pinAgain} onChangeText={(v) => setPinAgain(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secure />
        {pinAgain.length > 0 && pin !== pinAgain ? <Text style={{ color: colors.danger, marginTop: 6, fontWeight: '700' }}>{bn ? 'দুটো PIN মিলছে না, আবার লিখুন' : 'The two PINs do not match'}</Text> : null}
        <AppButton label={p.appLockEnabled ? (bn ? 'PIN বদলান' : 'Change PIN') : (bn ? 'অ্যাপের তালা চালু করুন' : 'Turn on app lock')} disabled={pin.length < 4 || pin !== pinAgain}
          onPress={() => { void p.setAppLockPin(pin).then(() => { setPin(''); setPinAgain(''); showSnackbar(bn ? 'অ্যাপের তালা চালু হয়েছে' : 'App lock is on', 'success'); }); }} />
        {p.appLockEnabled ? (
          <>
            <AppButton
              variant="secondary"
              label={bn ? 'অ্যাপের তালা বন্ধ করুন' : 'Turn off app lock'}
              onPress={() => {
                void (async () => {
                  try {
                    const has = await LocalAuthentication.hasHardwareAsync();
                    const enrolled = has ? await LocalAuthentication.isEnrolledAsync() : false;
                    if (enrolled) {
                      const res = await LocalAuthentication.authenticateAsync({
                        promptMessage: bn ? 'তালা বন্ধ করতে পরিচয় যাচাই করুন' : 'Verify identity to turn off app lock',
                        cancelLabel: bn ? 'বাতিল' : 'Cancel',
                        disableDeviceFallback: true,
                      });
                      if (!res.success) {
                        setAskOffPin(true);
                        showSnackbar(bn ? 'আঙুলের ছাপ মেলেনি — বর্তমান PIN দিয়ে বন্ধ করুন' : 'Verify current PIN to turn off lock', 'info');
                        return;
                      }
                      await p.setAppLockPin(null);
                      setAskOffPin(false);
                      setOffPin('');
                      showSnackbar(bn ? 'অ্যাপের তালা বন্ধ করা হয়েছে' : 'App lock turned off', 'info');
                    } else {
                      setAskOffPin(true);
                    }
                  } catch {
                    setAskOffPin(true);
                  }
                })();
              }}
            />
            {askOffPin ? (
              <View style={{ marginTop: 8, gap: 6 }}>
                <Field label={bn ? 'বন্ধ করতে বর্তমান PIN দিন' : 'Enter current PIN to turn off'} value={offPin} onChangeText={(v) => setOffPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secure />
                <AppButton
                  variant="danger"
                  label={bn ? 'PIN যাচাই করে লক বন্ধ করুন' : 'Verify PIN & turn off'}
                  disabled={offPin.length < 4}
                  onPress={() => {
                    void (async () => {
                      const ok = await p.verifyAppLockPin(offPin);
                      if (!ok) {
                        setOffPin('');
                        showSnackbar(bn ? 'ভুল PIN — তালা চালুই আছে' : 'Wrong PIN — app lock kept on', 'danger');
                        return;
                      }
                      await p.setAppLockPin(null);
                      setAskOffPin(false);
                      setOffPin('');
                      showSnackbar(bn ? 'অ্যাপের তালা বন্ধ করা হয়েছে' : 'App lock turned off', 'info');
                    })();
                  }}
                />
              </View>
            ) : null}
          </>
        ) : null}
      </Card>

      <BackupCard />

      <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (অ্যালার্ম, লগইন, SMS ও ফোন)' : 'Show more details (alarms, sign-in, SMS & phone)'}>
        <SmsHistoryCard />
        <AlertStrength />

        <LoginPhone />
        <PasskeyCard />

        <Card icon="bell-alert-outline" title={bn ? 'জরুরি অ্যালার্ম ও রাতের নীরবতা' : 'Urgent alarms and quiet nights'}>
          {limits ? (
            <>
              <ChipGroup<(typeof CAPS)[number]> label={bn ? 'দিনে সর্বোচ্চ জরুরি জানান' : 'Max urgent alerts a day'} options={CAPS} value={String(limits.urgent_per_day) as (typeof CAPS)[number]} labelOf={(c) => num(c, bn)} onChange={(c) => { if (c) void saveLimits({ urgent_per_day: Number(c) }); }} />
              <ChipGroup<(typeof FROM)[number]> label={bn ? 'রাতে চুপ থাকা শুরু' : 'Quiet time starts'} options={FROM} value={limits.quiet_from as (typeof FROM)[number]} labelOf={(c) => num(c, bn)} onChange={(c) => { if (c) void saveLimits({ quiet_from: c }); }} />
              <ChipGroup<(typeof TO)[number]> label={bn ? 'চুপ থাকার সময় শেষ' : 'Quiet time ends'} options={TO} value={limits.quiet_to as (typeof TO)[number]} labelOf={(c) => num(c, bn)} onChange={(c) => { if (c) void saveLimits({ quiet_to: c }); }} />
              <ToggleRow label={bn ? 'চুপ থাকার সময়ে শুধু সবচেয়ে জরুরি' : 'Only the most urgent in quiet time'} hint={bn ? 'বাকি খবর সকালে একসাথে পাবেন।' : 'Everything else waits until morning.'} value={limits.quiet_urgent_only} onChange={(v) => void saveLimits({ quiet_urgent_only: v })} />
            </>
          ) : <Text>{channels.error ?? (bn ? 'তথ্য আসছে…' : 'Loading…')}</Text>}
        </Card>

        <Card>
          <AppButton variant="secondary" icon="information-outline" label={bn ? 'অ্যাপ সম্পর্কে' : 'About the app'} onPress={() => router.push('/about' as never)} />
        </Card>

        <Card icon="cellphone" title={bn ? 'এই ফোন ও সংস্করণ' : 'This phone and version'}>
          <AppButton variant="danger" icon="link-off" label={bn ? 'এই ফোনের সংযোগ বিচ্ছিন্ন করুন' : 'Unpair this phone'} onPress={() => setConfirm(true)} />
          <Text style={{ marginTop: 10, fontSize: 13.5, lineHeight: 20, opacity: 0.85 }}>
            {bn ? 'অন্য কোনো ফোন হারিয়ে গেলে: নিজের Telegram বটে /phones লিখুন, সেই ফোনের পাশে “বাতিল করুন” চাপুন। সেটি সঙ্গে সঙ্গে আর কিছু দেখতে বা পাঠাতে পারবে না।'
              : 'Lost another phone? Send /phones to your own Telegram bot and tap “revoke” next to it — it is cut off at once.'}
          </Text>
          <Text style={{ marginTop: 10, opacity: 0.7, fontSize: 13 }}>{bn ? 'সংস্করণ' : 'Version'} {num(APP_VERSION, bn)}</Text>
        </Card>
      </MoreBox>

      <AppConfirmDialog visible={confirm} danger icon="link-off" title={bn ? 'সংযোগ বিচ্ছিন্ন করবেন?' : 'Unpair this phone?'}
        description={(bn ? 'এই ফোন থেকে আর বার্তা যাবে না, জরুরি জানানও আসবে না। আবার জোড়া লাগাতে নতুন কোড লাগবে।' : 'This phone will stop sending messages and will not get urgent alerts. You need a new code to pair again.') + unsentWarning(bn)}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'বিচ্ছিন্ন করুন' : 'Unpair'} onCancel={() => setConfirm(false)}
        onConfirm={async () => { setConfirm(false); try { await va.logout(); } catch { /* offline: still sign out here */ } await clearOfflineCache(db); unpair(); router.replace('/login' as never); }} />
    </Page>
  );
}
