/**
 * SUMONIX AI — সেটিংস (owner 2026-12-18: one clean page, nothing twice, plain words, icons).
 * Order: other setting pages as icon tiles → alerts → look → lock & sign-in → automatic work → backup → this phone.
 * App lock lives ONLY here (the /lock-setup page is just the one-time step after sign-in).
 * Telegram auto-reply lives only on "সব ব্যবস্থা"; the always-on promises are not shown as fake rows.
 */
import { useEffect, useState } from 'react';
import * as LocalAuthentication from 'expo-local-authentication';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon, type IconName } from '../src/ui/AppIcon';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { NocturneSwitch } from '../src/ui/nocturne/NocturnePrimitives';
import { fonts } from '../src/theme';
import { useAppPreferences } from '../src/app/AppPreferences';
import { isSoundEnabled, setSoundEnabled } from '../src/ui/haptics';
import { SmsHistoryCard } from '../src/va/SmsHistoryCard';
import { BackupCard } from '../src/va/BackupCard';
import { va, type Limits, errTone } from '../src/va/api';
import { clearOfflineCache, useAppActive, useLoad } from '../src/va/hooks';
import { Page } from '../src/va/Page';
import { useShell } from '../src/va/shell';
import { THEME_OPTIONS, type ThemeChoice } from '../src/va/labels';
import { getStatus, openBiometricEnroll, passkeyRegister, setAlertLevels, testAlertLevel, unpair, unsentWarning } from '../modules/va-bridge';
import { APP_VERSION, SERVER } from '../src/va/config';
import { num } from '../src/va/bd';
import { Choices, GlassInput, HelperLinks, Pill, Section, Tag, useKitColors } from '../src/va/ui/Kit';

type Lang = 'bn' | 'en';
const SIZES = ['0.9', '1', '1.1', '1.2'] as const;
const CAPS = ['3', '5', '8', '12'] as const;
const FROM = ['21:00', '22:00', '23:00', '00:00'] as const;
const TO = ['05:00', '06:00', '07:00', '08:00'] as const;
const DIGEST_TIMES = ['07:00', '08:00', '09:00', '10:00'] as const;
const LEVELS = ['0', '1', '2', '3'] as const;
const VOLS = ['1', '2', '3'] as const;

/** One switch line: icon, title, short help, switch. */
function SwitchRow({ icon, title, hint, value, onChange, disabled }: { icon: IconName; title: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const { pal, ctx } = useKitColors();
  return (
    <View style={s.row}>
      <View style={[s.icon, { backgroundColor: value ? ctx.emerald.soft : pal.glass, borderColor: value ? ctx.emerald.border : pal.glassBorder }]}>
        <AppIcon name={icon} size={18} color={value ? ctx.emerald.base : pal.textMuted} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.title, { color: pal.textPrimary }]}>{title}</Text>
        {hint ? <Text style={[s.hint, { color: pal.textMuted }]}>{hint}</Text> : null}
      </View>
      <NocturneSwitch value={value} onChange={onChange} disabled={disabled} accessibilityLabel={title} />
    </View>
  );
}

/** A small label above a row of choices. */
function Pick<T extends string>({ icon, label, options, value, labelOf, onChange }: { icon: IconName; label: string; options: readonly T[]; value: T | null | undefined; labelOf: (o: T) => string; onChange: (o: T) => void }) {
  const { pal } = useKitColors();
  return (
    <View style={{ gap: 7 }}>
      <View style={s.labelRow}>
        <AppIcon name={icon} size={15} color={pal.textSecondary} />
        <Text style={[s.label, { color: pal.textSecondary }]}>{label}</Text>
      </View>
      <Choices<T> options={options} value={value} labelOf={labelOf} onChange={onChange} />
    </View>
  );
}

/** How hard each kind of alert shakes and rings. Picking a level rings it once. */
function AlertStrength({ bn }: { bn: boolean }) {
  const [st, setSt] = useState(() => getStatus());
  const level = (v: string) => (v === '0' ? (bn ? 'বন্ধ' : 'Off') : v === '1' ? (bn ? 'কম' : 'Low') : v === '2' ? (bn ? 'মাঝারি' : 'Medium') : (bn ? 'জোরে' : 'High'));
  const save = (u: number, i: number, n: number, vol: number) => { setAlertLevels(u, i, n, vol); setSt(getStatus()); };
  const rows: { key: 'alertUrgent' | 'alertImportant' | 'alertNormal'; icon: IconName; bn: string; en: string }[] = [
    { key: 'alertUrgent', icon: 'alert-octagon-outline', bn: 'জরুরি বার্তা', en: 'Urgent messages' },
    { key: 'alertImportant', icon: 'star-outline', bn: 'গুরুত্বপূর্ণ মানুষের বার্তা', en: 'Important people' },
    { key: 'alertNormal', icon: 'message-outline', bn: 'সাধারণ বার্তা', en: 'Other messages' },
  ];
  return (
    <>
      {rows.map((r) => (
        <Pick<(typeof LEVELS)[number]> key={r.key} icon={r.icon} label={bn ? r.bn : r.en} options={LEVELS} labelOf={level}
          value={String(st[r.key]) as (typeof LEVELS)[number]}
          onChange={(v) => { const n = Number(v); save(r.key === 'alertUrgent' ? n : st.alertUrgent, r.key === 'alertImportant' ? n : st.alertImportant, r.key === 'alertNormal' ? n : st.alertNormal, st.alertVolume); testAlertLevel(n, st.alertVolume); }} />
      ))}
      <Pick<(typeof VOLS)[number]> icon="volume-high" label={bn ? 'জরুরির আওয়াজ' : 'Urgent sound'} options={VOLS}
        labelOf={(v) => (v === '1' ? (bn ? 'আস্তে' : 'Low') : v === '2' ? (bn ? 'মাঝারি' : 'Medium') : (bn ? 'সবচেয়ে জোরে' : 'Loudest'))}
        value={String(st.alertVolume) as (typeof VOLS)[number]} onChange={(v) => { save(st.alertUrgent, st.alertImportant, st.alertNormal, Number(v)); testAlertLevel(st.alertUrgent, Number(v)); }} />
      <Pill tone="neutral" icon="bell-ring-outline" label={bn ? 'বাজিয়ে শুনুন' : 'Play it'} onPress={() => testAlertLevel(st.alertUrgent, st.alertVolume)} />
    </>
  );
}

/** Sign in with a phone number instead of the e-mail (the password is still needed). */
function LoginPhone({ bn }: { bn: boolean }) {
  const { pal } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const cur = useLoad(() => va.loginPhone(), 'login-phone');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await va.setLoginPhone(phone); setPhone(''); await cur.reload(); showSnackbar(bn ? 'নম্বর রাখা হয়েছে' : 'Number saved', 'success'); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };
  const ok = phone.replace(/\D/g, '').length >= 10;
  return (
    <View style={{ gap: 8 }}>
      <View style={s.labelRow}>
        <AppIcon name="cellphone-key" size={15} color={pal.textSecondary} />
        <Text style={[s.label, { color: pal.textSecondary, flex: 1 }]}>
          {cur.data?.set
            ? (bn ? `ঢোকার নম্বর: ${cur.data.masked}` : `Sign-in number: ${cur.data.masked}`)
            : (bn ? 'ইমেইলের বদলে ফোন নম্বর দিয়েও ঢুকতে পারবেন' : 'You can sign in with a phone number too')}
        </Text>
      </View>
      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <GlassInput value={phone} onChangeText={(v) => setPhone(v.replace(/[^0-9+]/g, '').slice(0, 15))} keyboardType="phone-pad" placeholder="01XXXXXXXXX" accessibilityLabel={bn ? 'ঢোকার ফোন নম্বর' : 'Sign-in phone number'} />
        </View>
        <Pill tone="primary" icon="content-save-outline" label={bn ? 'রাখুন' : 'Save'} loading={busy} disabled={busy || !ok} onPress={() => void save()} />
      </View>
    </View>
  );
}

export default function SettingsScreen() {
  const [confirm, setConfirm] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const db = useSQLiteContext();
  const { pal, ctx } = useKitColors();
  const p = useAppPreferences();
  const bn = p.language === 'bn';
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
  const [pkBusy, setPkBusy] = useState(false);
  const [uiSound, setUiSound] = useState(() => isSoundEnabled());
  useEffect(() => {
    let alive = true;
    db.getFirstAsync<{ value: string }>("SELECT value FROM app_preferences WHERE key = 'uiSoundEnabled'")
      .then((row) => {
        if (!alive || !row) return;
        const on = row.value !== '0';
        setUiSound(on);
        setSoundEnabled(on);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [db]);
  const toggleUiSound = (on: boolean) => {
    setUiSound(on);
    setSoundEnabled(on);
    void db.runAsync("INSERT INTO app_preferences (key, value) VALUES ('uiSoundEnabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", on ? '1' : '0').catch(() => {});
    showSnackbar(on ? (bn ? 'অ্যাপের ভেতরের শব্দ চালু হয়েছে' : 'In-app sounds on') : (bn ? 'অ্যাপের ভেতরের শব্দ বন্ধ হয়েছে' : 'In-app sounds off'), 'success');
  };
  // Is a fingerprint/face set up on this phone? Asked again when the owner comes back from the phone's settings.
  const appActive = useAppActive();
  const [bio, setBio] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try { const v = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync()); if (alive) setBio(v); }
      catch { if (alive) setBio(false); }
    })();
    return () => { alive = false; };
  }, [appActive]);

  const ink = { color: pal.textPrimary };
  const muted = { color: pal.textMuted };
  const saved = () => showSnackbar(bn ? 'রাখা হয়েছে' : 'Saved', 'success');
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
      const res = await LocalAuthentication.authenticateAsync({ promptMessage: bn ? 'তালা বন্ধ করতে আঙুল দিন' : 'Confirm to turn off the lock', cancelLabel: bn ? 'বাতিল' : 'Cancel', disableDeviceFallback: true });
      if (!res.success) { setAskOffPin(true); showSnackbar(bn ? 'আঙুলের ছাপ মেলেনি — PIN দিয়ে বন্ধ করুন' : 'Use your PIN to turn it off', 'info'); return; }
      await p.setAppLockPin(null); setAskOffPin(false); setOffPin('');
      showSnackbar(bn ? 'তালা বন্ধ হয়েছে' : 'Lock turned off', 'info');
    } catch { setAskOffPin(true); }
  };

  const makePasskey = async () => {
    setPkBusy(true);
    try {
      const r = await passkeyRegister(SERVER);
      if (r.ok) showSnackbar(bn ? 'হয়ে গেছে — এখন থেকে আঙুল দিয়েই ঢুকতে পারবেন' : 'Done — you can now sign in with your fingerprint', 'success');
      else if (!r.cancelled) showSnackbar(r.error || (bn ? 'হয়নি, আবার চেষ্টা করুন' : 'It did not work, please try again'), 'danger');
    } catch { showSnackbar(bn ? 'হয়নি, আবার চেষ্টা করুন' : 'It did not work, please try again', 'danger'); }
    finally { setPkBusy(false); }
  };

  const pinBox = (value: string, set: (v: string) => void, placeholder: string) => (
    <GlassInput value={value} onChangeText={(v) => set(v.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" secure placeholder={placeholder} />
  );

  return (
    <Page title={bn ? 'সেটিংস' : 'Settings'} subtitle={bn ? 'সব সেটিং এক জায়গায়' : 'Every setting in one place'}>
      <View style={{ gap: 12 }}>
        <View style={s.tags}>
          <Tag tone={p.appLockEnabled ? 'emerald' : 'gold'} icon={p.appLockEnabled ? 'lock' : 'lock-open-variant-outline'} label={p.appLockEnabled ? (bn ? 'তালা চালু' : 'Lock on') : (bn ? 'তালা বন্ধ' : 'Lock off')} />
          <Tag tone="ocean" icon="translate" label={bn ? 'বাংলা' : 'English'} />
          <Tag tone="ocean" icon="theme-light-dark" label={bn ? (THEME_OPTIONS.find((t) => t.value === p.themeSetting)?.bn ?? '') : (THEME_OPTIONS.find((t) => t.value === p.themeSetting)?.en ?? '')} />
        </View>

        <HelperLinks group="settings" here="/settings" title={bn ? 'সহকারী, সংযোগ ও ফোন' : 'Assistant, connections & phone'} />

        <Section fold tone="danger" icon="bell-outline" title={bn ? 'জানানো ও অ্যালার্ম' : 'Alerts & alarms'}>
          <SwitchRow icon="volume-high" title={bn ? 'অ্যাপের ভেতরের শব্দ' : 'In-app sounds'} hint={bn ? 'বোতাম চাপা, মেসেজ পাঠানো ও সফল/সতর্কতার হালকা শব্দ (ফোন সাইলেন্ট থাকলে চুপ থাকে)।' : 'Subtle tap, send and feedback chimes (silent when phone is muted).'}
            value={uiSound} onChange={toggleUiSound} />
          <SwitchRow icon="alert-decagram-outline" title={bn ? 'জরুরি খবর সাথে সাথে জানাবে' : 'Tell me urgent news at once'} hint={bn ? 'বন্ধ করলে জরুরি খবরও শুধু তালিকায় থাকবে।' : 'Off: urgent news only waits in the list.'}
            value={cfg?.notify?.urgent ?? true} onChange={(v) => void saveCfg({ notify: { ...(cfg?.notify ?? {}), urgent: v } })} />
          <AlertStrength bn={bn} />
          {limits ? (
            <>
              <Pick<(typeof CAPS)[number]> icon="counter" label={bn ? 'দিনে সর্বোচ্চ কয়টা জরুরি অ্যালার্ম' : 'Most urgent alarms a day'} options={CAPS} labelOf={(c) => num(c, bn)} value={String(limits.urgent_per_day) as (typeof CAPS)[number]} onChange={(c) => void saveLimits({ urgent_per_day: Number(c) })} />
              <Pick<(typeof FROM)[number]> icon="weather-night" label={bn ? 'রাতে চুপ থাকা শুরু' : 'Quiet time starts'} options={FROM} labelOf={(c) => num(c, bn)} value={limits.quiet_from as (typeof FROM)[number]} onChange={(c) => void saveLimits({ quiet_from: c })} />
              <Pick<(typeof TO)[number]> icon="weather-sunset-up" label={bn ? 'চুপ থাকা শেষ' : 'Quiet time ends'} options={TO} labelOf={(c) => num(c, bn)} value={limits.quiet_to as (typeof TO)[number]} onChange={(c) => void saveLimits({ quiet_to: c })} />
              <SwitchRow icon="moon-waning-crescent" title={bn ? 'রাতে শুধু খুব জরুরি' : 'At night, only the most urgent'} hint={bn ? 'বাকি খবর সকালে একসাথে পাবেন।' : 'Everything else waits until morning.'} value={limits.quiet_urgent_only} onChange={(v) => void saveLimits({ quiet_urgent_only: v })} />
            </>
          ) : <Text style={[s.hint, muted]}>{channels.error ?? (bn ? 'তথ্য আসছে…' : 'Loading…')}</Text>}
        </Section>

        <Section fold tone="ocean" icon="palette-outline" title={bn ? 'দেখতে কেমন' : 'Look'}>
          <Pick<Lang> icon="translate" label={bn ? 'অ্যাপের ভাষা' : 'App language'} options={['bn', 'en']} labelOf={(l) => (l === 'bn' ? 'বাংলা' : 'English')} value={p.language} onChange={(l) => void p.setLanguage(l)} />
          <Pick<'sylheti' | 'bangla'> icon="chat-processing-outline" label={bn ? 'সহকারী আপনার সাথে যে ভাষায় কথা বলবে' : 'Assistant language with you'} options={['sylheti', 'bangla']}
            labelOf={(m) => (m === 'sylheti' ? (bn ? 'সিলেটি (ডিফল্ট)' : 'Sylheti (default)') : (bn ? 'প্রমিত বাংলা' : 'Standard Bangla'))}
            value={((cfg as { owner_language_mode?: 'sylheti' | 'bangla' } | undefined)?.owner_language_mode ?? 'sylheti')}
            onChange={(m) => void saveCfg({ owner_language_mode: m })} />
          <Pick<ThemeChoice> icon="theme-light-dark" label={bn ? 'দিন ও রাত' : 'Day and night'} options={THEME_OPTIONS.map((t) => t.value)} labelOf={(v) => { const t = THEME_OPTIONS.find((x) => x.value === v); return t ? (bn ? t.bn : t.en) : v; }} value={p.themeSetting} onChange={(t) => void p.setThemeMode(t)} />
          <Pick<(typeof SIZES)[number]> icon="format-size" label={bn ? 'লেখার মাপ' : 'Text size'} options={SIZES} value={String(p.textScale) as (typeof SIZES)[number]}
            labelOf={(v) => (v === '0.9' ? (bn ? 'ছোট' : 'Small') : v === '1' ? (bn ? 'স্বাভাবিক' : 'Normal') : v === '1.1' ? (bn ? 'বড়' : 'Large') : (bn ? 'আরও বড়' : 'Larger'))}
            onChange={(v) => void p.setTextScale(Number(v))} />
          <SwitchRow icon="motion-pause-outline" title={bn ? 'নড়াচড়া কম' : 'Less movement'} hint={bn ? 'পর্দার নড়াচড়া ও ঝলক কমে যাবে।' : 'Fewer moving effects on screen.'} value={p.reduceMotion} onChange={(v) => void p.setReduceMotion(v)} />
        </Section>

        <Section fold tone="emerald" icon="shield-lock-outline" title={bn ? 'তালা ও ঢোকা' : 'Lock & sign-in'}>
          <Text style={[s.title, ink]}>{p.appLockEnabled ? (bn ? 'অ্যাপে তালা আছে। PIN বদলাতে নতুন PIN দিন।' : 'The app is locked. Enter a new PIN to change it.') : (bn ? 'অ্যাপে তালা দিন (৪–৮ সংখ্যার PIN)' : 'Lock the app (4–8 digit PIN)')}</Text>
          {pinBox(pin, setPin, bn ? 'নতুন PIN' : 'New PIN')}
          {pinBox(pinAgain, setPinAgain, bn ? 'একই PIN আবার' : 'Same PIN again')}
          {pinAgain.length > 0 && pin !== pinAgain ? <Text style={[s.hint, { color: ctx.danger.base }]}>{bn ? 'দুটো PIN মিলছে না' : 'The two PINs do not match'}</Text> : null}
          <View style={s.row}>
            <Pill flex tone="primary" icon="lock-outline" label={p.appLockEnabled ? (bn ? 'PIN বদলান' : 'Change PIN') : (bn ? 'তালা দিন' : 'Lock the app')} disabled={pin.length < 4 || pin !== pinAgain}
              onPress={() => { void p.setAppLockPin(pin).then(() => { setPin(''); setPinAgain(''); showSnackbar(bn ? 'তালা চালু হয়েছে' : 'Lock is on', 'success'); }); }} />
            {p.appLockEnabled ? <Pill flex tone="neutral" icon="lock-open-variant-outline" label={bn ? 'তালা খুলুন' : 'Remove lock'} onPress={() => void turnOffLock()} /> : null}
          </View>
          {p.appLockEnabled && askOffPin ? (
            <View style={s.row}>
              <View style={{ flex: 1 }}>{pinBox(offPin, setOffPin, bn ? 'এখনকার PIN' : 'Current PIN')}</View>
              <Pill tone="danger" icon="lock-open-variant-outline" label={bn ? 'খুলুন' : 'Remove'} disabled={offPin.length < 4}
                onPress={() => {
                  void (async () => {
                    const ok = await p.verifyAppLockPin(offPin);
                    if (!ok) { setOffPin(''); showSnackbar(bn ? 'PIN ভুল — তালা আগের মতোই আছে' : 'Wrong PIN — the lock stays on', 'danger'); return; }
                    await p.setAppLockPin(null); setAskOffPin(false); setOffPin('');
                    showSnackbar(bn ? 'তালা বন্ধ হয়েছে' : 'Lock turned off', 'info');
                  })();
                }} />
            </View>
          ) : null}
          <View style={[s.divider, { backgroundColor: pal.glassBorder }]} />
          <SwitchRow icon="fingerprint" title={bn ? 'আঙুল বা মুখ দিয়ে অ্যাপ খোলা' : 'Open the app with fingerprint or face'}
            hint={bio === false ? (bn ? 'এই ফোনে এখনো আঙুলের ছাপ দেওয়া নেই।' : 'No fingerprint is set up on this phone yet.') : (bn ? 'PIN-এর বদলে আঙুল বা মুখ চলবে।' : 'Use it instead of the PIN.')}
            value={bio === true && p.appLockBiometric} disabled={bio !== true} onChange={(v) => void p.setAppLockBiometric(v)} />
          {bio === false ? (
            <Pill tone="neutral" icon="cog-outline" label={bn ? 'ফোনে আঙুলের ছাপ দিন' : 'Add a fingerprint on the phone'}
              onPress={() => { if (!openBiometricEnroll()) showSnackbar(bn ? 'খোলা যায়নি — ফোনের সেটিংস → নিরাপত্তা থেকে দিন' : 'Could not open — use phone Settings → Security', 'info'); }} />
          ) : null}
          <SwitchRow icon="eye-off-outline" title={bn ? 'স্ক্রিনশট বন্ধ' : 'Block screenshots'} hint={bn ? 'কেউ এই অ্যাপের ছবি তুলতে পারবে না, সাম্প্রতিক অ্যাপের তালিকায়ও লেখা দেখা যাবে না।' : 'Nobody can capture this app, and it stays hidden in recent apps.'} value={p.blockScreenshots} onChange={(v) => void p.setBlockScreenshots(v)} />
          <View style={[s.divider, { backgroundColor: pal.glassBorder }]} />
          <View style={s.labelRow}>
            <AppIcon name="fingerprint" size={15} color={pal.textSecondary} />
            <Text style={[s.label, { color: pal.textSecondary, flex: 1 }]}>{bn ? 'পাসওয়ার্ড ছাড়া আঙুল দিয়ে ঢোকা (Google-এ রাখা থাকে)' : 'Sign in with your fingerprint, no password (kept in Google)'}</Text>
          </View>
          <Pill tone="neutral" icon="fingerprint" label={bn ? 'এই ফোনে চালু করুন' : 'Turn on for this phone'} loading={pkBusy} disabled={pkBusy} onPress={() => void makePasskey()} />
          <LoginPhone bn={bn} />
        </Section>

        <Section fold icon="robot-outline" title={bn ? 'নিজে নিজে কাজ' : 'Automatic work'}>
          <SwitchRow icon="broom" title={bn ? 'পুরোনো বিজ্ঞাপন মুছে ফেলা' : 'Clear old ads'} hint={bn ? '৩ দিনের পুরোনো বিজ্ঞাপন নিজে সরে যাবে।' : 'Ads older than 3 days go away by themselves.'} value={autoCfg?.auto_spam_clean ?? true} onChange={(v) => void saveAuto({ auto_spam_clean: v })} />
          <SwitchRow icon="check-circle-outline" title={bn ? 'উত্তর দিলে কাজ শেষ' : 'Reply closes the task'} hint={bn ? 'আপনি উত্তর দিলে বা কল ফেরত দিলে কাজটি শেষ ধরা হবে।' : 'When you reply or call back, the task is marked done.'} value={autoCfg?.auto_callback_done ?? true} onChange={(v) => void saveAuto({ auto_callback_done: v })} />
          <SwitchRow icon="weather-sunset-up" title={bn ? 'সকালের সারাংশ' : 'Morning summary'} hint={bn ? 'প্রতিদিন সকালে জরুরি বার্তা ও কাজের খবর WhatsApp ও Telegram-এ যাবে।' : 'Every morning, urgent messages and tasks go to WhatsApp and Telegram.'} value={autoCfg?.daily_briefing ?? true} onChange={(v) => void saveAuto({ daily_briefing: v })} />
          {(autoCfg?.daily_briefing ?? true) ? (
            <Pick<(typeof DIGEST_TIMES)[number]>
              icon="clock-outline"
              label={bn ? 'সকালের সারাংশ পাঠানোর সময়' : 'Morning summary time'}
              options={DIGEST_TIMES}
              labelOf={(t) => num(t, bn)}
              value={(cfg?.notify?.digest_time ?? '08:00') as (typeof DIGEST_TIMES)[number]}
              onChange={(t) => void saveCfg({ notify: { ...(cfg?.notify ?? {}), digest_time: t } })}
            />
          ) : null}
        </Section>

        <Section fold icon="cloud-upload-outline" title={bn ? 'ব্যাকআপ ও পুরোনো SMS' : 'Backup & old SMS'}>
          <BackupCard />
          <SmsHistoryCard />
        </Section>

        <Section fold icon="cellphone" title={bn ? 'এই ফোন' : 'This phone'}>
          <View style={s.row}>
            <Pill flex tone="neutral" icon="broom" label={bn ? 'ফোনের জমা মুছুন' : 'Clear phone data'} onPress={() => setAskReset(true)} />
            <Pill flex tone="neutral" icon="logout" label={bn ? 'বের হন' : 'Sign out'} onPress={promptLogout} />
          </View>
          <Pill tone="danger" icon="cellphone-remove" label={bn ? 'এই ফোন আলাদা করুন' : 'Unpair this phone'} onPress={() => setConfirm(true)} />
          <View style={s.labelRow}>
            <AppIcon name="cellphone-remove" size={15} color={pal.textMuted} />
            <Text style={[s.hint, muted, { flex: 1 }]}>{bn ? 'অন্য ফোন হারালে: Telegram বটে /phones লিখে সেই ফোনের পাশে “বাতিল” চাপুন।' : 'Lost another phone? Send /phones to your Telegram bot and tap “revoke”.'}</Text>
          </View>
          <View style={s.labelRow}>
            <AppIcon name="information-outline" size={15} color={pal.textMuted} />
            <Text style={[s.hint, muted, { flex: 1 }]} onPress={() => router.push('/about' as never)}>{bn ? 'সংস্করণ' : 'Version'} {num(APP_VERSION, bn)}</Text>
          </View>
        </Section>
      </View>

      <AppConfirmDialog visible={askReset} icon="broom" title={bn ? 'ফোনের জমা তথ্য মুছবেন?' : 'Clear data kept on this phone?'}
        description={bn ? 'শুধু এই ফোনে রাখা কপি মুছবে। বার্তা, নিয়ম ও পছন্দ সার্ভারে যেমন আছে থাকবে, পরে আবার আসবে।' : 'Only the copy on this phone is cleared; messages, rules and choices on the server stay.'}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'মুছুন' : 'Clear'} onCancel={() => setAskReset(false)}
        onConfirm={async () => { setAskReset(false); await clearOfflineCache(db); showSnackbar(bn ? 'ফোনের জমা তথ্য মোছা হয়েছে' : 'Phone data cleared', 'success'); }} />
      <AppConfirmDialog visible={confirm} danger icon="link-off" title={bn ? 'এই ফোন আলাদা করবেন?' : 'Unpair this phone?'}
        description={(bn ? 'এই ফোন থেকে আর বার্তা যাবে না, জরুরি খবরও আসবে না। আবার যুক্ত করতে নতুন কোড লাগবে।' : 'This phone will stop sending messages and will not get urgent alerts. You need a new code to pair again.') + unsentWarning(bn)}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'আলাদা করুন' : 'Unpair'} onCancel={() => setConfirm(false)}
        onConfirm={async () => { setConfirm(false); try { await va.logout(); } catch { /* offline: still sign out here */ } await clearOfflineCache(db); unpair(); router.replace('/login' as never); }} />
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  icon: { width: 36, height: 36, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  label: { fontSize: 13, lineHeight: 19, fontFamily: fonts.semibold },
  hint: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium },
  divider: { height: 1, marginVertical: 2 },
});
