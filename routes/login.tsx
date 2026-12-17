import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet, View, type KeyboardTypeOptions, type TextInputProps } from 'react-native';
import { router } from 'expo-router';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { BrandMark } from '../src/va/BrandMark';
import { ContextBadge, GlassCard, HeroBento, NocturneButton, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { NocturneIcon } from '../src/ui/nocturne/NocturneIcons';
import { useAppPreferences } from '../src/app/AppPreferences';
import { fonts } from '../src/theme';
import { loginPassword, loginRequest, loginTelegramPoll, loginTelegramRequest, loginVerify, passkeyLogin } from '../modules/va-bridge';
import { SERVER } from '../src/va/config';
import { bd } from '../src/va/bd';
import { ownerErrorText } from '../src/va/errors';
import { tapSelect } from '../src/ui/haptics';

type Tab = 'login' | 'register' | 'reset';
type Step = 'form' | 'totp' | 'telegram' | 'mail' | 'mailcode' | 'phone' | 'phonecode' | 'phonetotp';
type ResetStep = 'req' | 'cfm';

/** Bangla digits to Latin, so a number typed as ০১৭… is read like 017…. */
const latin = (v: string) => v.replace(/[০-৯]/gu, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
const BD_PHONE = /^(?:\+?88)?01[3-9]\d{8}$/;
type TgState = 'asking' | 'waiting' | 'denied' | 'expired' | 'error';

/** One input in the Nocturne form style (.form-group / .input / focus glow / inline error). */
function NField({
  label, value, onChangeText, placeholder, secure, keyboardType, autofill, autoFocus, error, right,
}: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; secure?: boolean;
  keyboardType?: KeyboardTypeOptions; autofill?: 'email' | 'password' | 'otp'; autoFocus?: boolean; error?: string; right?: React.ReactNode;
}) {
  const { pal, ctx } = useNocturnePalette();
  const [focused, setFocused] = useState(false);
  const auto: Partial<TextInputProps> = autofill === 'email' ? { autoComplete: 'email', textContentType: 'username', autoCapitalize: 'none' }
    : autofill === 'password' ? { autoComplete: 'password', textContentType: 'password', autoCapitalize: 'none' }
      : autofill === 'otp' ? { autoComplete: 'one-time-code', textContentType: 'oneTimeCode' } : {};
  return (
    <View style={styles.group}>
      <View style={styles.labelRow}>
        <Text style={[styles.label, { color: pal.textPrimary }]}>{label}</Text>
        {right}
      </View>
      <AppTextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={pal.textMuted}
        secureTextEntry={secure}
        keyboardType={keyboardType}
        autoFocus={autoFocus}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel={label}
        {...auto}
        style={[
          styles.input,
          { color: pal.textPrimary, backgroundColor: pal.glass, borderColor: error ? ctx.danger.base : focused ? ctx.emerald.base : pal.glassBorder },
          focused && !error ? { shadowColor: ctx.emerald.base, shadowOpacity: 0.35, shadowRadius: 6, elevation: 2 } : null,
        ]}
      />
      {error ? <Text style={[styles.err, { color: ctx.danger.base }]}>{error}</Text> : null}
    </View>
  );
}

/**
 * Sign in — Nocturne auth screen (design handbook §08): hero bento with the logo, three tabs
 * (সাইন ইন / নতুন প্রোফাইল / পিন রিসেট), show/hide password, error shake, pulsing fingerprint.
 * Every real way in is kept: password (+ authenticator), Telegram one-tap approval, passkey /
 * fingerprint, e-mail code, phone-number code, pairing code, and the 6-digit password reset.
 * Each ends the same: this phone gets its own key and the app lock opens it next time.
 */
export default function LoginScreen() {
  const { pal, ctx, bn, reduceMotion } = useNocturnePalette();
  const { language, setLanguage } = useAppPreferences();
  const { showSnackbar } = useAppFeedback();
  const db = useSQLiteContext();
  const [tab, setTab] = useState<Tab>('login');
  const [step, setStep] = useState<Step>('form');
  const [resetStep, setResetStep] = useState<ResetStep>('req');
  const [email, setEmail] = useState('');
  // The e-mail used last time is remembered on this phone, so a later sign-in only needs the password (or its autofill).
  useEffect(() => {
    let alive = true;
    db.getFirstAsync<{ value: string }>("SELECT value FROM app_preferences WHERE key = 'lastLoginEmail'")
      .then((row) => { if (alive && row?.value) setEmail((cur) => cur || row.value); }).catch(() => {});
    return () => { alive = false; };
  }, [db]);
  const rememberEmail = () => { void db.runAsync("INSERT INTO app_preferences (key, value) VALUES ('lastLoginEmail', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", email.trim()).catch(() => {}); };
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [totp, setTotp] = useState('');
  const [mailCode, setMailCode] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [newPass, setNewPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState('');
  const [pkNone, setPkNone] = useState(false);
  const [idErr, setIdErr] = useState('');
  const [pwErr, setPwErr] = useState('');
  const name = bn ? 'আমার ফোন' : 'My phone';

  // ── error shake (.err-shake: 0.34 s) and the fingerprint pulse (bioPulse 2.4 s) ──
  const shakeX = useSharedValue(0);
  const shake = () => {
    if (reduceMotion) return;
    shakeX.value = withSequence(
      withTiming(-6, { duration: 55 }), withTiming(6, { duration: 70 }), withTiming(-4, { duration: 70 }),
      withTiming(4, { duration: 70 }), withTiming(0, { duration: 75 }),
    );
  };
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shakeX.value }] }));
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) { pulse.value = 0; return; }
    pulse.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [pulse, reduceMotion]);
  const bioGlow = useAnimatedStyle(() => ({ opacity: 0.15 + pulse.value * 0.45, transform: [{ scale: 1 + pulse.value * 0.025 }] }));

  const fail = (msg?: string) => { shake(); showSnackbar(bn ? ownerErrorText(msg) : (msg || 'That did not work'), 'danger'); };

  // ── Telegram approval ("১-ক্লিক কুইক ওনার প্রবেশ") ──
  const [tgState, setTgState] = useState<TgState>('asking');
  const [tgId, setTgId] = useState('');
  const [tgCode, setTgCode] = useState('');
  const [tgLeft, setTgLeft] = useState(120);
  const [tgError, setTgError] = useState('');
  const startTelegram = async () => {
    if (busy) return;
    setBusy(true);
    setStep('telegram'); setTgState('asking'); setTgError(''); setTgId(''); setTgCode('');
    try {
      const r = await loginTelegramRequest(SERVER, name);
      if (!r.ok || !r.requestId) { setTgError(bn ? ownerErrorText(r.error, '') : (r.error ?? '')); setTgState('error'); return; }
      setTgId(r.requestId); setTgCode(r.code ?? ''); setTgLeft(r.expiresIn ?? 120); setTgState('waiting');
    } catch {
      const msg = bn ? 'সংযোগ হয়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন, অথবা অন্যভাবে ঢুকুন' : 'Could not connect. Check the internet and try again, or use another way';
      setTgError(msg); setTgState('error'); showSnackbar(msg, 'danger');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (step !== 'telegram' || tgState !== 'waiting' || !tgId) return undefined;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let r: Awaited<ReturnType<typeof loginTelegramPoll>>;
      try { r = await loginTelegramPoll(SERVER, tgId); } catch {
        if (stop) return;
        stop = true;
        const msg = bn ? 'অনুমোদনের খবর আনা যায়নি। আবার চেষ্টা করুন' : 'Could not check the approval. Please try again';
        setTgError(msg); setTgState('error'); showSnackbar(msg, 'danger');
        return;
      }
      if (stop) return;
      if (r.status === 'approved') { stop = true; router.replace('/lock-setup' as never); return; }
      if (r.status === 'denied') { setTgState('denied'); return; }
      if (r.status === 'expired' || r.status === 'used') { setTgState('expired'); return; }
      setTgLeft((n) => {
        if (n <= 2) { setTgState('expired'); return 0; }
        timer = setTimeout(() => { void tick(); }, 2000);
        return n - 2;
      });
    };
    timer = setTimeout(() => { void tick(); }, 2000);
    return () => { stop = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, tgState, tgId]);

  const isEmail = /.+@.+\..+/.test(email.trim());
  const isPhone = !isEmail && email.replace(/\D/g, '').length >= 10;

  // ── e-mail / phone and password (+ authenticator) ──
  const signIn = async () => {
    const ie = isEmail || isPhone ? '' : (bn ? 'সঠিক ইমেইল বা নম্বর দিন।' : 'Enter a valid e-mail or phone.');
    const pe = password ? '' : (bn ? 'পাসওয়ার্ড লিখুন।' : 'Enter your password.');
    setIdErr(ie); setPwErr(pe);
    if (ie || pe) { shake(); return; }
    if (step === 'totp' && totp.length !== 6) { shake(); return; }
    setBusy(true);
    try {
      const r = await loginPassword(SERVER, email, password, step === 'totp' ? latin(totp).replace(/\s+/g, '') : null, name);
      if (r.ok) { rememberEmail(); router.replace('/lock-setup' as never); return; }
      if (r.needTotp) { setStep('totp'); return; }
      fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };

  // ── e-mail code ──
  const sendMail = async () => {
    setBusy(true);
    try {
      const r = await loginRequest(SERVER, email);
      if (r.ok) { setStep('mailcode'); showSnackbar(bn ? 'কোড পাঠানো হয়েছে, ইমেইল দেখুন' : 'Code sent — check your e-mail', 'success'); } else fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };
  const verifyMail = async () => {
    setBusy(true);
    try {
      const cleanCode = latin(mailCode).replace(/\D/g, '');
      const r = await loginVerify(SERVER, email, cleanCode, null, name);
      if (r.ok) { rememberEmail(); router.replace('/lock-setup' as never); return; }
      if (r.needTotp) { setStep('totp'); showSnackbar(bn ? 'এবার পাসওয়ার্ড দিয়ে ঢুকুন' : 'Please sign in with your password', 'info'); return; }
      fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };

  // ── passkey / fingerprint ──
  const signInPasskey = async () => {
    setBusy(true); setPkNone(false);
    try {
      const r = await passkeyLogin(SERVER, name);
      if (r.ok) { router.replace('/lock-setup' as never); return; }
      if (r.cancelled) return;
      if (/no passkey|no credential|not registered|not found|পাসকি নেই|কোনো পাসকি|আঙুলের ছাপ নেই|NoCredential/i.test(r.error ?? '')) setPkNone(true);
      fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };

  // ── phone number: the 6-digit code goes to the owner's e-mail and Telegram ──
  const phoneClean = latin(phone).replace(/[\s-]/g, '');
  const phoneOk = BD_PHONE.test(phoneClean);
  const sendPhone = async () => {
    setBusy(true);
    try {
      const r = await loginRequest(SERVER, phoneClean);
      if (r.ok) { setStep('phonecode'); showSnackbar(bn ? 'কোড পাঠানো হয়েছে, ইমেইল ও Telegram দেখুন' : 'Code sent — check your e-mail and Telegram', 'success'); } else fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };
  const verifyPhone = async () => {
    setBusy(true);
    try {
      const cleanCode = latin(mailCode).replace(/\D/g, '');
      const cleanTotp = step === 'phonetotp' ? latin(totp).replace(/\s+/g, '') : null;
      const r = await loginVerify(SERVER, phoneClean, cleanCode, cleanTotp, name);
      if (r.ok) { router.replace('/lock-setup' as never); return; }
      if (r.needTotp && step !== 'phonetotp') { setStep('phonetotp'); showSnackbar(bn ? 'এবার Authenticator অ্যাপের কোড দিন' : 'Now enter the authenticator app code', 'info'); return; }
      fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };

  // ── 6-digit OTP password reset (Telegram / E-mail) ──
  const requestResetOtp = async () => {
    setBusy(true);
    try {
      const resp = await fetch(`${SERVER}/api/v1/device/otp-reset/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), channel: 'both' }),
      });
      const json = (await resp.json().catch(() => ({}))) as { message?: string; detail?: string };
      if (resp.ok) {
        setResetStep('cfm');
        showSnackbar(json.message || (bn ? '৬ সংখ্যার কোড পাঠানো হয়েছে' : '6-digit code sent'), 'success');
      } else {
        fail(json.detail || json.message);
      }
    } catch {
      fail(bn ? 'সহকারীর সাথে যোগাযোগ হয়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন' : 'Could not reach the assistant system');
    } finally {
      setBusy(false);
    }
  };
  const confirmResetOtp = async () => {
    setBusy(true);
    try {
      const resp = await fetch(`${SERVER}/api/v1/device/otp-reset/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), otp_code: latin(resetOtp).replace(/\D/g, ''), new_password: newPass }),
      });
      const json = (await resp.json().catch(() => ({}))) as { message?: string; detail?: string };
      if (resp.ok) {
        setPassword(newPass);
        setResetOtp('');
        setNewPass('');
        setResetStep('req');
        setTab('login');
        setStep('form');
        showSnackbar(json.message || (bn ? 'পাসওয়ার্ড বদলে গেছে। এবার ঢুকুন।' : 'Password updated. Sign in now.'), 'success');
      } else {
        fail(json.detail || json.message);
      }
    } catch {
      fail(bn ? 'সহকারীর সাথে যোগাযোগ হয়নি। আবার চেষ্টা করুন' : 'Could not reach the assistant system');
    } finally {
      setBusy(false);
    }
  };

  const goTab = (t: Tab) => { setTab(t); setStep('form'); setResetStep('req'); setMailCode(''); setTotp(''); setIdErr(''); setPwErr(''); };
  const back = (
    <NocturneButton variant="ghost" size="sm" icon="back" label={bn ? 'অন্যভাবে ঢুকুন' : 'Choose another way'}
      onPress={() => { setStep('form'); setMailCode(''); setTotp(''); }} />
  );
  const wait = bn ? 'একটু অপেক্ষা করুন…' : 'Please wait…';

  const tabs: { key: Tab; label: string }[] = [
    { key: 'login', label: bn ? 'সাইন ইন' : 'Sign In' },
    { key: 'register', label: bn ? 'নতুন প্রোফাইল' : 'Register' },
    { key: 'reset', label: bn ? 'পিন রিসেট' : 'Reset' },
  ];

  return (
    <Page title={bn ? 'সাইন ইন' : 'Sign in'} hideHeader bottomPadding={40}>
      <View style={{ gap: 12, paddingTop: 4 }}>
        {/* Hero bento: the logo is the only thing kept from the old app (owner, 2026-12-17). */}
        <HeroBento>
          <View style={styles.heroTop}>
            <View style={styles.heroBrand}>
              <BrandMark size={44} showName={false} />
              <View style={{ flexShrink: 1 }}>
                <Text style={[styles.heroName, { color: pal.textPrimary }]}>SUMONIX AI</Text>
                <Text style={[styles.heroSub, { color: ctx.emerald.hi }]}>{bn ? 'পার্সোনাল মোবাইল ও ABO ENTERPRISE' : 'Personal Mobile & ABO ENTERPRISE'}</Text>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'English-এ দেখুন' : 'বাংলায় দেখুন'}
              onPress={() => { tapSelect(); void setLanguage(language === 'bn' ? 'en' : 'bn'); }}
              style={[styles.langPill, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}
            >
              <Text style={[styles.langText, { color: pal.textPrimary }]}>{bn ? 'EN' : 'বাং'}</Text>
            </Pressable>
          </View>
          <Text style={[styles.tagline, { color: pal.textPrimary }]}>
            {bn
              ? 'মালিকের কথা বুঝবে, সিলেটিতে কথা বলবে, ব্যবসা সামলাবে এবং জরুরি বিষয় সাথে সাথে জানাবে।'
              : 'Understands the owner in natural Sylheti, runs ABO ENTERPRISE on WhatsApp Business, and escalates urgent alerts.'}
          </Text>
          <View style={styles.badgeRow}>
            <ContextBadge tone="emerald" label={bn ? 'সিলেটি Live Voice' : 'Sylheti Live Voice'} />
            <ContextBadge tone="gold" label="WhatsApp Business" />
            <ContextBadge tone="ocean" label={bn ? '৫০০ পরিস্থিতি' : '500 Tests'} />
          </View>
        </HeroBento>

        <Animated.View style={shakeStyle}>
          <GlassCard>
            {/* .auth-tabs — three equal segments */}
            <View style={[styles.tabs, { backgroundColor: 'rgba(148, 163, 184, 0.12)' }]} accessibilityRole="tablist">
              {tabs.map((t) => {
                const active = t.key === tab;
                return (
                  <Pressable
                    key={t.key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => { tapSelect(); goTab(t.key); }}
                    style={[styles.tab, active && { backgroundColor: pal.glassDeep }]}
                  >
                    <Text style={[styles.tabText, { color: active ? ctx.emerald.hi : pal.textSecondary }]} numberOfLines={1}>{t.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {/* ── সাইন ইন ── */}
            {tab === 'login' && (step === 'form' || step === 'totp') ? (
              <View>
                <GlassCard tone="emerald" style={styles.note}>
                  <Text style={{ fontSize: 11.5, color: pal.textSecondary, fontFamily: fonts.medium }}>
                    <Text style={{ color: ctx.emerald.hi, fontFamily: fonts.bold }}>{bn ? 'মালিকের প্রবেশ: ' : 'Owner access: '}</Text>
                    {bn ? 'একবার ঢুকলে এই ফোন মনে থাকবে; পরের বার শুধু PIN বা আঙুলের ছাপ।' : 'Once in, this phone is remembered; next time only your PIN or fingerprint.'}
                  </Text>
                </GlassCard>
                <NField label={bn ? 'মালিকের ইমেইল / নম্বর' : 'Owner Email / Phone'} value={email}
                  onChangeText={(v) => { setEmail(v); if (idErr) setIdErr(''); }} placeholder="you@example.com / 01XXXXXXXXX" autofill="email" error={idErr} />
                <NField
                  label={bn ? 'পাসওয়ার্ড / পিন' : 'Password / PIN'}
                  value={password}
                  onChangeText={(v) => { setPassword(v); if (pwErr) setPwErr(''); }}
                  secure={!showPw}
                  autofill="password"
                  error={pwErr}
                  right={(
                    <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setShowPw((s) => !s)}>
                      <Text style={[styles.toggle, { color: ctx.emerald.hi }]}>{showPw ? (bn ? 'লুকান' : 'Hide') : (bn ? 'দেখুন' : 'Show')}</Text>
                    </Pressable>
                  )}
                />
                {step === 'totp' ? (
                  <NField label={bn ? 'Authenticator অ্যাপের ৬ সংখ্যার কোড' : 'Authenticator app code'} value={totp}
                    onChangeText={(v) => setTotp(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus />
                ) : null}
                <View style={styles.keepRow}>
                  <Text style={{ fontSize: 11.8, color: pal.textSecondary, fontFamily: fonts.medium }}>{bn ? '✓ এই ফোনে সেশন মনে থাকবে' : '✓ Keep signed in on this phone'}</Text>
                  <ContextBadge tone="ocean" label="Android Lock" />
                </View>
                <View style={{ gap: 8 }}>
                  <NocturneButton size="lg" label={busy ? wait : (bn ? 'SUMONIX AI-তে প্রবেশ করুন' : 'Sign In to SUMONIX AI')} disabled={busy} onPress={() => void signIn()} />
                  <NocturneButton size="lg" variant="ocean" icon="send" label={bn ? '১-ক্লিক কুইক ওনার প্রবেশ (Telegram)' : '1-Click Owner Quick Access (Telegram)'} disabled={busy} onPress={() => void startTelegram()} />
                  <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'বায়োমেট্রিক আনলক (ফিঙ্গারপ্রিন্ট)' : 'Biometric Fingerprint Unlock'}
                    disabled={busy} onPress={() => { tapSelect(); void signInPasskey(); }}>
                    <View style={[styles.bio, { borderColor: ctx.emerald.border, backgroundColor: ctx.emerald.soft }]}>
                      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.bioGlow, { borderColor: ctx.emerald.base }, bioGlow]} />
                      <NocturneIcon name="shield" size={16} color={ctx.emerald.hi} />
                      <Text style={[styles.bioText, { color: ctx.emerald.hi }]}>{bn ? 'বায়োমেট্রিক আনলক (ফিঙ্গারপ্রিন্ট)' : 'Biometric Fingerprint Unlock'}</Text>
                    </View>
                  </Pressable>
                  {pkNone ? (
                    <Text style={{ fontSize: 12, lineHeight: 18, textAlign: 'center', color: pal.textSecondary }}>
                      {bn ? 'প্রথমবার হলে অন্যভাবে ঢুকুন, তারপর তালার পেজে বা সেটিংসে আঙুলের ছাপ চালু করে নিন।' : 'First time? Sign in another way, then turn on fingerprint in the lock page or Settings.'}
                    </Text>
                  ) : null}
                </View>
                <Text style={[styles.otherHead, { color: pal.textMuted }]}>{bn ? 'অন্য উপায়ে প্রবেশ' : 'Other ways in'}</Text>
                <View style={styles.otherRow}>
                  <NocturneButton size="sm" variant="secondary" label={bn ? 'ইমেইল কোড' : 'E-mail code'} onPress={() => setStep('mail')} style={styles.otherBtn} />
                  <NocturneButton size="sm" variant="secondary" label={bn ? 'ফোন নম্বর' : 'Phone number'} onPress={() => setStep('phone')} style={styles.otherBtn} />
                  <NocturneButton size="sm" variant="secondary" label={bn ? 'পেয়ার কোড' : 'Pair code'} onPress={() => router.push('/pair' as never)} style={styles.otherBtn} />
                </View>
              </View>
            ) : null}

            {tab === 'login' && step === 'telegram' ? (
              <View style={{ gap: 10 }}>
                <GlassCard tone="ocean">
                  {tgState === 'asking' ? <Text style={{ color: pal.textPrimary }}>{bn ? 'আপনার Telegram বটকে জানাচ্ছি…' : 'Telling your Telegram bot…'}</Text> : null}
                  {tgState === 'waiting' ? (
                    <>
                      <Text style={{ color: pal.textPrimary, lineHeight: 22 }}>{bn ? 'Telegram খুলুন। আপনার বটের বার্তায় এই কোড মিলিয়ে “হ্যাঁ” চাপুন:' : 'Open Telegram and tap ✅ on your bot’s message with this code:'}</Text>
                      <Text style={[styles.bigCode, { color: pal.textPrimary }]}>{tgCode}</Text>
                      <Text style={{ color: pal.textMuted, textAlign: 'center' }}>{bn ? `অপেক্ষা করছি… ${bd(tgLeft)} সেকেন্ড বাকি আছে` : `Waiting… ${tgLeft} s left`}</Text>
                    </>
                  ) : null}
                  {tgState === 'denied' ? <Text style={{ color: pal.textPrimary }}>{bn ? 'আপনি “না” চেপেছেন, তাই ঢোকা হয়নি।' : 'You pressed “No”, so this phone was not let in.'}</Text> : null}
                  {tgState === 'expired' ? <Text style={{ color: pal.textPrimary }}>{bn ? 'সময় শেষ হয়ে গেছে। আবার চেষ্টা করুন।' : 'Time ran out. Please try again.'}</Text> : null}
                  {tgState === 'error' ? <Text style={{ color: pal.textPrimary }}>{tgError || (bn ? 'অনুরোধ যায়নি। অন্য পথে ঢুকুন।' : 'The request did not go. Use another way.')}</Text> : null}
                </GlassCard>
                {tgState === 'denied' || tgState === 'expired' || tgState === 'error'
                  ? <NocturneButton label={bn ? 'আবার চেষ্টা করুন' : 'Try again'} onPress={() => void startTelegram()} /> : null}
                {back}
              </View>
            ) : null}

            {tab === 'login' && step === 'mail' ? (
              <View style={{ gap: 6 }}>
                <NField label={bn ? 'আপনার ইমেইল' : 'Your e-mail'} value={email} onChangeText={setEmail} placeholder="you@example.com" autofill="email" autoFocus />
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? 'আপনার ইমেইলে একটা ৬ সংখ্যার কোড যাবে। পাসওয়ার্ড লাগবে না।' : 'A 6-digit code is sent to your e-mail. No password needed.'}</Text>
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'কোড পাঠান' : 'Send the code')} disabled={busy || !isEmail} onPress={() => void sendMail()} />
                {back}
              </View>
            ) : null}

            {tab === 'login' && step === 'mailcode' ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? `${email} ঠিকানায় কোড পাঠানো হয়েছে।` : `A code was sent to ${email}.`}</Text>
                <NField label={bn ? '৬ সংখ্যার কোড' : '6-digit code'} value={mailCode} onChangeText={(v) => setMailCode(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus />
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'প্রবেশ করুন' : 'Sign in')} disabled={busy || mailCode.length !== 6} onPress={() => void verifyMail()} />
                {back}
              </View>
            ) : null}

            {tab === 'login' && step === 'phone' ? (
              <View style={{ gap: 6 }}>
                <NField label={bn ? 'আপনার রাখা মোবাইল নম্বর' : 'Your saved mobile number'} value={phone} onChangeText={setPhone} placeholder="01XXXXXXXXX" keyboardType="numeric" autoFocus
                  error={phone.length > 0 && !phoneOk ? (bn ? 'নম্বরটি ১১ সংখ্যার হতে হবে, যেমন ০১৭XXXXXXXX' : 'It must be an 11-digit number like 017XXXXXXXX') : ''} />
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? 'আপনার ইমেইল ও Telegram-এ একটা ৬ সংখ্যার কোড যাবে। পাসওয়ার্ড লাগবে না।' : 'A 6-digit code is sent to your e-mail and Telegram.'}</Text>
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'কোড পাঠান' : 'Send the code')} disabled={busy || !phoneOk} onPress={() => void sendPhone()} />
                {back}
              </View>
            ) : null}

            {tab === 'login' && (step === 'phonecode' || step === 'phonetotp') ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? `${bd(phoneClean)} নম্বরের কোড আপনার ইমেইল ও Telegram-এ পাঠানো হয়েছে।` : `The code for ${phoneClean} was sent to your e-mail and Telegram.`}</Text>
                <NField label={bn ? '৬ সংখ্যার কোড' : '6-digit code'} value={mailCode} onChangeText={(v) => setMailCode(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus={step === 'phonecode'} />
                {step === 'phonetotp' ? (
                  <NField label={bn ? 'Authenticator অ্যাপের কোড' : 'Authenticator app code'} value={totp} onChangeText={(v) => setTotp(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus />
                ) : null}
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'প্রবেশ করুন' : 'Sign in')} disabled={busy || mailCode.length !== 6 || (step === 'phonetotp' && totp.length !== 6)} onPress={() => void verifyPhone()} />
                {back}
              </View>
            ) : null}

            {/* ── নতুন প্রোফাইল: one owner per app, so a new phone joins the owner's account ── */}
            {tab === 'register' ? (
              <View style={{ gap: 10 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>
                  {bn
                    ? 'SUMONIX AI একজন মালিকের। নতুন ফোন যুক্ত করতে ওয়েবসাইট বা Telegram থেকে পাওয়া কোড দিন, অথবা Telegram-এ এক চাপে অনুমোদন দিন। যুক্ত হলেই ৪ ধাপের সেটআপ শুরু হবে।'
                    : 'SUMONIX AI belongs to one owner. Add a new phone with the code from the website or Telegram, or approve it in Telegram with one tap. Setup starts right after.'}
                </Text>
                <NocturneButton size="lg" label={bn ? 'কোড দিয়ে এই ফোন যুক্ত করুন' : 'Add this phone with a code'} onPress={() => router.push('/pair' as never)} />
                <NocturneButton size="lg" variant="ocean" icon="send" label={bn ? 'Telegram-এ অনুমোদন দিয়ে যুক্ত করুন' : 'Add by approving in Telegram'}
                  disabled={busy} onPress={() => { setTab('login'); void startTelegram(); }} />
              </View>
            ) : null}

            {/* ── পিন রিসেট: the 6-digit code goes to the owner's Telegram bot and e-mail ── */}
            {tab === 'reset' && resetStep === 'req' ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>
                  {bn ? 'আপনার Telegram বট ও ইমেইলে একটি ৬ সংখ্যার কোড যাবে। সেটি দিয়ে নতুন পাসওয়ার্ড/পিন রাখুন।' : 'A 6-digit code goes to your Telegram bot and e-mail; use it to set a new password.'}
                </Text>
                <NField label={bn ? 'আপনার ইমেইল' : 'Your e-mail'} value={email} onChangeText={setEmail} placeholder="you@example.com" autofill="email" />
                <NocturneButton size="lg" label={busy ? wait : (bn ? '৬ সংখ্যার কোড পাঠান' : 'Send the 6-digit code')} disabled={busy || !isEmail} onPress={() => void requestResetOtp()} />
              </View>
            ) : null}
            {tab === 'reset' && resetStep === 'cfm' ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? `${email}-এর জন্য ৬ সংখ্যার কোড পাঠানো হয়েছে।` : `6-digit code sent for ${email}.`}</Text>
                <NField label={bn ? '৬ সংখ্যার যাচাই কোড' : '6-digit code'} value={resetOtp} onChangeText={(v) => setResetOtp(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus />
                <NField label={bn ? 'নতুন পাসওয়ার্ড / পিন (কমপক্ষে ৮ অক্ষর)' : 'New password (min 8 chars)'} value={newPass} onChangeText={setNewPass} secure autofill="password" />
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'পিন আপডেট করুন' : 'Update PIN')} disabled={busy || resetOtp.length !== 6 || newPass.length < 8} onPress={() => void confirmResetOtp()} />
                <NocturneButton variant="ghost" size="sm" icon="back" label={bn ? 'আবার কোড চাই' : 'Request a new code'} onPress={() => setResetStep('req')} />
              </View>
            ) : null}
          </GlassCard>
        </Animated.View>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 },
  heroBrand: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  heroName: { fontSize: 17.5, fontFamily: fonts.displayExtraBold },
  heroSub: { fontSize: 11, fontFamily: fonts.bold },
  langPill: { minWidth: 40, height: 30, borderRadius: 99, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  langText: { fontSize: 11.5, fontFamily: fonts.bold },
  tagline: { fontSize: 15.5, lineHeight: 22, fontFamily: fonts.displayBold },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 9 },
  tabs: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 12, marginBottom: 12 },
  tab: { flex: 1, paddingVertical: 7, paddingHorizontal: 6, borderRadius: 9, alignItems: 'center', justifyContent: 'center', minHeight: 34 },
  tabText: { fontSize: 12, fontFamily: fonts.bold },
  note: { paddingVertical: 8, paddingHorizontal: 11, marginBottom: 11 },
  group: { gap: 5, marginBottom: 11 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { fontSize: 12, fontFamily: fonts.bold },
  toggle: { fontSize: 11.5, fontFamily: fonts.bold, paddingHorizontal: 4 },
  input: { minHeight: 42, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 11, borderWidth: 1, fontSize: 13.5, fontFamily: fonts.medium },
  err: { fontSize: 11.5, fontFamily: fonts.semibold },
  keepRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8 },
  bio: { minHeight: 44, borderRadius: 12, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, overflow: 'hidden' },
  bioGlow: { borderRadius: 12, borderWidth: 2 },
  bioText: { fontSize: 13, fontFamily: fonts.bold },
  otherHead: { fontSize: 11, fontFamily: fonts.bold, marginTop: 14, marginBottom: 6, textAlign: 'center' },
  otherRow: { flexDirection: 'row', gap: 6 },
  otherBtn: { flex: 1 },
  hint: { fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium },
  bigCode: { fontSize: 40, fontFamily: fonts.bold, textAlign: 'center', marginVertical: 10 },
});
