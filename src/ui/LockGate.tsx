import { useCallback, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import * as LocalAuthentication from 'expo-local-authentication';
import { useSQLiteContext } from 'expo-sqlite';
import { useAppPreferences } from '../app/AppPreferences';
import { stillFor } from '../../modules/va-bridge';
import { AppIcon } from './AppIcon';
import { border, control, layout, opacity, radius, spacing, typography } from '../theme';

const toBn = (n: number): string => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]!);

// D9: a quick glance away keeps the app open; anything longer asks again.
const GRACE_MS = 120000; // leaving the app for under two minutes (to answer a message elsewhere) never asks again
// Phone still and untouched this long (10 minutes) means it is not with the owner.
const AWAY_SECONDS = 600;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'ok'] as const;

// Wrong-PIN brake: 5 wrong tries, then a wait that doubles (30 s up to 15 min). Persisted in SQLite so Force Stop cannot reset it.
const BRAKE_KEY = 'app_lock_brake';
const BRAKE_FREE_TRIES = 5;
const brake = { fails: 0, until: 0 };
function registerFail(): void {
  brake.fails += 1;
  if (brake.fails >= BRAKE_FREE_TRIES) brake.until = Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (brake.fails - BRAKE_FREE_TRIES));
}
const waitLeft = (): number => Math.max(0, Math.ceil((brake.until - Date.now()) / 1000));

export function LockGate({ children }: PropsWithChildren) {
  const db = useSQLiteContext();
  const { appLockEnabled, appLockBiometric, verifyAppLockPin, colors, language, reduceMotion, design } = useAppPreferences();
  const bn = language === 'bn';
  const saveBrake = useCallback(() => {
    void db.runAsync('INSERT OR REPLACE INTO app_preferences (key, value) VALUES (?, ?)', [BRAKE_KEY, JSON.stringify(brake)]).catch(() => {});
  }, [db]);
  const clearBrake = useCallback(() => {
    brake.fails = 0; brake.until = 0;
    void db.runAsync('DELETE FROM app_preferences WHERE key = ?', [BRAKE_KEY]).catch(() => {});
  }, [db]);
  const [unlocked, setUnlocked] = useState(false);
  const [entry, setEntry] = useState('');
  const [failed, setFailed] = useState(false);
  const backgroundedAt = useRef<number | null>(null);
  const bioTried = useRef(false);
  const [bioNonce, setBioNonce] = useState(0);
  // PBKDF2 now yields to the event loop while it derives the key (see backup/crypto.ts),
  // so a verification in flight can be superseded by a later keystroke before it resolves.
  // Only the most recent call's result is allowed to act.
  const verifyToken = useRef(0);
  const locked = appLockEnabled && !unlocked;
  const shake = useSharedValue(0);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));

  // Nudge the card sideways on a rejected PIN — the mutation lives in an effect (not a
  // memoised callback) so it plays well with the React Compiler immutability rule.
  useEffect(() => {
    if (!failed || reduceMotion) return;
    shake.set(withSequence(
      withTiming(-10, { duration: 45 }),
      withTiming(10, { duration: 45 }),
      withTiming(-6, { duration: 45 }),
      withTiming(0, { duration: 45 }),
    ));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed, reduceMotion]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background' || state === 'inactive') {
        if (backgroundedAt.current === null) backgroundedAt.current = Date.now();
      } else if (state === 'active') {
        if (backgroundedAt.current !== null && Date.now() - backgroundedAt.current > GRACE_MS) { setUnlocked(false); bioTried.current = false; }
        backgroundedAt.current = null;
      }
    });
    return () => sub.remove();
  }, []);

  // The owner just set a PIN (lock turned on while using the app): he is obviously here, so do not ask for it at once.
  const wasEnabled = useRef<boolean | null>(null);
  const lastTouchRef = useRef(0);
  useEffect(() => { lastTouchRef.current = Date.now(); }, []);
  useEffect(() => {
    if (wasEnabled.current === false && appLockEnabled) { setUnlocked(true); bioTried.current = true; }
    wasEnabled.current = appLockEnabled;
  }, [appLockEnabled]);

  // Not with the owner: the phone's own sensors say it has been still and untouched for a while (left on a desk), so the app locks
  // by itself and asks for the PIN again. The messages keep arriving in the background; only the screen is protected.
  useEffect(() => {
    if (!appLockEnabled) return undefined;
    // #43: still on the desk AND no touch in the app for the same time — reading the screen in the hand never locks it
    const check = () => {
      const still = stillFor();
      const idleSec = (Date.now() - lastTouchRef.current) / 1000;
      if (typeof still === 'number' && still > AWAY_SECONDS && idleSec > AWAY_SECONDS) { setUnlocked(false); bioTried.current = false; }
    };
    const id = setInterval(check, 30_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
    return () => { clearInterval(id); sub.remove(); };
  }, [appLockEnabled]);

  // Offer Face/Fingerprint as the fast path; the PIN pad is always the fallback.
  // মালিক আঙুলের ছাপ বন্ধ করে থাকলে (appLockBiometric off) নিজে থেকে বায়োমেট্রিক চাওয়া হয় না — শুধু PIN প্যাড থাকে।
  useEffect(() => {
    if (!locked || !appLockBiometric || bioTried.current) return;
    bioTried.current = true;
    let cancelled = false;
    (async () => {
      try {
        if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return;
        // `disableDeviceFallback: true` is load-bearing: without it, Android offers the
        // phone's own screen-lock credential as a fallback inside the biometric prompt,
        // which unlocks this app with a code that has nothing to do with the PIN the user
        // set for it — anyone who knows the phone's lock defeats App Lock entirely.
        const res = await LocalAuthentication.authenticateAsync({ promptMessage: bn ? 'SUMONIX AI খুলতে আঙুল দিন' : 'Unlock SUMONIX AI', disableDeviceFallback: true });
        if (!cancelled && res.success) setUnlocked(true);
      } catch { /* fall back to PIN */ }
    })();
    return () => { cancelled = true; };
  }, [locked, appLockBiometric, bioNonce, bn]);

  const [wait, setWait] = useState(0);
  useEffect(() => {
    let active = true;
    void db.getFirstAsync<{ value: string }>('SELECT value FROM app_preferences WHERE key = ?', [BRAKE_KEY]).then((row) => {
      if (!active || !row?.value) return;
      try {
        const parsed = JSON.parse(row.value) as { fails?: number; until?: number };
        if (typeof parsed.fails === 'number' && parsed.fails > brake.fails) brake.fails = parsed.fails;
        if (typeof parsed.until === 'number' && parsed.until > brake.until) brake.until = parsed.until;
        const left = waitLeft();
        if (left > 0) setWait(left);
      } catch { /* ignore corrupt entry */ }
    }).catch(() => {});
    return () => { active = false; };
  }, [db]);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const id = setInterval(() => setWait(waitLeft()), 1000);
    return () => clearInterval(id);
  }, [wait]);

  const press = useCallback((digit: string) => {
    if (waitLeft() > 0) { setWait(waitLeft()); return; }
    setFailed(false);
    setEntry(prev => (prev + digit).slice(0, 8));
  }, []);

  const wrongLenRef = useRef<number | null>(null);

  // Auto-unlocks the moment a typed prefix matches, so a shorter PIN never needs the OK
  // button. `verifyAppLockPin` derives a key with PBKDF2 and yields while it works, so a
  // fast second keystroke can resolve before this one does — the token guards against that
  // stale result flipping the screen open (or shut) after a newer attempt is already
  // underway. Counts 4–7 digit probing guesses on pause or backspace so brute force cannot bypass the brake.
  useEffect(() => {
    if (entry.length < 4) {
      if (wrongLenRef.current !== null && entry.length < wrongLenRef.current) {
        wrongLenRef.current = null;
        registerFail(); saveBrake(); setFailed(true); setWait(waitLeft());
      }
      return undefined;
    }
    const token = ++verifyToken.current;
    let cancelled = false;
    let pauseTimer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      const ok = await verifyAppLockPin(entry);
      if (cancelled || verifyToken.current !== token) return;
      if (ok) {
        wrongLenRef.current = null;
        clearBrake(); setUnlocked(true); setEntry('');
      } else if (entry.length >= 8) {
        wrongLenRef.current = null;
        registerFail(); saveBrake(); setFailed(true); setEntry(''); setWait(waitLeft());
      } else {
        if (wrongLenRef.current !== null && entry.length < wrongLenRef.current) {
          registerFail(); saveBrake(); setFailed(true); setWait(waitLeft());
        }
        wrongLenRef.current = entry.length;
        pauseTimer = setTimeout(() => {
          if (cancelled || verifyToken.current !== token) return;
          wrongLenRef.current = null;
          registerFail(); saveBrake(); setFailed(true); setEntry(''); setWait(waitLeft());
        }, 1400);
      }
    })();
    return () => { cancelled = true; if (pauseTimer) clearTimeout(pauseTimer); };
  }, [entry, verifyAppLockPin, clearBrake, saveBrake]);

  const submit = useCallback(() => {
    if (waitLeft() > 0) { setWait(waitLeft()); setEntry(''); return; }
    wrongLenRef.current = null;
    const token = ++verifyToken.current;
    void (async () => {
      const ok = await verifyAppLockPin(entry);
      if (verifyToken.current !== token) return;
      if (ok) { clearBrake(); setUnlocked(true); setEntry(''); }
      else { registerFail(); saveBrake(); setFailed(true); setEntry(''); setWait(waitLeft()); }
    })();
  }, [entry, verifyAppLockPin, clearBrake, saveBrake]);

  // #43 (audit 2026-12-22): the app stays mounted under the lock — it used to be removed while locked, so after unlocking
  // the owner was thrown back to Home instead of the chat he was reading. Every touch is remembered for the still-lock.
  const app = (
    <View
      style={{ flex: 1 }}
      onStartShouldSetResponderCapture={() => { lastTouchRef.current = Date.now(); return false; }}
      importantForAccessibility={appLockEnabled && locked ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </View>
  );
  if (!appLockEnabled || !locked) return <View style={{ flex: 1 }}>{app}</View>;

  const styles = makeStyles(colors, design);
  const dotCount = Math.max(6, Math.min(8, entry.length));
  // The pad + card need ~640dp stacked; on a short screen (small phone, large text)
  // a fixed centred View clips the bottom row with no way to reach it — scroll instead.
  return (
    <View style={{ flex: 1 }}>
    {app}
    <ScrollView style={styles.wrap} contentContainerStyle={styles.wrapContent} showsVerticalScrollIndicator={false} accessibilityViewIsModal accessibilityLabel={bn ? 'অ্যাপে তালা' : 'App locked'}>
      <Animated.View style={[styles.card, shakeStyle]}>
        <View style={styles.badge}><AppIcon name="lock-check-outline" size={control.iconSize + 12} color={design.lime} /></View>
        <View style={styles.dots}>
          {Array.from({ length: dotCount }, (_, i) => (
            <View key={i} style={[styles.dot, i < entry.length && styles.dotOn, failed && styles.dotFail]} />
          ))}
        </View>
        <Text style={[styles.error, !failed && wait <= 0 && styles.errorHidden]}>{wait > 0 ? (bn ? `অনেকবার ভুল হয়েছে। ${toBn(wait)} সেকেন্ড পরে আবার চেষ্টা করুন` : `Too many wrong tries. Try again in ${wait} s`) : (bn ? 'ভুল পিন — আবার চেষ্টা করুন' : 'Wrong PIN — try again')}</Text>
        {/* আঙুলের ছাপ বন্ধ থাকলে এই বোতামটিও থাকে না — খোলার একমাত্র পথ PIN প্যাড। */}
        {appLockBiometric ? (
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'আঙুলের ছাপ দিয়ে খুলুন' : 'Unlock with fingerprint'} onPress={() => { bioTried.current = false; setBioNonce(n => n + 1); }} hitSlop={8} style={({ pressed }) => StyleSheet.flatten([styles.bioBtn, pressed && styles.pressed])}>
            <AppIcon name="fingerprint" size={control.iconSize} color={colors.primary} />
          </Pressable>
        ) : null}
      </Animated.View>
      <View style={styles.pad}>
        {KEYS.map((key, idx) => {
          if (key === 'back') {
            return (
              <Pressable
                key={idx}
                accessibilityRole="button"
                accessibilityLabel={bn ? 'মুছুন' : 'Delete'}
                disabled={entry.length === 0}
                onPress={() => { setFailed(false); setEntry(prev => prev.slice(0, -1)); }}
                style={({ pressed }) => StyleSheet.flatten([styles.key, styles.keyGhost, entry.length === 0 && styles.keyDisabled, pressed && styles.pressed])}
              >
                <AppIcon name="backspace-outline" size={control.iconSize} color={colors.textSecondary} />
              </Pressable>
            );
          }
          if (key === 'ok') {
            return (
              <Pressable
                key={idx}
                accessibilityRole="button"
                accessibilityLabel={bn ? 'নিশ্চিত' : 'Confirm'}
                disabled={entry.length < 4}
                onPress={submit}
                style={({ pressed }) => StyleSheet.flatten([styles.key, styles.keyOk, entry.length < 4 && styles.keyDisabled, pressed && styles.pressed])}
              >
                <AppIcon name="arrow-right" size={control.iconSize} color={design.limeInk} />
              </Pressable>
            );
          }
          return (
            <Pressable
              key={idx}
              accessibilityRole="button"
              accessibilityLabel={key}
              onPress={() => press(key)}
              style={({ pressed }) => StyleSheet.flatten([styles.key, styles.keyFilled, pressed && styles.pressed])}
            >
              <Text style={styles.keyText}>{key}</Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
    </View>
  );
}

function makeStyles(colors: ReturnType<typeof useAppPreferences>['colors'], design: ReturnType<typeof useAppPreferences>['design']) {
  return StyleSheet.create({
    wrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.background, zIndex: layout.feedbackZIndex + 10, elevation: 2000 },
    wrapContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl, paddingVertical: spacing.xl, gap: spacing.lg },
    card: { alignItems: 'center', gap: spacing.xs },
    badge: { width: 84, height: 84, borderRadius: 22, backgroundColor: design.deepGreen, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm, ...(design.heroShadow ?? {}) },
    dots: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md, marginBottom: spacing.xs },
    dot: { width: 13, height: 13, borderRadius: radius.pill, borderWidth: border.medium, borderColor: colors.border },
    dotOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    dotFail: { borderColor: colors.danger },
    error: { color: colors.danger, ...typography.bodySmall, fontWeight: '800', marginTop: spacing.xs, minHeight: 44 },
    errorHidden: { opacity: 0 },
    bioBtn: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', marginTop: spacing.xs, borderRadius: 18, borderWidth: border.thin, borderColor: colors.border, backgroundColor: colors.surface },
    pad: { width: 264, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, justifyContent: 'center' },
    key: { width: 72, height: 72, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
    keyFilled: { backgroundColor: colors.surface, borderWidth: border.thin, borderColor: colors.border },
    keyGhost: { backgroundColor: 'transparent' },
    keyOk: { backgroundColor: design.lime },
    keyDisabled: { opacity: opacity.disabled },
    keyText: { color: colors.textPrimary, ...typography.title, fontFamily: typography.numeric.fontFamily },
    pressed: { opacity: opacity.pressed },
  });
}
