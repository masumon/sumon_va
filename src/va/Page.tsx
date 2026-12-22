import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFocusEffect, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { clearApiCache } from './api';
import { RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { AppText as Text } from '../ui/AppText';
import { AppState } from '../ui/AppSurface';
import { ScreenHeader } from '../ui/AppKit';
import { useAppPreferences } from '../app/AppPreferences';
import { getWindowSizeClass, layout, spacing, type ThemeColors } from '../theme';
import { AppBackdrop } from '../ui/AppBackdrop';
import { NAV_BAR_GAP, NAV_BAR_HEIGHT, NOCTURNE_DOCK_ROUTES } from '../ui/PrimaryNav';
import { setPageHeader } from './AppHeader';

/**
 * The one page frame every screen of the app uses: background, width, spacing, header, pull-to-refresh and the room the
 * bottom bar needs. A new screen only supplies its title and content, so fonts, colours and spacing can never drift.
 */
export function Page({ title, subtitle, right, back, children, onRefresh, refreshing = false, bottomPadding, footer, hideHeader = false, scroll = true, topOnOpen = false }: {
  /** #83: open at the top every time the page is shown (settings), not at the old scroll place. */
  topOnOpen?: boolean;
  title: string; subtitle?: string; right?: ReactNode; back?: string; children: ReactNode; onRefresh?: () => void; refreshing?: boolean; bottomPadding?: number; footer?: ReactNode; hideHeader?: boolean;
  /** scroll=false: children manage their own scrolling (e.g. a FlatList, audit F2) — the frame, header and bottom room stay identical. */
  scroll?: boolean;
}) {
  const { colors } = useAppPreferences();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // Smooth pull-to-refresh: clears read cache, spins until the screen finishes reloading (capped at 6s so it never gets stuck).
  const [pulling, setPulling] = useState(false);
  const pullTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saw = useRef(false);
  const stop = () => { setPulling(false); saw.current = false; if (pullTimer.current) clearTimeout(pullTimer.current); };
  useEffect(() => () => { if (pullTimer.current) clearTimeout(pullTimer.current); }, []);
  useEffect(() => {
    if (!pulling) return;
    if (refreshing) saw.current = true;
    else if (saw.current) stop();
  }, [refreshing, pulling]);
  const pull = () => {
    clearApiCache();
    saw.current = false;
    setPulling(true);
    if (pullTimer.current) clearTimeout(pullTimer.current);
    pullTimer.current = setTimeout(stop, 6000);
    onRefresh?.();
  };
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // One header only: on signed-in screens the shell header (AppHeader) shows this page's
  // title/subtitle/back/right itself, so Page hands them over and draws no header of its
  // own. Screens without the shell header (sign-in, pairing, chat) keep the in-page one.
  const shellHeader = !['/login', '/pair', '/contact'].includes(pathname);
  const wantsHeader = !hideHeader || !!back;
  const headerOwner = useRef<object>({});
  useFocusEffect(useCallback(() => {
    if (shellHeader && wantsHeader) {
      const owner = headerOwner.current;
      setPageHeader({ pathname, title, subtitle, back, right }, owner);
      return () => setPageHeader(null, owner);
    }
    return undefined;
  }, [shellHeader, wantsHeader, pathname, title, subtitle, back, right]));
  // On every screen that shows the floating Nocturne dock (all 11 routes), scrollable content must end cleanly above it.
  const barShown = NOCTURNE_DOCK_ROUTES.includes(pathname) && getWindowSizeClass(width) !== 'expanded';
  const bottom = bottomPadding ?? (barShown ? NAV_BAR_HEIGHT + NAV_BAR_GAP + insets.bottom + 24 : layout.compactNavHeight + insets.bottom + spacing.xl);
  const scrollRef = useRef<ScrollView | null>(null);
  useFocusEffect(useCallback(() => {
    if (topOnOpen) scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [topOnOpen]));
  const header = !wantsHeader || shellHeader ? null : <ScreenHeader title={title} subtitle={subtitle} right={right} backLabel={back} hideBack={!back} />;
  const body = <View style={[styles.body, hideHeader && !back && { marginTop: 4 }, !scroll && { flex: 1 }]}>{children}</View>;
  return (
    <View style={styles.container}>
      <AppBackdrop />
      {scroll ? (
        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
          showsVerticalScrollIndicator={false}
          overScrollMode="always"
          nestedScrollEnabled
          scrollEventThrottle={16}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={pulling} onRefresh={pull} colors={[colors.primary]} progressBackgroundColor={colors.surface} tintColor={colors.primary} /> : undefined}
        >
          {header}
          {body}
        </ScrollView>
      ) : (
        // scroll=false (e.g. FlatList in Inbox/Chat): never clip the outer container above the bottom dock;
        // the child FlatList sets its own contentContainerStyle paddingBottom so rows scroll smoothly behind the dock.
        <View style={[styles.scroll, styles.content, { paddingBottom: bottomPadding ?? 0, flex: 1 }]}>
          {header}
          {body}
        </View>
      )}
      {footer ? <View style={{ paddingHorizontal: spacing.md, paddingLeft: spacing.md + insets.left, paddingRight: spacing.md + insets.right, paddingTop: spacing.smd, paddingBottom: Math.max(insets.bottom, spacing.smd), backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border }}>{footer}</View> : null}
    </View>
  );
}

/** Loading / error / empty in one consistent look. Returns null when there is something to show. */
export function Status({ loading, error, empty, emptyTitle, emptyHint, onRetry, retryLabel }: {
  loading: boolean; error: string | null; empty?: boolean; emptyTitle?: string; emptyHint?: string; onRetry?: () => void; retryLabel?: string;
}) {
  if (loading) return <AppState title="" loading />;
  if (error) return <AppState icon="cloud-off-outline" title={error} actionLabel={retryLabel} onAction={onRetry} />;
  if (empty) return <AppState icon="check-circle-outline" title={emptyTitle ?? ''} description={emptyHint} />;
  return null;
}

export function Hint({ children }: { children: ReactNode }) {
  const { colors } = useAppPreferences();
  return <Text style={{ color: colors.textMuted, fontSize: 13.5, lineHeight: 20 }}>{children}</Text>;
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1, backgroundColor: 'transparent' },
  content: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: spacing.md, paddingTop: 6 },
  body: { gap: spacing.smd, marginTop: spacing.xs },
});
