import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useAppPreferences } from '../app/AppPreferences';
import { type ThemeColors } from '../theme';
import type { DesignTokens } from '../theme/designs';
import { getStatus, startService } from '../../modules/va-bridge';
import { useAppFeedback } from '../ui/AppFeedback';
import { formatBangladeshNumber } from '../i18n/date-time';
import { clearApiCache, va } from './api';
import { sameValue, useLoad } from './hooks';
import { assistantPower } from './labels';
import { useShell } from './shell';

/**
 * One header for the whole app, in the demo's two shapes:
 *  - main screens (হোম/ইনবক্স/কাজ/আরও/সহকারী): menu tile, "সুমন সহকারী" + live status,
 *    a deep-green voice tile and the bell with its urgent badge;
 *  - inner screens: a back tile, the page title and one short line under it, plus
 *    whatever action the page itself puts on the right.
 * Inner pages hand their title/subtitle/back/right to this header through Page
 * (setPageHeader below) instead of drawing a second header of their own.
 */
export type PageHeaderInfo = {
  pathname: string;
  title: string;
  subtitle?: string;
  back?: string;
  right?: ReactNode;
};

let pageHeader: PageHeaderInfo | null = null;
let pageHeaderOwner: object | null = null;
const pageHeaderListeners = new Set<() => void>();

/** Called by Page only. `owner` identifies the registering Page instance so a screen
 *  that is leaving cannot clear the header of the screen that replaced it. */
export function setPageHeader(info: PageHeaderInfo | null, owner: object): void {
  if (info === null && pageHeaderOwner !== owner) return;
  pageHeader = info;
  pageHeaderOwner = info === null ? null : owner;
  pageHeaderListeners.forEach((fn) => fn());
}

function subscribePageHeader(fn: () => void): () => void {
  pageHeaderListeners.add(fn);
  return () => pageHeaderListeners.delete(fn);
}

const MAIN_ROUTES = ['/', '/inbox', '/tasks', '/more', '/f0'];

export function AppHeader() {
  const { colors, language, design } = useAppPreferences();
  const bn = language === 'bn';
  const pathname = usePathname();
  const open = useShell((s) => s.open);
  const refresh = useShell((s) => s.refresh);
  const info = useSyncExternalStore(subscribePageHeader, () => pageHeader, () => pageHeader);
  const [spin, setSpin] = useState(false);
  const spinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (spinTimer.current) clearTimeout(spinTimer.current); }, []);
  const { showSnackbar } = useAppFeedback();

  // A real sync: it keeps turning until the server has really answered.
  const doRefresh = async () => {
    if (spin) return;
    clearApiCache();
    setSpin(true);
    if (spinTimer.current) clearTimeout(spinTimer.current);
    spinTimer.current = setTimeout(() => setSpin(false), 30000);
    try { startService(); } catch { /* the background sync starts itself anyway */ }
    let ok = true;
    try { await va.overview(); } catch { ok = false; }
    refresh();
    if (spinTimer.current) clearTimeout(spinTimer.current);
    setSpin(false);
    showSnackbar(
      ok ? (bn ? 'সব হালনাগাদ হয়েছে' : 'Everything is up to date') : (bn ? 'হালনাগাদ হয়নি — আবার চেষ্টা করুন' : 'Could not update — please try again'),
      ok ? 'success' : 'danger',
    );
  };

  const styles = useMemo(() => makeStyles(colors, design), [colors, design]);
  const overview = useLoad(() => va.overview(), 'overview', 30000, { always: true });
  const [snap, setSnap] = useState(() => ({ bridge: getStatus(), at: Date.now() }));
  useEffect(() => {
    const check = () => {
      if (AppState.currentState !== 'active') return;
      const next = getStatus();
      setSnap((prev) => (!sameValue(prev.bridge, next) || Date.now() - prev.at >= 16000 ? { bridge: next, at: Date.now() } : prev));
    };
    const id = setInterval(check, 10000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') setSnap({ bridge: getStatus(), at: Date.now() }); });
    return () => { clearInterval(id); sub.remove(); };
  }, []);
  const { bridge, at } = snap;
  const ov = overview.data;
  const urgent = ov?.urgent ?? 0;
  const power = assistantPower(ov);
  const assistantOn = power !== 'off' && power !== 'stopped';
  const age = bridge.lastOk ? at - bridge.lastOk : Infinity;
  const mood: 'red' | 'amber' | 'green' = !bridge.serviceAlive || (!!bridge.lastError && age > 300_000) ? 'red'
    : (!!bridge.lastError || bridge.queued > 0 || age > 90_000) ? 'amber' : 'green';

  const inner = !MAIN_ROUTES.includes(pathname) && info !== null && info.pathname === pathname ? info : null;
  if (inner) {
    return (
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={inner.back ? (bn ? `পেছনে: ${inner.back}` : `Back: ${inner.back}`) : (bn ? 'পেছনে' : 'Back')}
          hitSlop={8}
          onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/' as never); }}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        >
          <AppIcon name="arrow-left" size={23} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.innerTitle}>{inner.title}</Text>
          {inner.subtitle ? <Text numberOfLines={2} style={styles.innerSub}>{inner.subtitle}</Text> : null}
        </View>
        {inner.right}
      </View>
    );
  }

  const statusText = spin
    ? (bn ? 'হালনাগাদ হচ্ছে…' : 'Updating…')
    : power === 'stopped'
      ? (bn ? 'সহকারী থামানো আছে' : 'Assistant is stopped')
      : power === 'off'
      ? (bn ? 'সহকারী বন্ধ আছে' : 'Assistant is off')
      : mood === 'red'
        ? (bn ? 'সংযোগে সমস্যা — দেখুন' : 'Connection problem — tap to see')
        : mood === 'amber'
          ? (bn ? 'সচল · হালনাগাদ বাকি' : 'On · update pending')
          : (bn ? `সচল${ov?.status_now?.label ? ` · ${ov.status_now.label}` : ''}` : `On${ov?.status_now?.label ? ` · ${ov.status_now.label}` : ''}`);
  const dotColor = !assistantOn ? colors.warning : mood === 'green' ? '#39B56A' : mood === 'amber' ? '#D99A26' : colors.danger;

  return (
    <View style={styles.bar}>
      {/* Opens on touch-down (onPressIn) so it feels instant; onPress stays for
          accessibility activation, and opening twice is a no-op. hitSlop grows the
          48dp tile's touch area — the owner found the menu hard to hit. */}
      <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'মেনু খুলুন' : 'Open menu'} hitSlop={{ top: 12, bottom: 12, left: 12, right: 8 }} onPressIn={open} onPress={open} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
        <AppIcon name="menu" size={23} color={colors.textPrimary} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={bn ? 'অবস্থা দেখুন ও হালনাগাদ করুন' : 'See status and update'}
        onPress={() => {
          // "সহকারী বন্ধ আছে" says the assistant is off — tapping it must go
          // where it can be switched back on (নিয়ম ও অবস্থা, the master
          // switch), not run a refresh that leaves it off and then reports
          // "সব হালনাগাদ হয়েছে".
          if (!assistantOn && !spin) { router.push((power === 'stopped' ? '/master-plan' : '/rules') as never); return; }
          if (mood === 'red' && !spin) router.push('/health' as never);
          else void doRefresh();
        }}
        style={({ pressed }) => [styles.titleBlock, styles.statusHit, pressed && styles.pressed]}
      >
        <Text numberOfLines={1} style={styles.brand}>{bn ? 'সুমন সহকারী' : 'Sumon Assistant'}</Text>
        <View style={styles.statusRow}>
          <View style={[styles.dot, { backgroundColor: dotColor }]} />
          <Text numberOfLines={1} style={styles.statusText}>{statusText}</Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={bn ? 'সহকারীর সঙ্গে কথা বলুন' : 'Talk to the assistant'}
        hitSlop={6}
        onPress={() => {
          // Same as the bottom bar's Talk button: already on /f0, push would
          // stack a duplicate assistant screen per tap — replace instead.
          if (pathname === '/f0') router.replace('/f0?voice=1' as never);
          else router.push('/f0?voice=1' as never);
        }}
        style={({ pressed }) => [styles.tile, styles.voiceTile, pressed && styles.pressed]}
      >
        <AppIcon name="microphone" size={23} color={design.lime} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={urgent ? (bn ? `বিজ্ঞপ্তি, ${formatBangladeshNumber(urgent, language)}টি জরুরি` : `Notifications, ${urgent} urgent`) : (bn ? 'বিজ্ঞপ্তি' : 'Notifications')}
        hitSlop={{ top: 12, bottom: 12, left: 6, right: 12 }}
        onPress={() => router.push('/alerts' as never)}
        style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
      >
        <AppIcon name="bell-outline" size={23} color={colors.textPrimary} />
        {urgent ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{urgent > 9 ? (bn ? '৯+' : '9+') : formatBangladeshNumber(urgent, language)}</Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const makeStyles = (colors: ThemeColors, design: DesignTokens) => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: colors.background,
  },
  tile: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...(design.shadow ?? {}),
  },
  voiceTile: { backgroundColor: design.deepGreen, borderColor: design.deepGreen },
  pressed: { opacity: 0.72 },
  titleBlock: { flex: 1, minWidth: 0, justifyContent: 'center' },
  statusHit: { minHeight: 48 },
  brand: { color: colors.textPrimary, fontSize: 20, lineHeight: 26, fontWeight: '800' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { color: colors.textMuted, fontSize: 13, lineHeight: 18, flexShrink: 1 },
  innerTitle: { color: colors.textPrimary, fontSize: 22, lineHeight: 29, fontWeight: '800' },
  innerSub: { color: colors.textMuted, fontSize: 13.5, lineHeight: 19, marginTop: 2 },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  badgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
});
