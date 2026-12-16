import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { router, usePathname } from 'expo-router';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { AppConfirmDialog, useAppFeedback } from '../ui/AppFeedback';
import { useAppPreferences } from '../app/AppPreferences';
import { spacing, type AccentRole, type ThemeColors } from '../theme';
import { formatBangladeshNumber } from '../i18n/date-time';
import type { DesignTokens } from '../theme/designs';
import { getStatus, isInstalled, unpair, unsentWarning } from '../../modules/va-bridge';
import { MODULES, settingsKeyOf } from './modules';
import { computeChecks, verdict } from './connect';
import { useSQLiteContext } from 'expo-sqlite';
import { clearOfflineCache, useLoad } from './hooks';
import { va } from './api';
import { MENU, type MenuItem } from './menu';
import { useShell } from './shell';
import { PoweredBy } from './BrandMark';

/** The side menu: who is signed in, every part of the app, language and theme, and sign out. */

/** Drawer-only curated settings: the full settings list stays on the More page. */
const DRAWER_SETTINGS = new Set(['/settings', '/ai', '/master-plan', '/health', '/setup', '/vivo-setup', '/lock-setup', '/about']);

export function Drawer() {
  const db = useSQLiteContext();
  const { colors, language, reduceMotion, design, accents } = useAppPreferences();
  const bn = language === 'bn';
  // Selectors, not the whole store: a refresh tick or a custom-apps change must not
  // re-render the menu (that re-render landing mid-tap is what made taps feel dropped).
  const drawer = useShell((st) => st.drawer);
  const open = useShell((st) => st.open);
  const close = useShell((st) => st.close);
  const pathname = usePathname();
  // Like the AI keys page: only the apps you really connected are listed; every other app is connected from "All apps".
  // The menu is shut almost all the time, so its three loads only run while it is open:
  // badges/status come from the shared cache the instant it opens, then refresh quietly.
  const chans = useLoad(() => va.channels(), 'channels', 60000, { always: true, enabled: drawer });
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000, { always: true, enabled: drawer });
  const ov = useLoad(() => va.overview(), 'overview', 30000, { always: true, enabled: drawer });
  // Pending badge follows the server's total rule: held people are already inside
  // waiting, so they are not added a second time.
  const badgeFor = (href: string): number => href === '/inbox' ? (ov.data?.waiting ?? 0) : href === '/tasks' ? (ov.data?.tasks_open ?? 0) : href === '/pending' ? ((ov.data?.tasks_open ?? 0) + (ov.data?.waiting ?? 0) + (ov.data?.drafts ?? 0) + (ov.data?.failed_24h ?? 0)) : href === '/alerts' ? (ov.data?.urgent ?? 0) : 0;
  const tones = [accents.green, accents.blue, accents.orange, accents.purple, accents.red, accents.yellow];
  // Like Channels: a module whose settings switch is off stays out of the drawer too.
  const platforms = (cfg.data?.config as unknown as { platforms?: Record<string, { enabled?: boolean }> } | undefined)?.platforms;
  const hidden = useMemo(() => {
    const out = new Set<string>();
    for (const m of MODULES) {
      if (platforms?.[settingsKeyOf(m)]?.enabled === false) { out.add(m.key); continue; }
      try { if (verdict(computeChecks(m, { bridge: getStatus(), channels: chans.data ?? null, received: 0, installed: isInstalled })) === 'off') out.add(m.key); }
      catch { out.add(m.key); }
    }
    return out;
  }, [chans.data, platforms]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { showSnackbar } = useAppFeedback();
  const styles = useMemo(() => makeStyles(colors, design), [colors, design]);
  const panel = Math.min(330, width * 0.86);
  const x = useSharedValue(-panel);
  const [confirm, setConfirm] = useState(false);
  // The menu is drawn ONLY while it is open or sliding shut. When the state says "closed" it is removed after the slide, so a
  // stuck animation can never leave a ghost menu on the screen (owner bug: menu opened by itself / would not go away).
  const [gone, setGone] = useState(true);
  // One native status read per opening, not one per render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bridge = useMemo(() => getStatus(), [drawer]);

  // The menu always starts shut and shuts whenever the screen changes (owner bug, 2026-11-05).
  useEffect(() => { close(); }, [pathname, close]);
  useEffect(() => {
    if (!drawer) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [drawer, close]);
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

  // R1: a left-edge swipe zone so the menu opens with a swipe as well as the hamburger (the hamburger stays the
  // primary path). It is only mounted while the menu is shut; the veil owns the edge while it is open. The zone is
  // 36dp wide (24dp was hard to hit — owner: "সহজে আসে না"); the pan needs a real rightward move (8dp to arm,
  // 28dp — or a fling — to open) and fails on vertical movement, so taps pass through to the screen below and the
  // inbox filter chips / chat action strip horizontal scrollers are not stolen.
  const swipeOpened = useSharedValue(false);
  const edgeSwipe = useMemo(() => Gesture.Pan()
    .activeOffsetX(8)
    .failOffsetY([-16, 16])
    .onBegin(() => { swipeOpened.value = false; })
    // Open the moment the swipe is clearly a menu swipe, while the finger is still
    // moving — waiting for finger-up (the old onEnd-only check) read as "it ignores me".
    .onUpdate((e) => {
      if (!swipeOpened.value && (e.translationX >= 28 || e.velocityX > 350)) {
        swipeOpened.value = true;
        runOnJS(open)();
      }
    })
    .onEnd((e) => { if (!swipeOpened.value && (e.translationX >= 28 || e.velocityX > 350)) runOnJS(open)(); }),
  // swipeOpened is a shared value: its identity never changes, and listing it as a
  // dependency makes the compiler lint treat the worklet writes as mutations.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [open]);

  useEffect(() => {
    x.value = withTiming(drawer ? 0 : -panel, { duration: reduceMotion ? 0 : 180, easing: Easing.out(Easing.cubic) });
  }, [drawer, panel, reduceMotion, x]);
  useEffect(() => {
    const t = setTimeout(() => { if (!drawer) x.value = -panel; setGone(!drawer); }, drawer ? 0 : (reduceMotion ? 0 : 240));
    return () => clearTimeout(t);
  }, [drawer, panel, reduceMotion, x]);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const veil = useAnimatedStyle(() => ({ opacity: 1 + x.value / panel }));

  // Already on that screen: close the drawer and stay — push would stack a
  // duplicate of the same screen on every tap (Back then needs one press per tap).
  const go = useCallback((href: string) => { close(); if (href === pathname) return; router.push(href as never); }, [close, pathname]);
  const signOut = async () => {
    setConfirm(false);
    close();
    try { await va.logout(); } catch { /* the phone signs out locally even if the server cannot be reached */ }
    await clearOfflineCache(db);
    unpair();
    showSnackbar(bn ? 'সাইন আউট হয়েছে' : 'Signed out', 'info');
    router.replace('/login' as never);
  };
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
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={bn ? 'মেনু বন্ধ করুন' : 'Close menu'} onPress={close} />
      </Animated.View>
      <Animated.View style={[styles.panel, { width: panel, paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom + spacing.sm, paddingLeft: 14 + insets.left }, slide]}>
        <LinearGradient colors={design.drawerGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.account}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.kicker}>{bn ? 'সুমন সহকারী' : 'Sumon Assistant'}</Text>
            <Text numberOfLines={1} style={styles.name}>{bn ? 'আসসালামু আলাইকুম' : 'Assalamu alaikum'}</Text>
            <Text numberOfLines={2} style={styles.email}>
              {(ov.data ? (ov.data.enabled ? (bn ? 'সচল' : 'On') : (bn ? 'বন্ধ আছে' : 'Off')) : (bn ? 'এই ফোন জোড়া আছে' : 'This phone is connected'))}
              {ov.data?.urgent ? (bn ? ` · জরুরি ${formatBangladeshNumber(ov.data.urgent, language)}টি` : ` · ${ov.data.urgent} urgent`) : ''}
              {bridge.accountName ? `\n${bridge.accountName}` : ''}
            </Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'বন্ধ করুন' : 'Close'} hitSlop={10} onPress={close} style={({ pressed }) => [styles.x, pressed && { opacity: 0.55 }]}><AppIcon name="close" size={22} color="#FFFFFF" /></Pressable>
        </LinearGradient>
        {/* Owner 2026-12-16: the three things that matter, one tap each — assistant on/off, urgent, drafts waiting. */}
        <View style={{ flexDirection: 'row', gap: 6, marginTop: spacing.sm }}>
          {[
            { key: 'on', label: ov.data ? ((ov.data.active ?? ov.data.enabled) ? (bn ? 'সহকারী চালু' : 'Assistant on') : (bn ? 'সহকারী বন্ধ' : 'Assistant off')) : (bn ? 'সহকারী' : 'Assistant'), icon: 'power' as const, href: '/rules', warn: !!ov.data && !(ov.data.active ?? ov.data.enabled) },
            { key: 'urgent', label: `${bn ? 'জরুরি' : 'Urgent'} ${formatBangladeshNumber(ov.data?.urgent ?? 0, language)}`, icon: 'alert-circle-outline' as const, href: '/alerts', warn: (ov.data?.urgent ?? 0) > 0 },
            { key: 'drafts', label: `${bn ? 'খসড়া' : 'Drafts'} ${formatBangladeshNumber(ov.data?.drafts ?? 0, language)}`, icon: 'pencil-outline' as const, href: '/inbox?view=drafts', warn: false },
          ].map((p) => (
            <Pressable key={p.key} accessibilityRole="button" accessibilityLabel={p.label} onPress={() => go(p.href)}
              style={({ pressed }) => [{ flex: 1, minHeight: 44, borderRadius: 12, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
                backgroundColor: p.warn ? colors.danger + '1F' : colors.surfaceMuted }, pressed && { opacity: 0.75 }]}>
              <AppIcon name={p.icon} size={16} color={p.warn ? colors.danger : colors.primary} />
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 12.5, fontWeight: '700', color: p.warn ? colors.danger : colors.textPrimary }}>{p.label}</Text>
            </Pressable>
          ))}
        </View>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: spacing.md }}>
          {MENU.map((section) => {
            const items = section.items.filter((item) => {
              if (item.href.startsWith('/m/') && hidden.has(item.href.slice(3))) return false;
              // Already paired: no need to show pairing or sign-in again.
              if (bridge.paired && (item.href === '/pair' || item.href === '/login')) return false;
              // Drawer shows only the curated settings; the full list stays on the More page.
              if (section.key === 'settings' && !DRAWER_SETTINGS.has(item.href)) return false;
              return true;
            });
            if (items.length === 0) return null;
            return (
            <View key={section.key} style={{ marginTop: spacing.md }}>
              <Text style={styles.section}>{bn ? section.bn : section.en}</Text>
              {items.map((item, i) => (
                <DrawerItem key={item.href} item={item} bn={bn} language={language} styles={styles}
                  active={item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`)}
                  tone={tones[i % tones.length]!} badge={badgeFor(item.href)} onGo={go} />
              ))}
              {section.key === 'settings' ? (
                <Pressable accessibilityRole="button" onPress={() => go('/more')} style={({ pressed }) => [styles.item, pressed && { opacity: 0.85 }]}>
                  <View style={[styles.tile, { backgroundColor: tones[0]!.soft }]}><AppIcon name="format-list-bulleted" size={21} color={tones[0]!.on} /></View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={styles.itemLabel}>{bn ? 'সব সেটিং দেখুন' : 'See all settings'}</Text>
                    <Text numberOfLines={2} style={styles.itemHint}>{bn ? 'বাকি সব সেটিং ও হিসাব' : 'All other settings and records'}</Text>
                  </View>
                </Pressable>
              ) : null}
            </View>
            );
          })}
          <View style={{ marginTop: spacing.md }}>
            <Text style={styles.section}>{bn ? 'অ্যাকাউন্ট' : 'Account'}</Text>
            <Pressable accessibilityRole="button" onPress={() => setConfirm(true)} style={({ pressed }) => [styles.item, pressed && { opacity: 0.85 }]}>
              <View style={[styles.tile, { backgroundColor: accents.red.soft }]}><AppIcon name="logout" size={21} color={accents.red.on} /></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.itemLabel}>{bn ? 'সাইন আউট' : 'Sign out'}</Text>
                <Text numberOfLines={1} style={styles.itemHint}>{bn ? 'সহকারী বন্ধ হয়ে যাবে' : 'The assistant will stop'}</Text>
              </View>
            </Pressable>
          </View>
        </ScrollView>
        <PoweredBy />
      </Animated.View>
      <AppConfirmDialog visible={confirm} danger icon="logout" title={bn ? 'সাইন আউট করবেন?' : 'Sign out?'}
        description={(bn ? 'এই ফোন থেকে আর বার্তা সহকারীর কাছে যাবে না, জরুরি অ্যালার্মও বাজবে না। আবার ঢুকতে নতুন কোড বা অনুমোদন লাগবে।' : 'This phone will stop sending messages and will not ring for urgent alerts. You will need a new code or approval to sign in again.') + unsentWarning(bn)}
        cancelLabel={bn ? 'না' : 'No'} confirmLabel={bn ? 'সাইন আউট' : 'Sign out'} onCancel={() => setConfirm(false)} onConfirm={() => void signOut()} />
    </View>
  );
}

/** One menu row, memoised: a badge-count refresh while the menu is open re-renders
 *  only the rows whose count actually changed, not all ~35 rows. */
const DrawerItem = memo(function DrawerItem({ item, bn, language, styles, active, tone, badge, onGo }: {
  item: MenuItem; bn: boolean; language: 'bn' | 'en'; styles: ReturnType<typeof makeStyles>;
  active: boolean; tone: AccentRole; badge: number; onGo: (href: string) => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => onGo(item.href)} style={({ pressed }) => [styles.item, active && styles.itemActive, pressed && { opacity: 0.85 }]}>
      <View style={[styles.tile, { backgroundColor: tone.soft }]}><AppIcon name={item.icon} size={21} color={tone.on} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={styles.itemLabel}>{bn ? item.bn : item.en}</Text>
        <Text numberOfLines={2} style={styles.itemHint}>{bn ? item.hintBn : item.hintEn}</Text>
      </View>
      {badge > 0 ? <View style={styles.count}><Text style={styles.countText}>{badge > 99 ? (bn ? '৯৯+' : '99+') : formatBangladeshNumber(badge, language)}</Text></View> : null}
    </Pressable>
  );
});

const makeStyles = (colors: ThemeColors, design: DesignTokens) => StyleSheet.create({
  layer: { zIndex: 1000, elevation: 1000 },
  edgeZone: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 36, zIndex: 1000, elevation: 1000 },
  veil: { backgroundColor: colors.overlay },
  panel: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.background, paddingHorizontal: 14, borderTopRightRadius: 32, borderBottomRightRadius: 32, elevation: 1001 },
  account: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.smd, padding: 18, borderRadius: 32, overflow: 'hidden', ...(design.heroShadow ?? {}) },
  kicker: { color: design.lime, fontSize: 12.5, fontWeight: '800' },
  name: { color: '#FFFFFF', fontWeight: '800', fontSize: 20, marginTop: 4 },
  email: { color: '#D7ECDD', fontSize: 13.5, lineHeight: 20, marginTop: 3 },
  tile: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  x: { width: 48, height: 48, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  section: { color: colors.textMuted, fontSize: 12.5, fontWeight: '800', marginBottom: 8, marginLeft: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.smd, minHeight: 68, paddingHorizontal: 11, paddingVertical: 10, borderRadius: 22 },
  itemActive: { backgroundColor: colors.primaryTint },
  itemLabel: { color: colors.textPrimary, fontSize: 15.5, fontWeight: '700' },
  itemHint: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  count: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: design.lime, alignItems: 'center', justifyContent: 'center' },
  countText: { color: design.limeInk, fontSize: 11.5, fontWeight: '800' },
});
