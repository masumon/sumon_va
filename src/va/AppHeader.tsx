import { useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { AppText as Text } from '../ui/AppText';
import { useAppPreferences } from '../app/AppPreferences';
import { fonts } from '../theme';
import { CONTEXT_TOKENS, CONTEXT_TOKENS_LIGHT, NOCTURNE_DARK, NOCTURNE_LIGHT, pageSpecForPathname, type NocturneContext } from '../theme/nocturne';
import { NocturneIconButton } from '../ui/nocturne/NocturnePrimitives';
import { useAppFeedback } from '../ui/AppFeedback';
import { tapSelect } from '../ui/haptics';
import { va } from './api';
import { useLoad } from './hooks';
import { titleFor } from './menu';
import { useShell } from './shell';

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

const CORE_ROUTES = ['/', '/inbox', '/f0', '/shop', '/profile', '/tasks', '/ai-audit', '/simulate', '/alerts', '/settings'];

/**
 * 1:1 Nocturne Top App Bar (#top-header, 58px height, lines 371–390 & 607–625 of sumonix-ai-app-final.html):
 * Left: Menu (or Back on deep sub-routes) + Noto Serif Bengali Title + Context-colored dot Subtitle.
 * Right: EN/বাংলা pill + ✦ Self-Guide + 🔍 Search + ☀/🌙 Theme + 🔔 Alerts Bell with red count pip.
 */
export function AppHeader() {
  const { language, setLanguage, themeMode, setThemeMode } = useAppPreferences();
  const { showSnackbar } = useAppFeedback();
  const bn = language === 'bn';
  const dark = themeMode !== 'light';
  const pal = dark ? NOCTURNE_DARK : NOCTURNE_LIGHT;
  const tok = dark ? CONTEXT_TOKENS : CONTEXT_TOKENS_LIGHT;
  const pathname = usePathname();

  const openDrawer = useShell((s) => s.open);
  const openSearch = useShell((s) => s.openSearch);
  const openGuide = useShell((s) => s.openGuide);

  const info = useSyncExternalStore(subscribePageHeader, () => pageHeader, () => pageHeader);
  const overview = useLoad(() => va.overview(), 'overview', 30000, { always: true });
  const ov = overview.data;
  const urgentCount = ov ? (ov.urgent_total ?? ov.urgent + (ov.alerts_held?.count ?? 0)) : 0;

  const isCore = CORE_ROUTES.includes(pathname);
  const spec = pageSpecForPathname(pathname);
  const inner = !isCore && info !== null && info.pathname === pathname ? info : null;

  // A helper page (not one of the 10 main pages) shows its OWN name from the menu, with the parent group under it —
  // before, e.g. the rules page was titled "সহকারী কী কী পারে" (its parent), which confused the owner.
  const ownSpec = isCore || (spec && spec.href === pathname);
  const title = inner?.title ?? (ownSpec && spec ? (bn ? spec.bn : spec.en) : titleFor(pathname, bn));
  const subtitle = inner?.subtitle ?? (spec
    ? (ownSpec ? (bn ? spec.subBn : spec.subEn) : (bn ? spec.bn : spec.en))
    : (bn ? 'আপনার ব্যক্তিগত সহকারী' : 'Your personal assistant'));
  const ws: NocturneContext = spec?.ws ?? 'emerald';
  const dotTok = tok[ws];

  const toggleLang = () => {
    tapSelect();
    const next = bn ? 'en' : 'bn';
    void setLanguage(next).then(() => {
      showSnackbar(next === 'bn' ? 'ইন্টারফেস বাংলা করা হয়েছে' : 'UI switched to English', 'success');
    });
  };

  const toggleTheme = () => {
    tapSelect();
    const next = dark ? 'light' : 'dark';
    void setThemeMode(next).then(() => {
      showSnackbar(next === 'dark' ? 'Nocturne Dark মোড' : 'Light প্রিভিউ মোড', 'info');
    });
  };

  return (
    <View style={[styles.header, { backgroundColor: pal.glassDeep, borderBottomColor: pal.glassBorder }]}>
      <View style={styles.left}>
        {isCore ? (
          <NocturneIconButton icon="menu" accessibilityLabel={bn ? 'মেনু খুলুন' : 'Open menu'} onPress={openDrawer} />
        ) : (
          <NocturneIconButton
            icon="back"
            accessibilityLabel={bn ? 'পেছনে যান' : 'Go back'}
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace('/' as never);
            }}
          />
        )}
        <View style={styles.titleGroup}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: pal.textPrimary }]}>
            {title}
          </Text>
          <View style={styles.subRow}>
            <View style={[styles.subDot, { backgroundColor: dotTok.base }]} />
            {/* Owner 2026-12-22: no text may be cut — a long subtitle wraps to a second line instead of "…". */}
            <Text numberOfLines={2} style={[styles.subText, { color: dark ? dotTok.hi : dotTok.base }]}>
              {subtitle}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.right}>
        {inner?.right ? inner.right : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? 'ভাষা বদলান' : 'Switch language'}
          hitSlop={8}
          onPress={toggleLang}
          style={[
            styles.langPill,
            { backgroundColor: tok.emerald.soft, borderColor: tok.emerald.border },
          ]}
        >
          <Text style={[styles.langText, { color: tok.emerald.hi }]} maxFontSizeMultiplier={1.1}>
            {bn ? 'EN' : 'বাংলা'}
          </Text>
        </Pressable>
        <NocturneIconButton
          icon="ai"
          accessibilityLabel={bn ? 'কীভাবে চালাবেন — দেখুন' : 'Open Self Guidance'}
          color={tok.emerald.hi}
          borderColor={tok.emerald.border}
          onPress={openGuide}
        />
        <NocturneIconButton
          icon="search"
          accessibilityLabel={bn ? 'গ্লোবাল সার্চ' : 'Global Search'}
          onPress={openSearch}
        />
        <NocturneIconButton
          icon={dark ? 'sun' : 'moon'}
          accessibilityLabel={bn ? 'থিম বদলান' : 'Switch theme'}
          onPress={toggleTheme}
        />
        <NocturneIconButton
          icon="bell"
          accessibilityLabel={bn ? 'অ্যালার্ট ও নোটিফিকেশন' : 'Alerts & Notifications'}
          pipCount={urgentCount}
          onPress={() => {
            if (pathname !== '/alerts') router.push('/alerts' as never);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    minHeight: 58,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    borderBottomWidth: 1,
    zIndex: 120,
  },
  left: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  titleGroup: { flex: 1, minWidth: 0 },
  title: { fontSize: 15.5, lineHeight: 20, fontFamily: fonts.displayBold },
  subRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 5, marginTop: 1 },
  subDot: { width: 6, height: 6, borderRadius: 3, flexShrink: 0, marginTop: 4 },
  subText: { fontSize: 10.5, lineHeight: 14, fontFamily: fonts.bold, flexShrink: 1 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
  langPill: {
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langText: { fontSize: 11, fontFamily: fonts.bold },
});
