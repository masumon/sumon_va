import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Image, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { router, usePathname } from 'expo-router';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text } from '../ui/AppText';
import { useAppPreferences } from '../app/AppPreferences';
import { fonts } from '../theme';
import { CONTEXT_TOKENS, CONTEXT_TOKENS_LIGHT, NOCTURNE_DARK, NOCTURNE_LIGHT, NOCTURNE_PAGES, type NocturnePageId } from '../theme/nocturne';
import { NocturneIcon, type NocturneIconName } from '../ui/nocturne/NocturneIcons';
import { NocturneButton, NocturneIconButton } from '../ui/nocturne/NocturnePrimitives';
import { useLoad } from './hooks';
import { va } from './api';
import { useShell } from './shell';
import { tapSelect } from '../ui/haptics';

const LOGO = require('../../assets/icon.png');

type DrawerNavRow = {
  pageId?: NocturnePageId;
  href: string;
  icon: NocturneIconName;
  labelBn: string;
  labelEn: string;
  badge?: string | number;
  badgeTone?: 'emerald' | 'gold' | 'danger';
  biz?: boolean;
};

/**
 * 1:1 Nocturne Sidebar Drawer (#sidebar, 84% width, max 308px, lines 391–408, 593–605 & 1234–1270 of sumonix-ai-app-final.html).
 * Left-edge < 28dp swipe opens; left swipe dx < -60 closes. Keeps BrandMark logo & access to all 10 core pages + /more.
 */
export function Drawer() {
  const { language, setLanguage, themeMode, reduceMotion } = useAppPreferences();
  const bn = language === 'bn';
  const dark = themeMode !== 'light';
  const pal = dark ? NOCTURNE_DARK : NOCTURNE_LIGHT;
  const tok = dark ? CONTEXT_TOKENS : CONTEXT_TOKENS_LIGHT;

  const drawer = useShell((st) => st.drawer);
  const open = useShell((st) => st.open);
  const close = useShell((st) => st.close);
  const promptLogout = useShell((st) => st.promptLogout);
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const ov = useLoad(() => va.overview(), 'overview', 30000, { always: true, enabled: drawer });
  const unreadWa = ov.data?.waiting ?? 0;
  const pendingAppr = (ov.data?.drafts ?? 0) + (ov.data?.urgent ?? 0);
  const pendingTasks = ov.data?.tasks_open ?? 0;
  const aiOn = ov.data ? (ov.data.active ?? ov.data.enabled) && !ov.data.emergency_stop : null;
  // Only a real Bangla label is shown ("অবস্থা: মিটিংয়ে"); an unknown status falls back to its code, which is never shown.
  const rawStatus = ov.data?.status_now?.label ?? '';
  const statusLine = bn && /[\u0980-\u09FF]/.test(rawStatus) ? `অবস্থা: ${rawStatus}` : '';
  const unreadAlerts = ov.data ? (ov.data.urgent_total ?? ov.data.urgent + (ov.data.alerts_held?.count ?? 0)) : 0;

  const panel = Math.min(308, Math.round(width * 0.84));
  const x = useSharedValue(-panel);
  const [gone, setGone] = useState(true);

  useEffect(() => { close(); }, [pathname, close]);
  useEffect(() => {
    if (!drawer) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [drawer, close]);

  const backgroundedAt = useRef<number | null>(null);
  useEffect(() => {
    close();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') backgroundedAt.current = Date.now();
      else if (st === 'active') {
        const away = backgroundedAt.current === null ? 0 : Date.now() - backgroundedAt.current;
        backgroundedAt.current = null;
        if (away > 60_000) close();
      }
    });
    return () => sub.remove();
  }, [close]);

  const swipeOpened = useSharedValue(false);
  const edgeSwipe = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX(8)
        .failOffsetY([-16, 16])
        .onBegin(() => { swipeOpened.value = false; })
        .onUpdate((e) => {
          if (!swipeOpened.value && (e.translationX >= 42 || e.velocityX > 380)) {
            swipeOpened.value = true;
            runOnJS(open)();
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open],
  );

  const closeSwipe = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX(-12)
        .failOffsetY([-24, 24])
        .onEnd((e) => {
          if (e.translationX < -60 || e.velocityX < -400) runOnJS(close)();
        }),
    [close],
  );

  useEffect(() => {
    x.value = withTiming(drawer ? 0 : -panel, { duration: reduceMotion ? 0 : 220, easing: Easing.out(Easing.cubic) });
  }, [drawer, panel, reduceMotion, x]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!drawer) x.value = -panel;
      setGone(!drawer);
    }, drawer ? 0 : reduceMotion ? 0 : 240);
    return () => clearTimeout(t);
  }, [drawer, panel, reduceMotion, x]);

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const veil = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 + x.value / panel) }));

  const go = useCallback(
    (href: string) => {
      tapSelect();
      close();
      if (href === pathname) return;
      // Let the close animation start first so the tap feels instant, then switch the page.
      requestAnimationFrame(() => router.replace(href as never));
    },
    [close, pathname],
  );

  if (!drawer && gone) {
    return (
      <GestureDetector gesture={edgeSwipe}>
        <View style={styles.edgeZone} />
      </GestureDetector>
    );
  }

  const groups: { lbl: string; rows: DrawerNavRow[] }[] = [
    {
      lbl: bn ? 'মূল ওয়ার্কস্পেস' : 'Core Workspaces',
      rows: [
        { pageId: 'home', href: '/', icon: 'home', labelBn: NOCTURNE_PAGES.home.bn, labelEn: NOCTURNE_PAGES.home.en, badge: pendingAppr || undefined, badgeTone: 'gold' },
        { pageId: 'inbox', href: '/inbox', icon: 'whatsapp', labelBn: NOCTURNE_PAGES.inbox.bn, labelEn: NOCTURNE_PAGES.inbox.en, badge: unreadWa || undefined, badgeTone: 'emerald' },
        { pageId: 'ai', href: '/f0', icon: 'mic', labelBn: NOCTURNE_PAGES.ai.bn, labelEn: NOCTURNE_PAGES.ai.en },
        { href: '/pc', icon: 'monitor', labelBn: 'আমার পিসি', labelEn: 'My PC' },
        { pageId: 'contacts', href: '/profile', icon: 'users', labelBn: NOCTURNE_PAGES.contacts.bn, labelEn: NOCTURNE_PAGES.contacts.en },
        { pageId: 'tasks', href: '/tasks', icon: 'check', labelBn: NOCTURNE_PAGES.tasks.bn, labelEn: NOCTURNE_PAGES.tasks.en, badge: pendingTasks || undefined, badgeTone: 'emerald' },
      ],
    },
    {
      lbl: 'ABO ENTERPRISE',
      rows: [
        { pageId: 'abo', href: '/shop', icon: 'store', labelBn: NOCTURNE_PAGES.abo.bn, labelEn: NOCTURNE_PAGES.abo.en, biz: true },
      ],
    },
    {
      lbl: bn ? 'নিয়ন্ত্রণ ও পরীক্ষা' : 'Control & tests',
      rows: [
        { pageId: 'brain', href: '/ai-audit', icon: 'cpu', labelBn: NOCTURNE_PAGES.brain.bn, labelEn: NOCTURNE_PAGES.brain.en },
        { href: '/setup', icon: 'shield', labelBn: 'অনুমতি ও সুরক্ষা', labelEn: 'Permissions' },
        { pageId: 'alerts', href: '/alerts', icon: 'bell', labelBn: NOCTURNE_PAGES.alerts.bn, labelEn: NOCTURNE_PAGES.alerts.en, badge: unreadAlerts || undefined, badgeTone: 'danger' },
        { pageId: 'settings', href: '/settings', icon: 'settings', labelBn: NOCTURNE_PAGES.settings.bn, labelEn: NOCTURNE_PAGES.settings.en },
        { href: '/more', icon: 'grid', labelBn: 'আরও সব পাতা', labelEn: 'All pages' },
      ],
    },
  ];

  return (
    <View style={[StyleSheet.absoluteFill, styles.layer]} pointerEvents={drawer ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.veil, veil]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={bn ? 'মেনু বন্ধ করুন' : 'Close menu'} onPress={close} />
      </Animated.View>
      <GestureDetector gesture={closeSwipe}>
        <Animated.View
          style={[
            styles.panel,
            {
              width: panel,
              backgroundColor: pal.glassDeep,
              borderRightColor: tok.emerald.border,
              paddingTop: Math.max(12, insets.top + 8),
              paddingBottom: Math.max(14, insets.bottom + 10),
            },
            slide,
          ]}
        >
          <View style={[styles.topRow, { borderBottomColor: pal.glassBorder }]}>
            <View style={styles.brandRow}>
              <View style={[styles.logoTile, { backgroundColor: tok.emerald.soft, borderColor: tok.emerald.border }]}>
                <Image source={LOGO} resizeMode="contain" fadeDuration={0} style={{ width: 26, height: 26, borderRadius: 7 }} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.brandName, { color: pal.textPrimary }]} numberOfLines={1}>SUMONIX AI</Text>
                <Text style={[styles.brandSub, { color: tok.emerald.hi }]} numberOfLines={1}>
                  {bn ? 'মালিক: সুমন • সিলেটি প্রাইমারি' : 'Owner: Sumon • Sylheti Core'}
                </Text>
              </View>
            </View>
            <NocturneIconButton icon="close" accessibilityLabel={bn ? 'বন্ধ করুন' : 'Close'} onPress={close} />
          </View>

          <View style={[styles.profile, { backgroundColor: tok.emerald.soft, borderColor: tok.emerald.border }]}>
            <View style={[styles.avatar, { backgroundColor: tok.emerald.base }]}>
              <Text style={styles.avatarTxt}>{bn ? 'সু' : 'S'}</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.profileName, { color: pal.textPrimary }]} numberOfLines={1}>{bn ? 'সুমন' : 'Sumon'}</Text>
              <Text style={[styles.profileSub, { color: pal.textSecondary }]} numberOfLines={1}>
                {aiOn === null ? (bn ? 'অবস্থা দেখা হচ্ছে…' : 'Checking…') : aiOn ? (statusLine || (bn ? 'সহকারী চালু আছে' : 'Assistant is on')) : (bn ? 'সহকারী বন্ধ আছে' : 'Assistant is off')}
              </Text>
            </View>
            <View style={[styles.dot, { backgroundColor: aiOn === null ? pal.textMuted : aiOn ? tok.emerald.base : tok.danger.base }]} />
          </View>

          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={styles.navScroll}>
            {groups.map((g) => (
              <View key={g.lbl} style={{ marginBottom: 6 }}>
                <Text style={[styles.secLbl, { color: pal.textMuted }]}>{g.lbl}</Text>
                {g.rows.map((r) => {
                  const active = r.href === '/' ? pathname === '/' : pathname === r.href || pathname.startsWith(`${r.href}/`);
                  const activeFg = r.biz ? tok.gold.hi : tok.emerald.hi;
                  const activeBorder = r.biz ? tok.gold.border : tok.emerald.border;
                  const badgeTok = tok[r.badgeTone ?? 'emerald'];

                  const content = (
                    <>
                      <NocturneIcon name={r.icon} size={20} color={active ? activeFg : pal.textSecondary} />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.itemText,
                          {
                            color: active ? activeFg : pal.textSecondary,
                            fontFamily: active ? fonts.bold : fonts.semibold,
                          },
                        ]}
                      >
                        {bn ? r.labelBn : r.labelEn}
                      </Text>
                      {r.badge !== undefined && r.badge !== 0 ? (
                        <View style={[styles.navBadge, { backgroundColor: badgeTok.soft }]}>
                          <Text style={[styles.navBadgeTxt, { color: badgeTok.hi }]} maxFontSizeMultiplier={1.1}>
                            {String(r.badge)}
                          </Text>
                        </View>
                      ) : null}
                    </>
                  );

                  return (
                    <Pressable key={r.href} accessibilityRole="button" onPress={() => go(r.href)} style={{ marginBottom: 2 }}>
                      {active ? (
                        <LinearGradient
                          colors={dark
                            ? (r.biz ? ['rgba(245, 158, 11, 0.18)', 'rgba(17, 27, 41, 0.48)'] : ['rgba(16, 185, 129, 0.18)', 'rgba(14, 58, 77, 0.26)'])
                            : (r.biz ? [tok.gold.cardStart, '#FFFFFF'] : [tok.emerald.cardStart, '#FFFFFF'])}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 1 }}
                          style={[styles.navItem, { borderColor: activeBorder }]}
                        >
                          {content}
                        </LinearGradient>
                      ) : (
                        <View style={[styles.navItem, { borderColor: 'transparent' }]}>{content}</View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ))}

            <View style={[styles.footerRow, { borderTopColor: pal.glassBorder }]}>
              <NocturneButton
                variant="secondary"
                size="sm"
                label={bn ? 'English UI' : 'বাংলা UI'}
                onPress={() => {
                  close();
                  void setLanguage(bn ? 'en' : 'bn');
                }}
                style={{ flex: 1 }}
              />
              <NocturneButton
                variant="danger"
                size="sm"
                label={bn ? 'লগআউট' : 'Sign Out'}
                onPress={promptLogout}
              />
            </View>
          </ScrollView>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  edgeZone: { position: 'absolute', left: 0, top: 64, bottom: 84, width: 28, zIndex: 90 },
  layer: { zIndex: 420 },
  veil: { backgroundColor: 'rgba(4, 8, 16, 0.62)' },
  panel: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    borderRightWidth: 1,
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 14,
    shadowOffset: { width: 6, height: 0 },
    elevation: 8,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1, minWidth: 0 },
  logoTile: {
    width: 40,
    height: 40,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: { fontSize: 15.5, lineHeight: 21, fontFamily: fonts.displayExtraBold },
  brandSub: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginTop: 12, marginBottom: 2, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1 },
  avatar: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  avatarTxt: { color: '#FFFFFF', fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold },
  profileName: { fontSize: 14.5, lineHeight: 20, fontFamily: fonts.bold },
  profileSub: { fontSize: 12, lineHeight: 17, fontFamily: fonts.medium },
  dot: { width: 10, height: 10, borderRadius: 5 },
  navScroll: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 18 },
  secLbl: { fontSize: 11, lineHeight: 16, letterSpacing: 0.8, textTransform: 'uppercase', fontFamily: fonts.bold, paddingHorizontal: 10, paddingTop: 14, paddingBottom: 6 },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 11,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
  },
  itemText: { fontSize: 13.5, lineHeight: 20, flex: 1 },
  navBadge: { paddingVertical: 1.5, paddingHorizontal: 7, borderRadius: 999 },
  navBadgeTxt: { fontSize: 11, lineHeight: 15, fontFamily: fonts.bold },
  footerRow: { flexDirection: 'row', gap: 8, paddingTop: 12, marginTop: 10, borderTopWidth: 1, paddingHorizontal: 4 },
});
