import { useContext } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { AppText as Text, TextScaleContext } from './AppText';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useAppPreferences } from '../app/AppPreferences';
import { formatBangladeshNumber } from '../i18n/date-time';
import { va } from '../va/api';
import { useLoad } from '../va/hooks';
import { AppIcon } from './AppIcon';
import { tapSelect } from './haptics';
import { getWindowSizeClass, layout, spacing, typography, type AccentName } from '../theme';

/**
 * The bar's own contents, exported so nothing has to keep a second copy in step.
 * The layout and Page read this list to decide where the bar shows and how much
 * room content needs above it.
 */
// হোম · ইনবক্স · [কথা বলুন] · কাজ · আরও — the approved demo bar. The centre item is not a
// tab: it opens the voice conversation on the assistant screen (/f0?voice=1).
export const primaryNavItems = [
  { href: '/', icon: 'home-outline' as const, activeIcon: 'home' as const, tone: 'green' as AccentName, en: 'Home', bn: 'হোম', centre: false },
  { href: '/inbox', icon: 'inbox-outline' as const, activeIcon: 'inbox' as const, tone: 'blue' as AccentName, en: 'Messages', bn: 'বার্তা', centre: false },
  { href: '/f0', icon: 'microphone' as const, activeIcon: 'microphone' as const, tone: 'green' as AccentName, en: 'Talk', bn: 'কথা বলুন', centre: true },
  { href: '/tasks', icon: 'checkbox-marked-circle-outline' as const, activeIcon: 'checkbox-marked-circle' as const, tone: 'orange' as AccentName, en: 'Tasks', bn: 'কাজ', centre: false },
  { href: '/more', icon: 'dots-grid' as const, activeIcon: 'dots-grid' as const, tone: 'purple' as AccentName, en: 'More', bn: 'আরও', centre: false },
];

/** Room content must keep above the bar: the bar itself plus the raised centre button. */
export const NAV_BAR_HEIGHT = 104;
export const NAV_BAR_GAP = 12;

const INACTIVE = '#C4DDCD';

export function PrimaryNav() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { colors, language, design } = useAppPreferences();
  const navScale = Math.min(useContext(TextScaleContext), 1);
  const bn = language === 'bn';
  // The bar lives outside every screen (root layout), so a screen-focus load never runs here:
  // without `always` it showed no badges until some screen happened to fill the cache.
  const ov = useLoad(() => va.overview(), 'overview', 30000, { always: true });
  const waitingCount = ov.data?.waiting ?? 0;
  const openTasksCount = ov.data?.tasks_open ?? 0;
  const expanded = getWindowSizeClass(width) === 'expanded';

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, expanded ? styles.hostExpanded : { paddingHorizontal: 14, paddingBottom: insets.bottom + NAV_BAR_GAP }]}
    >
      <LinearGradient
        colors={[design.deepGreen2, design.deepGreen]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.bar, expanded && styles.barExpanded]}
      >
        {primaryNavItems.map((item) => {
          const active =
            item.href === '/'
              ? pathname === '/'
              : item.href === '/more'
                ? ['/more', '/channels', '/m/'].some((x) => pathname.startsWith(x))
                : pathname.startsWith(item.href);
          const label = bn ? item.bn : item.en;
          const badgeCount = item.href === '/inbox' ? waitingCount : item.href === '/tasks' ? openTasksCount : 0;

          if (item.centre) {
            return (
              <Pressable
                key={item.href}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={bn ? 'সহকারীর সঙ্গে কথা বলুন' : 'Talk to the assistant'}
                hitSlop={6}
                onPress={() => {
                  tapSelect();
                  // Already on the assistant screen: push would stack another /f0
                  // on top of this one on every tap (Back then needs one press per
                  // tap just to leave). Replace re-opens the voice conversation in
                  // a fresh /f0 instead, without growing the stack.
                  if (pathname === '/f0') router.replace('/f0?voice=1' as never);
                  else router.push('/f0?voice=1' as never);
                }}
                style={({ pressed }) => [styles.centreWrap, expanded && styles.centreWrapExpanded, pressed && styles.pressed]}
              >
                <View style={[styles.centre, { backgroundColor: design.lime, borderColor: colors.background }, expanded && styles.centreExpanded]}>
                  <AppIcon name="microphone" size={25} color={design.limeInk} />
                  <TextScaleContext.Provider value={navScale}>
                    <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={[styles.centreLabel, { color: design.limeInk }]}>
                      {label}
                    </Text>
                  </TextScaleContext.Provider>
                </View>
              </Pressable>
            );
          }

          return (
            <Pressable
              key={item.href}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
              hitSlop={6}
              onPress={() => {
                if (!active) {
                  tapSelect();
                  router.replace(item.href as never);
                }
              }}
              style={({ pressed }) => [styles.item, expanded && styles.itemExpanded, pressed && styles.pressed]}
            >
              <AppIcon name={active ? item.activeIcon : item.icon} size={23} color={active ? design.lime : INACTIVE} />
              {badgeCount > 0 ? (
                <View style={styles.navBadge}>
                  <Text style={styles.navBadgeText}>
                    {badgeCount > 99 ? (bn ? '৯৯+' : '99+') : formatBangladeshNumber(badgeCount, language)}
                  </Text>
                </View>
              ) : null}
              <TextScaleContext.Provider value={navScale}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  maxFontSizeMultiplier={1.3}
                  style={[styles.label, { color: active ? design.lime : INACTIVE, fontFamily: active ? typography.label.fontFamily : typography.caption.fontFamily }]}
                >
                  {label}
                </Text>
              </TextScaleContext.Provider>
            </Pressable>
          );
        })}
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 40 },
  hostExpanded: { top: 0, right: undefined, width: layout.expandedNavWidth, bottom: 0, padding: spacing.sm },
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 32,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: '#052E25',
    shadowOpacity: 0.4,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  barExpanded: { flex: 1, flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', borderRadius: 28, paddingVertical: spacing.lg, gap: spacing.xs },
  item: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', borderRadius: 22, gap: 3, paddingHorizontal: 2 },
  itemExpanded: { flex: 0, minHeight: 64, width: '100%' },
  centreWrap: { width: 76, alignItems: 'center', justifyContent: 'flex-end' },
  centreWrapExpanded: { width: '100%', paddingVertical: spacing.sm },
  centre: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    marginTop: -32,
    shadowColor: '#000000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  centreExpanded: { marginTop: 0 },
  centreLabel: { fontSize: 11, lineHeight: 14, fontWeight: '800', fontFamily: typography.label.fontFamily },
  pressed: { opacity: 0.72 },
  navBadge: {
    position: 'absolute',
    top: 2,
    right: '50%',
    marginRight: -26,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  label: { ...typography.caption, fontSize: 12.5, lineHeight: 16, maxWidth: 88, textAlign: 'center', fontWeight: '700' },
});
