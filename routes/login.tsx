import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet, View, type KeyboardTypeOptions, type ReturnKeyTypeOptions, type TextInputProps } from 'react-native';
import { router } from 'expo-router';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { AppText as Text, AppTextInput } from '../src/ui/AppText';
import { AppIcon, type IconName } from '../src/ui/AppIcon';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { BrandMark } from '../src/va/BrandMark';
import { ContextBadge, GlassCard, HeroBento, NocturneButton, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { useAppPreferences } from '../src/app/AppPreferences';
import { fonts } from '../src/theme';
import { loginPassword, loginRequest, loginTelegramPoll, loginTelegramRequest, loginVerify, passkeyLogin } from '../modules/va-bridge';
import { APP_VERSION, SERVER } from '../src/va/config';
import { bd, num } from '../src/va/bd';
import { ownerErrorText } from '../src/va/errors';
import { tapSelect } from '../src/ui/haptics';

type Tab = 'login' | 'register' | 'reset';
type Step = 'form' | 'totp' | 'telegram' | 'mail' | 'mailcode' | 'phone' | 'phonecode' | 'phonetotp';
type ResetStep = 'req' | 'cfm';

/** Bangla digits to Latin, so a number typed as ০১৭… is read like 017…. */
const latin = (v: string) => v.replace(/[০-৯]/gu, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
const BD_PHONE = /^(?:\+?88)?01[3-9]\d{8}$/;
type TgState = 'asking' | 'waiting' | 'denied' | 'expired' | 'error';

/** One input in the Nocturne form style with leading icon, focus glow, and optional right action. */
function NField({
  label, icon, value, onChangeText, placeholder, secure, keyboardType, autofill, autoFocus, error, right, returnKeyType, onSubmitEditing,
}: {
  label: string; icon?: IconName; value: string; onChangeText: (v: string) => void; placeholder?: string; secure?: boolean;
  keyboardType?: KeyboardTypeOptions; autofill?: 'email' | 'password' | 'otp'; autoFocus?: boolean; error?: string;
  right?: React.ReactNode; returnKeyType?: ReturnKeyTypeOptions; onSubmitEditing?: () => void;
}) {
  const { pal, ctx } = useNocturnePalette();
  const [focused, setFocused] = useState(false);
  const auto: Partial<TextInputProps> = autofill === 'email' ? { autoComplete: 'email', textContentType: 'username', autoCapitalize: 'none' }
    : autofill === 'password' ? { autoComplete: 'password', textContentType: 'password', autoCapitalize: 'none' }
      : autofill === 'otp' ? { autoComplete: 'one-time-code', textContentType: 'oneTimeCode' } : {};
  return (
    <View style={styles.group}>
      <Text style={[styles.label, { color: pal.textPrimary }]}>{label}</Text>
      <View
        style={[
          styles.inputWrap,
          { backgroundColor: pal.glass, borderColor: error ? ctx.danger.base : focused ? ctx.emerald.base : pal.glassBorder },
          focused && !error ? { shadowColor: ctx.emerald.base, shadowOpacity: 0.28, shadowRadius: 8, elevation: 2 } : null,
        ]}
      >
        {icon ? <AppIcon name={icon} size={18} color={error ? ctx.danger.base : focused ? ctx.emerald.hi : pal.textMuted} /> : null}
        <AppTextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={pal.textMuted}
          secureTextEntry={secure}
          keyboardType={keyboardType}
          autoFocus={autoFocus}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          accessibilityLabel={label}
          {...auto}
          style={[styles.inputField, { color: pal.textPrimary }]}
        />
        {right}
      </View>
      {error ? (
        <View style={styles.errRow}>
          <AppIcon name="alert-circle-outline" size={13} color={ctx.danger.base} />
          <Text style={[styles.err, { color: ctx.danger.base }]}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Sign in — Professional Nocturne auth screen.
 * Keeps every real way in: password (+ authenticator), Telegram one-tap approval, passkey /
 * fingerprint, e-mail code, phone-number code, pairing code, and the 6-digit password reset.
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
  useEffect(() => {
    let alive = true;
    db.getFirstAsync<{ value: string }>("SELECT value FROM app_preferences WHERE key = 'lastLoginEmail'")
      .then((row) => { if (alive && row?.value) setEmail((cur) => cur || row.value); }).catch(() => {});
    return () => { alive = false; };
  }, [db]);
  const rememberEmail = () => { void db.runAsync("INSERT INTO app_preferences (key, value) VALUES ('lastLoginEmail', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", email.trim()).catch(() => {}); };
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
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

  // ── error shake and subtle fingerprint pulse ──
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
    pulse.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [pulse, reduceMotion]);
  const bioGlow = useAnimatedStyle(() => ({ opacity: 0.14 + pulse.value * 0.36, transform: [{ scale: 1 + pulse.value * 0.02 }] }));

  const fail = (msg?: string) => { shake(); showSnackbar(bn ? ownerErrorText(msg) : (msg || 'That did not work'), 'danger'); };

  // ── Telegram approval ──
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

  const emailTrim = email.trim();
  const isEmail = /.+@.+\..+/.test(emailTrim);
  const latinId = latin(emailTrim);
  const isPhone = !isEmail && latinId.replace(/\D/g, '').length >= 10;

  // ── e-mail / phone and password (+ authenticator) ──
  const signIn = async () => {
    const ie = isEmail || isPhone ? '' : (bn ? 'সঠিক ইমেইল বা মোবাইল নম্বর দিন।' : 'Enter a valid e-mail or phone number.');
    const pe = password ? '' : (bn ? 'পাসওয়ার্ড লিখুন।' : 'Enter your password.');
    setIdErr(ie); setPwErr(pe);
    if (ie || pe) { shake(); return; }
    if (step === 'totp' && totp.length !== 6) { shake(); return; }
    setBusy(true);
    try {
      const loginId = isPhone ? latinId.replace(/[\s-]/g, '') : emailTrim;
      const r = await loginPassword(SERVER, loginId, password, step === 'totp' ? latin(totp).replace(/\s+/g, '') : null, name);
      if (r.ok) { rememberEmail(); router.replace('/lock-setup' as never); return; }
      if (r.needTotp) { setStep('totp'); return; }
      fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };

  // ── e-mail code ──
  const sendMail = async () => {
    setBusy(true);
    try {
      const r = await loginRequest(SERVER, emailTrim);
      if (r.ok) { setStep('mailcode'); showSnackbar(bn ? 'কোড পাঠানো হয়েছে, ইমেইল দেখুন' : 'Code sent — check your e-mail', 'success'); } else fail(r.error);
    } catch { fail(); } finally { setBusy(false); }
  };
  const verifyMail = async () => {
    setBusy(true);
    try {
      const cleanCode = latin(mailCode).replace(/\D/g, '');
      const r = await loginVerify(SERVER, emailTrim, cleanCode, null, name);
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
      if (r.needTotp && step !== 'phonetotp') { setStep('phonetotp'); showSnackbar(bn ? 'এবার যাচাই অ্যাপের কোড দিন' : 'Now enter the authenticator app code', 'info'); return; }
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
        body: JSON.stringify({ email: emailTrim, channel: 'both' }),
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
        body: JSON.stringify({ email: emailTrim, otp_code: latin(resetOtp).replace(/\D/g, ''), new_password: newPass }),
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
  const wait = bn ? 'অপেক্ষা করুন…' : 'Please wait…';

  const tabs: { key: Tab; icon: IconName; label: string }[] = [
    { key: 'login', icon: 'login', label: bn ? 'প্রবেশ' : 'Sign In' },
    { key: 'register', icon: 'cellphone-link', label: bn ? 'নতুন ফোন' : 'New Phone' },
    { key: 'reset', icon: 'lock-reset', label: bn ? 'পাসওয়ার্ড' : 'Reset' },
  ];

  const eyeBtn = (shown: boolean, toggle: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={shown ? (bn ? 'লুকান' : 'Hide') : (bn ? 'দেখুন' : 'Show')} hitSlop={8} onPress={toggle} style={styles.eyeBtn}>
      <AppIcon name={shown ? 'eye-off-outline' : 'eye-outline'} size={18} color={pal.textSecondary} />
    </Pressable>
  );

  return (
    <Page title={bn ? 'সাইন ইন' : 'Sign in'} hideHeader bottomPadding={36}>
      <View style={{ gap: 14, paddingTop: 6 }}>
        {/* Professional Hero */}
        <HeroBento>
          <View style={styles.heroTop}>
            <View style={styles.heroBrand}>
              <BrandMark size={48} showName={false} />
              <View style={{ flexShrink: 1 }}>
                <Text style={[styles.heroName, { color: pal.textPrimary }]}>SUMONIX AI</Text>
                <Text style={[styles.heroSub, { color: ctx.emerald.hi }]}>{bn ? 'ব্যক্তিগত ও ব্যবসায়িক সহকারী · ABO ENTERPRISE' : 'Personal & Business Assistant · ABO ENTERPRISE'}</Text>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'English-এ দেখুন' : 'বাংলায় দেখুন'}
              onPress={() => { tapSelect(); void setLanguage(language === 'bn' ? 'en' : 'bn'); }}
              style={[styles.langPill, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}
            >
              <AppIcon name="translate" size={13} color={pal.textSecondary} />
              <Text style={[styles.langText, { color: pal.textPrimary }]}>{bn ? 'EN' : 'বাং'}</Text>
            </Pressable>
          </View>
          <Text style={[styles.tagline, { color: pal.textPrimary }]}>
            {bn
              ? 'সব বার্তা, কাজ ও জরুরি খবর এক নিরাপদ জায়গায় — শুধু মালিকের নিয়ন্ত্রণে।'
              : 'Every message, task and urgent alert in one secure place — under owner control.'}
          </Text>
          <View style={styles.badgeRow}>
            <ContextBadge tone="emerald" label={bn ? 'নিরাপদ প্রবেশ' : 'Secure Access'} />
            <ContextBadge tone="gold" label="WhatsApp Business" />
            <ContextBadge tone="ocean" label={bn ? 'ব্যক্তিগত সহকারী' : 'Personal Assistant'} />
          </View>
        </HeroBento>

        <Animated.View style={shakeStyle}>
          <GlassCard style={{ padding: 16 }}>
            {/* Three clean mode tabs */}
            <View style={[styles.tabs, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]} accessibilityRole="tablist">
              {tabs.map((t) => {
                const active = t.key === tab;
                return (
                  <Pressable
                    key={t.key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => { tapSelect(); goTab(t.key); }}
                    style={[styles.tab, active && { backgroundColor: pal.glassDeep, borderColor: ctx.emerald.border, borderWidth: 1 }]}
                  >
                    <AppIcon name={t.icon} size={14} color={active ? ctx.emerald.hi : pal.textMuted} />
                    <Text style={[styles.tabText, { color: active ? ctx.emerald.hi : pal.textSecondary }]} numberOfLines={1}>{t.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {/* ── প্রবেশ (Sign In) ── */}
            {tab === 'login' && (step === 'form' || step === 'totp') ? (
              <View>
                <NField
                  label={bn ? 'ইমেইল বা মোবাইল নম্বর' : 'E-mail or Mobile Number'}
                  icon="account-outline"
                  value={email}
                  onChangeText={(v) => { setEmail(v); if (idErr) setIdErr(''); }}
                  placeholder={bn ? 'you@example.com অথবা 01XXXXXXXXX' : 'you@example.com or 01XXXXXXXXX'}
                  autofill="email"
                  returnKeyType="next"
                  error={idErr}
                />
                <NField
                  label={bn ? 'পাসওয়ার্ড' : 'Password'}
                  icon="lock-outline"
                  value={password}
                  onChangeText={(v) => { setPassword(v); if (pwErr) setPwErr(''); }}
                  placeholder={bn ? 'আপনার পাসওয়ার্ড লিখুন' : 'Enter your password'}
                  secure={!showPw}
                  autofill="password"
                  returnKeyType="done"
                  onSubmitEditing={() => void signIn()}
                  error={pwErr}
                  right={eyeBtn(showPw, () => setShowPw((s) => !s))}
                />
                {step === 'totp' ? (
                  <NField
                    label={bn ? 'যাচাই অ্যাপের ৬ সংখ্যার কোড' : '6-digit Authenticator Code'}
                    icon="shield-key-outline"
                    value={totp}
                    onChangeText={(v) => setTotp(latin(v).replace(/\D/g, '').slice(0, 6))}
                    keyboardType="numeric"
                    autofill="otp"
                    returnKeyType="done"
                    onSubmitEditing={() => void signIn()}
                    autoFocus
                  />
                ) : null}

                <View style={styles.keepRow}>
                  <View style={styles.keepLeft}>
                    <AppIcon name="shield-check-outline" size={15} color={ctx.emerald.hi} />
                    <Text style={{ fontSize: 12, color: pal.textSecondary, fontFamily: fonts.medium }}>
                      {bn ? 'একবার ঢুকলে ফোন মনে থাকবে' : 'This phone stays remembered'}
                    </Text>
                  </View>
                  <ContextBadge tone="emerald" label={bn ? 'ফোন তালা' : 'App Lock'} />
                </View>

                <View style={{ gap: 9 }}>
                  <NocturneButton size="lg" label={busy ? wait : (bn ? 'প্রবেশ করুন' : 'Sign In')} disabled={busy} onPress={() => void signIn()} />

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={bn ? 'আঙুলের ছাপ দিয়ে প্রবেশ' : 'Sign in with fingerprint'}
                    disabled={busy}
                    onPress={() => { tapSelect(); void signInPasskey(); }}
                  >
                    <View style={[styles.bio, { borderColor: ctx.emerald.border, backgroundColor: ctx.emerald.soft }]}>
                      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.bioGlow, { borderColor: ctx.emerald.base }, bioGlow]} />
                      <AppIcon name="fingerprint" size={20} color={ctx.emerald.hi} />
                      <Text style={[styles.bioText, { color: ctx.emerald.hi }]}>{bn ? 'আঙুলের ছাপ দিয়ে প্রবেশ' : 'Sign in with Fingerprint'}</Text>
                    </View>
                  </Pressable>

                  <NocturneButton size="lg" variant="ocean" icon="send" label={bn ? 'Telegram-এ এক চাপে প্রবেশ' : 'One-Tap Telegram Approval'} disabled={busy} onPress={() => void startTelegram()} />

                  {pkNone ? (
                    <Text style={[styles.noteText, { color: pal.textSecondary }]}>
                      {bn ? 'প্রথমবার হলে পাসওয়ার্ড বা Telegram দিয়ে ঢুকুন, তারপর সেটিংসে আঙুলের ছাপ চালু করে নিন।' : 'First time? Sign in with password or Telegram, then enable fingerprint in Settings.'}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.dividerRow}>
                  <View style={[styles.dividerLine, { backgroundColor: pal.glassBorder }]} />
                  <Text style={[styles.otherHead, { color: pal.textMuted }]}>{bn ? 'অন্য উপায়ে প্রবেশ' : 'Other sign-in options'}</Text>
                  <View style={[styles.dividerLine, { backgroundColor: pal.glassBorder }]} />
                </View>

                <View style={styles.otherRow}>
                  <Pressable accessibilityRole="button" onPress={() => { tapSelect(); setStep('mail'); }} style={[styles.otherTile, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}>
                    <AppIcon name="email-fast-outline" size={18} color={pal.textPrimary} />
                    <Text style={[styles.otherTileText, { color: pal.textPrimary }]} numberOfLines={1}>{bn ? 'ইমেইল কোড' : 'E-mail code'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => { tapSelect(); setStep('phone'); }} style={[styles.otherTile, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}>
                    <AppIcon name="cellphone-key" size={18} color={pal.textPrimary} />
                    <Text style={[styles.otherTileText, { color: pal.textPrimary }]} numberOfLines={1}>{bn ? 'ফোন নম্বর' : 'Phone code'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => { tapSelect(); router.push('/pair' as never); }} style={[styles.otherTile, { borderColor: pal.glassBorder, backgroundColor: pal.glass }]}>
                    <AppIcon name="qrcode-scan" size={18} color={pal.textPrimary} />
                    <Text style={[styles.otherTileText, { color: pal.textPrimary }]} numberOfLines={1}>{bn ? 'পেয়ার কোড' : 'Pair code'}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {tab === 'login' && step === 'telegram' ? (
              <View style={{ gap: 10 }}>
                <GlassCard tone="ocean">
                  {tgState === 'asking' ? <Text style={{ color: pal.textPrimary }}>{bn ? 'আপনার Telegram বটকে জানাচ্ছি…' : 'Telling your Telegram bot…'}</Text> : null}
                  {tgState === 'waiting' ? (
                    <>
                      <Text style={{ color: pal.textPrimary, lineHeight: 22 }}>{bn ? 'Telegram খুলুন। আপনার বটের বার্তায় এই কোড মিলিয়ে “হ্যাঁ” চাপুন:' : 'Open Telegram and approve this code in your bot message:'}</Text>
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
              <View style={{ gap: 8 }}>
                <NField label={bn ? 'আপনার ইমেইল' : 'Your e-mail'} icon="email-outline" value={email} onChangeText={setEmail} placeholder="you@example.com" autofill="email" returnKeyType="done" onSubmitEditing={() => { if (isEmail && !busy) void sendMail(); }} autoFocus />
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? 'আপনার ইমেইলে একটি ৬ সংখ্যার কোড যাবে। পাসওয়ার্ড লাগবে না।' : 'A 6-digit code is sent to your e-mail. No password needed.'}</Text>
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'কোড পাঠান' : 'Send code')} disabled={busy || !isEmail} onPress={() => void sendMail()} />
                {back}
              </View>
            ) : null}

            {tab === 'login' && step === 'mailcode' ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? `${emailTrim} ঠিকানায় কোড পাঠানো হয়েছে।` : `A code was sent to ${emailTrim}.`}</Text>
                <NField label={bn ? '৬ সংখ্যার কোড' : '6-digit code'} icon="numeric" value={mailCode} onChangeText={(v) => setMailCode(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" returnKeyType="done" onSubmitEditing={() => { if (mailCode.length === 6 && !busy) void verifyMail(); }} autoFocus />
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'প্রবেশ করুন' : 'Sign in')} disabled={busy || mailCode.length !== 6} onPress={() => void verifyMail()} />
                {back}
              </View>
            ) : null}

            {tab === 'login' && step === 'phone' ? (
              <View style={{ gap: 8 }}>
                <NField label={bn ? 'আপনার রাখা মোবাইল নম্বর' : 'Your saved mobile number'} icon="cellphone" value={phone} onChangeText={setPhone} placeholder="01XXXXXXXXX" keyboardType="numeric" returnKeyType="done" onSubmitEditing={() => { if (phoneOk && !busy) void sendPhone(); }} autoFocus
                  error={phone.length > 0 && !phoneOk ? (bn ? 'নম্বরটি ১১ সংখ্যার হতে হবে, যেমন ০১৭XXXXXXXX' : 'It must be an 11-digit number like 017XXXXXXXX') : ''} />
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? 'আপনার ইমেইল ও Telegram-এ একটি ৬ সংখ্যার কোড যাবে। পাসওয়ার্ড লাগবে না।' : 'A 6-digit code is sent to your e-mail and Telegram.'}</Text>
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'কোড পাঠান' : 'Send code')} disabled={busy || !phoneOk} onPress={() => void sendPhone()} />
                {back}
              </View>
            ) : null}

            {tab === 'login' && (step === 'phonecode' || step === 'phonetotp') ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? `${bd(phoneClean)} নম্বরের কোড আপনার ইমেইল ও Telegram-এ পাঠানো হয়েছে।` : `The code for ${phoneClean} was sent to your e-mail and Telegram.`}</Text>
                <NField label={bn ? '৬ সংখ্যার কোড' : '6-digit code'} icon="numeric" value={mailCode} onChangeText={(v) => setMailCode(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus={step === 'phonecode'} />
                {step === 'phonetotp' ? (
                  <NField label={bn ? 'যাচাই অ্যাপের কোড' : 'Authenticator app code'} icon="shield-key-outline" value={totp} onChangeText={(v) => setTotp(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus />
                ) : null}
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'প্রবেশ করুন' : 'Sign in')} disabled={busy || mailCode.length !== 6 || (step === 'phonetotp' && totp.length !== 6)} onPress={() => void verifyPhone()} />
                {back}
              </View>
            ) : null}

            {/* ── নতুন ফোন যুক্ত করা ── */}
            {tab === 'register' ? (
              <View style={{ gap: 10 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>
                  {bn
                    ? 'SUMONIX AI শুধু মালিকের জন্য। নতুন ফোন যুক্ত করতে ওয়েবসাইট বা Telegram থেকে পাওয়া কোড দিন, অথবা Telegram-এ এক চাপে অনুমোদন দিন।'
                    : 'SUMONIX AI belongs to one owner. Add a new phone using a pairing code from the web or Telegram, or approve it in Telegram with one tap.'}
                </Text>
                <NocturneButton size="lg" label={bn ? 'কোড দিয়ে এই ফোন যুক্ত করুন' : 'Add this phone with a code'} onPress={() => router.push('/pair' as never)} />
                <NocturneButton size="lg" variant="ocean" icon="send" label={bn ? 'Telegram-এ অনুমোদন দিয়ে যুক্ত করুন' : 'Approve in Telegram'}
                  disabled={busy} onPress={() => { setTab('login'); void startTelegram(); }} />
              </View>
            ) : null}

            {/* ── পাসওয়ার্ড রিসেট ── */}
            {tab === 'reset' && resetStep === 'req' ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>
                  {bn ? 'আপনার Telegram বট ও ইমেইলে একটি ৬ সংখ্যার কোড যাবে। সেটি দিয়ে নতুন পাসওয়ার্ড সেট করতে পারবেন।' : 'A 6-digit code goes to your Telegram bot and e-mail to set a new password.'}
                </Text>
                <NField label={bn ? 'আপনার ইমেইল' : 'Your e-mail'} icon="email-outline" value={email} onChangeText={setEmail} placeholder="you@example.com" autofill="email" returnKeyType="done" onSubmitEditing={() => { if (isEmail && !busy) void requestResetOtp(); }} />
                <NocturneButton size="lg" label={busy ? wait : (bn ? '৬ সংখ্যার কোড পাঠান' : 'Send 6-digit code')} disabled={busy || !isEmail} onPress={() => void requestResetOtp()} />
              </View>
            ) : null}
            {tab === 'reset' && resetStep === 'cfm' ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.hint, { color: pal.textSecondary }]}>{bn ? `${emailTrim}-এর জন্য ৬ সংখ্যার কোড পাঠানো হয়েছে।` : `6-digit code sent for ${emailTrim}.`}</Text>
                <NField label={bn ? '৬ সংখ্যার যাচাই কোড' : '6-digit code'} icon="numeric" value={resetOtp} onChangeText={(v) => setResetOtp(latin(v).replace(/\D/g, '').slice(0, 6))} keyboardType="numeric" autofill="otp" autoFocus />
                <NField
                  label={bn ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)' : 'New password (min 8 chars)'}
                  icon="lock-reset"
                  value={newPass}
                  onChangeText={setNewPass}
                  secure={!showNewPw}
                  autofill="password"
                  right={eyeBtn(showNewPw, () => setShowNewPw((s) => !s))}
                />
                <NocturneButton size="lg" label={busy ? wait : (bn ? 'পাসওয়ার্ড বদলান' : 'Update password')} disabled={busy || resetOtp.length !== 6 || newPass.length < 8} onPress={() => void confirmResetOtp()} />
                <NocturneButton variant="ghost" size="sm" icon="back" label={bn ? 'আবার কোড চাই' : 'Request a new code'} onPress={() => setResetStep('req')} />
              </View>
            ) : null}
          </GlassCard>
        </Animated.View>

        {/* Quiet security footer */}
        <View style={styles.footer}>
          <AppIcon name="shield-lock-outline" size={14} color={pal.textMuted} />
          <Text style={[styles.footerText, { color: pal.textMuted }]}>
            {bn ? `নিরাপদ ব্যক্তিগত সংযোগ · সংস্করণ ${num(APP_VERSION, true)}` : `Private encrypted access · v${APP_VERSION}`}
          </Text>
        </View>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 },
  heroBrand: { flexDirection: 'row', alignItems: 'center', gap: 11, flexShrink: 1 },
  heroName: { fontSize: 19, lineHeight: 24, fontFamily: fonts.displayExtraBold, letterSpacing: 0.4 },
  heroSub: { fontSize: 11, lineHeight: 15, fontFamily: fonts.bold, marginTop: 1 },
  langPill: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 50, height: 32, borderRadius: 99, borderWidth: 1, justifyContent: 'center', paddingHorizontal: 10 },
  langText: { fontSize: 11.5, fontFamily: fonts.bold },
  tagline: { fontSize: 14.5, lineHeight: 21, fontFamily: fonts.semibold },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  tabs: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, borderWidth: 1, marginBottom: 14 },
  tab: { flex: 1, flexDirection: 'row', gap: 5, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center', minHeight: 36 },
  tabText: { fontSize: 12, fontFamily: fonts.bold },
  group: { gap: 6, marginBottom: 12 },
  label: { fontSize: 12.5, fontFamily: fonts.bold },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 46, paddingHorizontal: 12, borderRadius: 13, borderWidth: 1 },
  inputField: { flex: 1, fontSize: 14, fontFamily: fonts.medium, paddingVertical: 10 },
  eyeBtn: { padding: 4 },
  errRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  err: { fontSize: 11.5, fontFamily: fonts.semibold },
  keepRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 8 },
  keepLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  bio: { minHeight: 48, borderRadius: 13, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, overflow: 'hidden' },
  bioGlow: { borderRadius: 13, borderWidth: 2 },
  bioText: { fontSize: 13.5, fontFamily: fonts.bold },
  noteText: { fontSize: 12, lineHeight: 18, textAlign: 'center', fontFamily: fonts.medium },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16, marginBottom: 10 },
  dividerLine: { flex: 1, height: 1 },
  otherHead: { fontSize: 11.5, fontFamily: fonts.semibold },
  otherRow: { flexDirection: 'row', gap: 8 },
  otherTile: { flex: 1, borderRadius: 12, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', gap: 5 },
  otherTileText: { fontSize: 11.5, fontFamily: fonts.bold },
  hint: { fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium },
  bigCode: { fontSize: 40, fontFamily: fonts.bold, textAlign: 'center', marginVertical: 10 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 2 },
  footerText: { fontSize: 11.5, fontFamily: fonts.medium },
});
