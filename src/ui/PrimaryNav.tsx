import { useContext } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { AppText as Text, TextScaleContext } from './AppText';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useAppPreferences } from '../app/AppPreferences';
import { va } from '../va/api';
import { useLoad } from '../va/hooks';
import { useShell } from '../va/shell';
import { tapSelect } from './haptics';
import { fonts, getWindowSizeClass, layout, type AccentName } from '../theme';
import { CONTEXT_TOKENS, CONTEXT_TOKENS_LIGHT, NOCTURNE_DARK, NOCTURNE_LIGHT } from '../theme/nocturne';
import { NocturneIcon, type NocturneIconName } from './nocturne/NocturneIcons';

/** All 10 core Nocturne pages where the Floating Orbital Bottom Dock stays visible (matching HTML 1:1). */
export const NOCTURNE_DOCK_ROUTES = [
  '/',
  '/inbox',
  '/f0',
  '/shop',
  '/profile',
  '/tasks',
  '/ai-audit',
  '/simulate',
  '/alerts',
  '/settings',
  '/more',
];

/**
 * 5-Tab Floating Orbital Bottom Dock (1:1 match to #mobile-bottom-nav, lines 422–437 & 1271–1281 of sumonix-ai-app-final.html):
 * হোম · ইনবক্স · [✦ Central AI Orb] · ABO · কন্ট্রোল
 */
export const primaryNavItems: {
  href: string;
  nocturneIcon: NocturneIconName;
  tone: AccentName;
  en: string;
  bn: string;
  centre: boolean;
  biz?: boolean;
  controlSheet?: boolean;
}[] = [
  { href: '/', nocturneIcon: 'home', tone: 'green', en: 'Home', bn: 'হোম', centre: false },
  { href: '/inbox', nocturneIcon: 'whatsapp', tone: 'green', en: 'Inbox', bn: 'ইনবক্স', centre: false },
  { href: '/f0', nocturneIcon: 'ai', tone: 'green', en: 'AI', bn: 'AI', centre: true },
  { href: '/shop', nocturneIcon: 'store', tone: 'orange', en: 'ABO', bn: 'ABO', centre: false, biz: true },
  { href: '/more', nocturneIcon: 'grid', tone: 'blue', en: 'Control', bn: 'কন্ট্রোল', centre: false, controlSheet: true },
];

export const NAV_BAR_HEIGHT = 86;
export const NAV_BAR_GAP = 12;

const CONTROL_PATHS = ['/profile', '/tasks', '/ai-audit', '/simulate', '/alerts', '/settings', '/more'];

export function PrimaryNav() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { language, themeMode } = useAppPreferences();
  const openControl = useShell((s) => s.openControl);
  const navScale = Math.min(useContext(TextScaleContext), 1);
  const bn = language === 'bn';
  const dark = themeMode !== 'light';
  const pal = dark ? NOCTURNE_DARK : NOCTURNE_LIGHT;

  const ov = useLoad(() => va.overview(), 'overview', 30000, { always: true });
  // Owner audit 2026-12-22: the draft was counted on Home while it sits in the inbox. Each badge now counts what its page shows:
  // inbox = people waiting + replies ready to approve; home = live urgent chats (the same number as the bell).
  const unreadWa = (ov.data?.waiting ?? 0) + (ov.data?.drafts ?? 0);
  const pendingAppr = ov.data ? (ov.data.urgent_total ?? ov.data.urgent) : 0;
  const expanded = getWindowSizeClass(width) === 'expanded';

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.host,
        expanded ? styles.hostExpanded : { left: 12, right: 12, bottom: Math.max(12, insets.bottom + 8) },
      ]}
    >
      <View
        style={[
          styles.dock,
          {
            backgroundColor: pal.glassDeep,
            borderColor: pal.glassBorder,
          },
          expanded && styles.dockExpanded,
        ]}
      >
        {primaryNavItems.map((item) => {
          const active = item.centre
            ? pathname.startsWith('/f0')
            : item.controlSheet
              ? CONTROL_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
              : item.href === '/'
                ? pathname === '/'
                : pathname.startsWith(item.href) || (item.biz && (pathname.startsWith('/coex') || pathname.startsWith('/report')));

          if (item.centre) {
            return (
              <Pressable
                key="orb-ai"
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={bn ? 'সহকারীর সাথে কথা বলুন (সিলেটিতেও)' : 'Sylheti AI & Live Voice'}
                hitSlop={8}
                onPress={() => {
                  tapSelect();
                  if (pathname !== '/f0') router.replace('/f0' as never);
                }}
                style={({ pressed }) => [
                  styles.orbOuter,
                  { shadowColor: '#10B981', borderColor: pal.bgCanvas1 },
                  pressed && { transform: [{ translateY: -13 }, { scale: 0.94 }] },
                ]}
              >
                <LinearGradient
                  colors={['#10B981', '#0E7490', '#F59E0B']}
                  locations={[0, 0.55, 1]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.orbGrad}
                >
                  <NocturneIcon name="ai" size={24} color="#FFFFFF" />
                </LinearGradient>
              </Pressable>
            );
          }

          const label = bn ? item.bn : item.en;
          const badgeCount = item.href === '/' ? pendingAppr : item.href === '/inbox' ? unreadWa : 0;
          const isGoldPip = item.href === '/';
          const tok = dark ? CONTEXT_TOKENS : CONTEXT_TOKENS_LIGHT;
          const activeBg = item.biz ? tok.gold.soft : tok.emerald.soft;
          const activeFg = item.biz
            ? (dark ? CONTEXT_TOKENS.gold.hi : '#B45309')
            : (dark ? CONTEXT_TOKENS.emerald.hi : '#047857');

          return (
            <Pressable
              key={item.href}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
              hitSlop={6}
              onPress={() => {
                tapSelect();
                if (item.controlSheet) {
                  openControl();
                  return;
                }
                if (pathname !== item.href) {
                  router.replace(item.href as never);
                }
              }}
              style={({ pressed }) => [
                styles.navBtn,
                active && { backgroundColor: activeBg },
                pressed && { opacity: 0.85 },
              ]}
            >
              <NocturneIcon name={item.nocturneIcon} size={19} color={active ? activeFg : pal.textSecondary} />
              <TextScaleContext.Provider value={navScale}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.15}
                  style={[styles.navLbl, { color: active ? activeFg : pal.textSecondary }]}
                >
                  {label}
                </Text>
              </TextScaleContext.Provider>
              {badgeCount > 0 ? (
                <View
                  style={[
                    styles.pip,
                    {
                      backgroundColor: isGoldPip ? '#F59E0B' : '#EF4444',
                      borderColor: pal.bgCanvas1,
                    },
                  ]}
                >
                  <Text style={[styles.pipTxt, { color: isGoldPip ? '#060B14' : '#FFFFFF' }]} maxFontSizeMultiplier={1}>
                    {badgeCount > 99 ? '99+' : String(badgeCount)}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', zIndex: 250 },
  hostExpanded: { top: 0, left: 0, width: layout.expandedNavWidth, bottom: 0, padding: 8 },
  dock: {
    height: 62,
    borderRadius: 24,
    paddingHorizontal: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    shadowColor: '#000000',
    shadowOpacity: 0.48,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  dockExpanded: { flex: 1, height: undefined, flexDirection: 'column', justifyContent: 'center', gap: 14 },
  navBtn: {
    minWidth: 56,
    minHeight: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 6,
    position: 'relative',
  },
  navLbl: { fontSize: 10, lineHeight: 13, fontFamily: fonts.bold },
  orbOuter: {
    width: 60,
    height: 60,
    borderRadius: 22,
    borderWidth: 3,
    transform: [{ translateY: -16 }],
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 14,
  },
  orbGrad: {
    flex: 1,
    borderRadius: 19,
    borderWidth: 1.5,
    borderColor: 'rgba(251, 191, 36, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pip: {
    position: 'absolute',
    top: 2,
    right: 6,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3.5,
    borderRadius: 99,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pipTxt: { fontSize: 9.5, lineHeight: 12, fontFamily: fonts.bold },
});
