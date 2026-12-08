import { useContext } from 'react';
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { AppText as Text, TextScaleContext } from './AppText';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';

import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshNumber } from '../i18n/date-time';
import { va } from '../va/api';
import { useLoad } from '../va/hooks';
import { AppIcon } from './AppIcon';
import { tapSelect } from './haptics';
import { border, getWindowSizeClass, icon as iconToken, layout, radius, spacing, typography, type AccentName } from '../theme';

/**
 * The bar's own contents, exported so nothing has to keep a second copy in step.
 *
 * The layout used to hold its own list of "routes that show the bar", and when a module
 * was added here and not there, tapping it made the navigation disappear. One list, read
 * by both.
 */
// The five bottom tabs of the assistant app. The side menu (Drawer) carries everything else.
export const primaryNavItems = [
  { href: '/', icon: 'view-dashboard-outline' as const, activeIcon: 'view-dashboard' as const, tone: 'green' as AccentName, en: 'Home', bn: 'হোম' },
  { href: '/inbox', icon: 'inbox-outline' as const, activeIcon: 'inbox' as const, tone: 'blue' as AccentName, en: 'Inbox', bn: 'ইনবক্স' },
  { href: '/f0', icon: 'robot-happy-outline' as const, activeIcon: 'robot-happy' as const, tone: 'purple' as AccentName, en: 'Assistant', bn: 'সহকারী' },
  { href: '/tasks', icon: 'checkbox-marked-circle-outline' as const, activeIcon: 'checkbox-marked-circle' as const, tone: 'orange' as AccentName, en: 'Tasks', bn: 'কাজ' },
  { href: '/rules', icon: 'tune-variant' as const, activeIcon: 'tune-variant' as const, tone: 'yellow' as AccentName, en: 'Rules', bn: 'রুলস' },
];

/** Height of the floating bar itself, and the gap under it; pages read these to keep their content above it. */
export const NAV_BAR_HEIGHT = layout.compactNavHeight - 8;
export const NAV_BAR_GAP = 8;

/** Raise a colour's opacity to at least `min` so list text can never show through the bar. */
function atLeastOpaque(c: string, min: number): string {
  const m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(c);
  if (m) return `rgba(${m[1]},${m[2]},${m[3]},${Math.max(Number(m[4]), min)})`;
  const h = /^#([0-9a-f]{6})$/i.exec(c);
  if (h) { const n = parseInt(h[1]!, 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${min})`; }
  return c;
}

export function PrimaryNav() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { colors, glass, language, design } = useAppPreferences();
  // The bar's height is fixed (layout.compactNavHeight is used by every page), so its labels
  // never grow past the normal size — bigger text would push the icons up (rc.20 audit).
  const navScale = Math.min(useContext(TextScaleContext), 1);
  const bn = language === 'bn';
  const ov = useLoad(() => va.overview(), 'overview', 30000);
  const waitingCount = ov.data?.waiting ?? 0;
  const openTasksCount = ov.data?.tasks_open ?? 0;
  const windowClass = getWindowSizeClass(width);
  const expanded = windowClass === 'expanded';
  const medium = windowClass === 'medium';

  // iOS gets a genuine system blur over a light tint. Android uses a near-opaque tinted
  // surface (`navSolid`) — a fully translucent View over scrolling content can turn
  // white or drop its GPU layer on aggressive OEMs, so the bar here is always painted.
  const isIOS = Platform.OS === 'ios';
  const barStyle = [
    styles.bar,
    medium && styles.barMedium,
    expanded && styles.barExpanded,
    {
      backgroundColor: expanded ? (isIOS ? glass.navScrim : glass.navSolid) : atLeastOpaque(design.barFill, 0.96),
      borderColor: expanded ? glass.border : design.barBorder,
      borderTopColor: expanded ? glass.highlight : design.barBorder,
      height: expanded ? undefined : NAV_BAR_HEIGHT,
      paddingBottom: expanded ? spacing.lg : 0,
    },
    !expanded && { marginHorizontal: 12, marginBottom: insets.bottom + NAV_BAR_GAP, borderWidth: border.thin, borderRadius: design.radiusBar, paddingTop: 0, ...(design.shadow ?? {}) },
  ];
  const Bar = isIOS ? BlurView : View;

  return (
    <View pointerEvents="box-none" style={[styles.host, expanded && styles.hostExpanded]}>
      <Bar
        {...(isIOS ? { intensity: glass.intensity, tint: glass.tint } : {})}
        style={barStyle}
      >
        {primaryNavItems.map((item) => {
          const active = item.href === '/' ? pathname === '/' : item.href === '/more' ? ['/more', '/channels', '/m/'].some((x) => pathname.startsWith(x)) : pathname.startsWith(item.href);
          const label = bn ? item.bn : item.en;
          const isCenterF0 = item.href === '/f0';
          const badgeCount = item.href === '/inbox' ? waitingCount : item.href === '/tasks' ? openTasksCount : 0;
          const badgeBg = item.href === '/inbox' ? colors.danger : colors.warning;
          return (
            <Pressable
              key={item.href}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
              hitSlop={6}
              onPress={() => { if (!active) { tapSelect(); router.replace(item.href as never); } }}
              style={({ pressed }) => [styles.item, medium && styles.itemMedium, expanded && styles.itemExpanded, pressed && styles.pressed]}
            >
              <View
                style={[
                  styles.iconWrap,
                  expanded && styles.iconWrapExpanded,
                  isCenterF0 && styles.centerF0Wrap,
                  { backgroundColor: 'transparent', overflow: 'hidden' },
                  // P1-6: only the active tab is filled gold. The centre tab, when inactive, is a gold outline instead of
                  // a filled gradient, so the bar never shows two gold elements at once.
                  isCenterF0 && !active && { borderWidth: 1.5, borderColor: design.ctaGrad[0] },
                ]}
              >
                {active ? <LinearGradient pointerEvents="none" colors={design.ctaGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} /> : null}
                <AppIcon name={active || isCenterF0 ? item.activeIcon : item.icon} size={iconToken.md} color={active ? colors.onPrimary : isCenterF0 ? design.ctaGrad[0] : colors.textMuted} />
              </View>
              {badgeCount > 0 ? (
                <View style={[styles.navBadge, { backgroundColor: badgeBg }]}>
                  <Text style={styles.navBadgeText}>
                    {badgeCount > 999 ? (bn ? '৯৯৯+' : '999+') : formatBangladeshNumber(badgeCount, language)}
                  </Text>
                </View>
              ) : null}
              <TextScaleContext.Provider value={navScale}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={1.3}
                style={[styles.label, { color: active || isCenterF0 ? colors.primary : colors.textMuted, fontFamily: active || isCenterF0 ? typography.label.fontFamily : typography.caption.fontFamily }]}
              >
                {label}
              </Text>
              </TextScaleContext.Provider>
            </Pressable>
          );
        })}
      </Bar>
    </View>
  );
}

// Nav styling is theme-independent (colours come from `accents`/`colors` inline), so the
// sheet is built once at module load rather than on every route change.
const styles = StyleSheet.create({
    host: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 40 },
    hostExpanded: { top: 0, right: undefined, width: layout.expandedNavWidth, bottom: 0 },
    // A hairline top border + a small elevation for lift. `navSolid` keeps it painted.
    bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', overflow: 'hidden', borderTopWidth: border.thin, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: spacing.sm, paddingHorizontal: spacing.xs, shadowColor: '#131A2E', shadowOpacity: 0.1, shadowRadius: 16, shadowOffset: { width: 0, height: -3 }, elevation: 8 },
    barMedium: { paddingHorizontal: spacing.lg },
    barExpanded: { flex: 1, flexDirection: 'column', justifyContent: 'center', alignItems: 'stretch', borderTopWidth: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0, borderRightWidth: border.thin, paddingTop: spacing.lg, paddingHorizontal: spacing.sm, gap: spacing.xs },
    item: { flex: 1, maxWidth: 96, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', paddingVertical: 6, paddingHorizontal: spacing.xxs, borderRadius: radius.md, gap: 3 },
    itemMedium: { maxWidth: 132 },
    itemExpanded: { flex: 0, maxWidth: undefined, minHeight: 64, width: '100%', justifyContent: 'center', paddingHorizontal: spacing.xs },
    pressed: { opacity: 0.55 },
    iconWrap: { width: 50, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    centerF0Wrap: { width: 54, height: 34, borderRadius: 17 },
    iconWrapExpanded: { width: 46, height: 36, borderRadius: 18 },
    navBadge: { position: 'absolute', top: 3, right: 8, minWidth: 16, height: 15, borderRadius: 8, paddingHorizontal: 3.5, alignItems: 'center', justifyContent: 'center' },
    navBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },
    label: { ...typography.caption, fontSize: 11.5, lineHeight: 15, maxWidth: 88, textAlign: 'center' },
});
