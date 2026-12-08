import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Image, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { router, usePathname } from 'expo-router';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { AppButton } from '../ui/AppSurface';
import { AppConfirmDialog, useAppFeedback } from '../ui/AppFeedback';
import { useAppPreferences } from '../app/AppPreferences';
import { border, radius, spacing, type ThemeColors } from '../theme';
import type { DesignTokens } from '../theme/designs';
import { getStatus, isInstalled, unpair, unsentWarning } from '../../modules/va-bridge';
import { MODULES } from './modules';
import { computeChecks, verdict } from './connect';
import { useSQLiteContext } from 'expo-sqlite';
import { clearOfflineCache, useLoad } from './hooks';
import { va } from './api';
import { MENU } from './menu';
import { useShell } from './shell';
import { PoweredBy } from './BrandMark';

const LOGO = require('../../assets/icon.png');

/** The side menu: who is signed in, every part of the app, language and theme, and sign out. */
export function Drawer() {
  const db = useSQLiteContext();
  const { colors, language, reduceMotion, design } = useAppPreferences();
  const bn = language === 'bn';
  const { drawer, open, close } = useShell();
  const pathname = usePathname();
  // Like the AI keys page: only the apps you really connected are listed; every other app is connected from "All apps".
  const chans = useLoad(() => va.channels(), 'channels', 60000);
  const hidden = useMemo(() => {
    const out = new Set<string>();
    for (const m of MODULES) {
      try { if (verdict(computeChecks(m, { bridge: getStatus(), channels: chans.data ?? null, received: 0, installed: isInstalled })) === 'off') out.add(m.key); }
      catch { out.add(m.key); }
    }
    return out;
  }, [chans.data]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { showSnackbar } = useAppFeedback();
  const styles = useMemo(() => makeStyles(colors, design), [colors, design]);
  const panel = Math.min(320, width * 0.86);
  const x = useSharedValue(-panel);
  const [confirm, setConfirm] = useState(false);
  // The menu is drawn ONLY while it is open or sliding shut. When the state says "closed" it is removed after the slide, so a
  // stuck animation can never leave a ghost menu on the screen (owner bug: menu opened by itself / would not go away).
  const [gone, setGone] = useState(true);
  const bridge = getStatus();

  // The menu always starts shut and shuts whenever the screen changes (owner bug, 2026-11-05).
  useEffect(() => { close(); }, [pathname, close]);
  // R3: foregrounding used to shut the menu every time, so opening the menu and then coming back from another app (or
  // tapping just as navigation settled) made it vanish and the tap felt ignored. Now it only shuts after a long absence
  // (>60 s in the background). The 2026-11-05 guards stay: the menu still starts shut, still shuts on a screen change,
  // still shuts on a veil tap, a menu-item tap and the X — and it is unmounted while shut, so it cannot stick on screen.
  const backgroundedAt = useRef<number | null>(null);
  useEffect(() => {
    close();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgroundedAt.current = Date.now();
      else if (state === 'active') {
        const away = backgroundedAt.current === null ? 0 : Date.now() - backgroundedAt.current;
        backgroundedAt.current = null;
        if (away > 60_000) close();
      }
    });
    return () => sub.remove();
  }, [close]);

  // R1: a narrow left-edge swipe zone so the menu opens with a swipe as well as the hamburger (the hamburger stays the
  // primary path). It is only mounted while the menu is shut; the veil owns the edge while it is open. The pan needs a
  // real rightward move (12dp to arm, 40dp — or a fast fling — to open) and fails on vertical movement, so taps pass
  // through to the screen below and the inbox filter chips / chat action strip horizontal scrollers are not stolen.
  const edgeSwipe = useMemo(() => Gesture.Pan()
    .activeOffsetX(12)
    .failOffsetY([-12, 12])
    .onEnd((e) => { if (e.translationX >= 40 || e.velocityX > 500) open(); }), [open]);

  useEffect(() => {
    x.value = withTiming(drawer ? 0 : -panel, { duration: reduceMotion ? 0 : 220, easing: Easing.out(Easing.cubic) });
  }, [drawer, panel, reduceMotion, x]);
  useEffect(() => {
    const t = setTimeout(() => { if (!drawer) x.value = -panel; setGone(!drawer); }, drawer ? 0 : (reduceMotion ? 0 : 300));
    return () => clearTimeout(t);
  }, [drawer, panel, reduceMotion, x]);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const veil = useAnimatedStyle(() => ({ opacity: 1 + x.value / panel }));

  const go = (href: string) => { close(); router.push(href as never); };
  const signOut = async () => {
    setConfirm(false);
    close();
    try { await va.logout(); } catch { /* the phone signs out locally even if the server cannot be reached */ }
    await clearOfflineCache(db);
    unpair();
    showSnackbar(bn ? 'সাইন আউট হয়েছে' : 'Signed out', 'info');
    router.replace('/login' as never);
  };
  // P1-13: one neutral tile colour for every entry; only the active item gets colour.
  if (!drawer && gone) {
    return (
      <GestureDetector gesture={edgeSwipe}>
        <View style={styles.edgeZone} />
      </GestureDetector>
    );
  }
  return (
    <View style={[StyleSheet.absoluteFill, styles.layer]} pointerEvents={drawer ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.veil, veil]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={bn ? 'মেনু বন্ধ করুন' : 'Close menu'} onPress={close} />
      </Animated.View>
      <Animated.View style={[styles.panel, { width: panel, paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom + spacing.sm }, slide]}>
        <LinearGradient colors={design.drawerGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.account}>
          <View style={styles.avatar}><Image source={LOGO} style={styles.logo} accessibilityLabel={bn ? 'সুমনের ভার্চুয়াল সহকারী' : "Sumon's Virtual Assistant"} /></View>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={styles.name}>{bridge.accountName || (bn ? 'মালিক' : 'Owner')}</Text>
            <Text numberOfLines={1} style={styles.email}>{bridge.accountEmail || (bridge.accountName ? `${bn ? 'Telegram/ফোন লগইন' : 'Telegram/phone login'}` : (bn ? 'এই ফোন জোড়া আছে' : 'This phone is paired'))}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'বন্ধ' : 'Close'} onPress={close} style={({ pressed }) => [styles.x, pressed && { opacity: 0.55 }]}><AppIcon name="close" size={22} color="#FFFFFF" /></Pressable>
        </LinearGradient>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: spacing.md }}>
          {MENU.map((section) => (
            <View key={section.key} style={{ marginTop: spacing.md }}>
              <Text style={styles.section}>{bn ? section.bn : section.en}</Text>
              {section.items.filter((item) => !(item.href.startsWith('/m/') && hidden.has(item.href.slice(3)))).map((item) => {
                const active = item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Pressable key={item.href} accessibilityRole="button" onPress={() => go(item.href)} style={({ pressed }) => [styles.item, active && styles.itemActive, pressed && { opacity: 0.9 }]}>
                    <View style={[styles.tile, { backgroundColor: active ? colors.primary : colors.surfaceMuted }]}><AppIcon name={item.icon} size={20} color={active ? colors.onPrimary : colors.textMuted} /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.itemLabel, active && { color: colors.primary }]}>{bn ? item.bn : item.en}</Text>
                      <Text numberOfLines={1} style={styles.itemHint}>{bn ? item.hintBn : item.hintEn}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
        <View style={{ gap: spacing.sm }}>
          <AppButton variant="secondary" icon="logout" label={bn ? 'সাইন আউট' : 'Sign out'} onPress={() => setConfirm(true)} />
          <PoweredBy />
        </View>
      </Animated.View>
      <AppConfirmDialog visible={confirm} danger icon="logout" title={bn ? 'সাইন আউট করবেন?' : 'Sign out?'}
        description={(bn ? 'এই ফোন থেকে আর বার্তা সার্ভারে যাবে না, জরুরি অ্যালার্মও বাজবে না। আবার ঢুকতে নতুন কোড বা অনুমোদন লাগবে।' : 'This phone will stop syncing and will not ring for urgent alerts. You will need a new code or approval to sign in again.') + unsentWarning(bn)}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'সাইন আউট' : 'Sign out'} onCancel={() => setConfirm(false)} onConfirm={() => void signOut()} />
    </View>
  );
}

const makeStyles = (colors: ThemeColors, design: DesignTokens) => StyleSheet.create({
  // On Android a view with elevation (the bottom bar) is drawn above later siblings; the menu needs a higher elevation to cover it.
  layer: { zIndex: 1000, elevation: 1000 },
  // R1: the left-edge swipe zone (≤24px). Rendered only while the menu is shut; a plain view with no press handler, so
  // taps that do not become a rightward swipe fall through to the screen below.
  edgeZone: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 24, zIndex: 1000, elevation: 1000 },
  veil: { backgroundColor: colors.overlay },
  panel: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.surface, paddingHorizontal: spacing.md, borderRightWidth: border.thin, borderRightColor: colors.border, borderTopRightRadius: 28, borderBottomRightRadius: 28, justifyContent: 'space-between', elevation: 1001 },
  account: { flexDirection: 'row', alignItems: 'center', gap: spacing.smd, padding: spacing.md, borderRadius: design.radiusCard, overflow: 'hidden', ...(design.heroShadow ?? {}) },
  avatar: { width: 60, height: 60, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.92)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  logo: { width: 52, height: 52, borderRadius: 14 },
  name: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  email: { color: 'rgba(255,255,255,0.88)', fontSize: 12 },
  tile: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  x: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  section: { color: colors.textMuted, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginBottom: 4, marginLeft: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.smd, minHeight: 52, paddingHorizontal: spacing.smd, borderRadius: design.radiusButton },
  itemActive: { backgroundColor: colors.primaryTint },
  itemLabel: { color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
  itemHint: { color: colors.textMuted, fontSize: 12 },
  row: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  pill: { paddingHorizontal: 14, minHeight: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', borderWidth: border.thin, borderColor: colors.border, backgroundColor: colors.surfaceMuted },
  pillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { color: colors.textPrimary, fontSize: 13, fontWeight: '600' },
});
