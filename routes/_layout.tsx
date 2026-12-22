import { useCallback, useEffect, useRef, useState } from 'react';
import { Stack, router, usePathname } from 'expo-router';
import { BackHandler, KeyboardAvoidingView, Platform, StatusBar, useWindowDimensions, AppState } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as SplashScreen from 'expo-splash-screen';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
// One file per weight, from its own folder: the packages' index would pull every weight into the APK.
import { HindSiliguri_400Regular } from '@expo-google-fonts/hind-siliguri/400Regular';
import { HindSiliguri_500Medium } from '@expo-google-fonts/hind-siliguri/500Medium';
import { HindSiliguri_600SemiBold } from '@expo-google-fonts/hind-siliguri/600SemiBold';
import { HindSiliguri_700Bold } from '@expo-google-fonts/hind-siliguri/700Bold';
import { AppProviders } from '../src/app/AppProviders';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { useAppPreferences } from '../src/app/AppPreferences';
import { useSQLiteContext } from 'expo-sqlite';
import { setSoundEnabled } from '../src/ui/haptics';
import { AppErrorBoundary } from '../src/ui/AppErrorBoundary';
import { LockGate, noteAppTouch } from '../src/ui/LockGate';
import { PrimaryNav, primaryNavItems } from '../src/ui/PrimaryNav';
import { getWindowSizeClass, layout } from '../src/theme';
import { getStatus, hasSharedMedia, setSecure } from '../modules/va-bridge';
import { Splash } from '../src/va/Splash';
import { AppHeader } from '../src/va/AppHeader';
import { useImmersive } from '../src/va/immersive';
import { Drawer } from '../src/va/Drawer';
import { HealthBanner } from '../src/va/HealthBanner';
import { AutoSync } from '../src/va/AutoSync';
import { NocturneOverlays } from '../src/va/NocturneOverlays';

void SplashScreen.preventAutoHideAsync().catch(() => {});

// The bar's routes come from the bar itself, so a new tab can never exist in one list and not the other.
const primaryRoutes: string[] = primaryNavItems.map((item) => item.href);
// Screens that work before this phone is signed in.
const openRoutes = ['/login', '/pair'];

function AppNavigator() {
  const { colors, themeMode, prefsLoaded, reduceMotion, blockScreenshots } = useAppPreferences();
  const db = useSQLiteContext();
  useEffect(() => {
    db.getFirstAsync<{ value: string }>("SELECT value FROM app_preferences WHERE key = 'uiSoundEnabled'")
      .then((row) => { if (row) setSoundEnabled(row.value !== '0'); })
      .catch(() => {});
  }, [db]);
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const windowClass = getWindowSizeClass(width);
  const dark = themeMode !== 'light';
  const showNav = primaryRoutes.includes(pathname);
  const signedIn = !openRoutes.includes(pathname);
  // The chat screen has its own WhatsApp-style top bar, so the shell header is hidden there —
  // otherwise the chat shows two headers. Every other signed-in screen gets exactly one:
  // the shell header renders the page's own title on inner screens (see AppHeader/Page).
  // The bottom bar shows only on the main screens (primaryNavItems, incl. /f0); chat,
  // sign-in, pairing and focused detail screens never show it.
  // Owner 2026-12-22: "অনেক সময় ব্যাক করলে এপ থেকে বাহির হয়ে যায় — বাহির হওয়ার আগে ওয়ার্নিং দিবে".
  // The phone's back key never closes the app silently: with a page to go back to it goes back (as before);
  // on a main page other than Home it goes to Home; on Home the first press warns and only a second press
  // within 2 seconds closes the app. Screens with their own back step (drawer, PC player) still go first —
  // their listeners are added later, and Android asks the newest listener first.
  const { showSnackbar } = useAppFeedback();
  const backRef = useRef({ pathname, signedIn, at: 0 });
  const snackRef = useRef(showSnackbar);
  useEffect(() => { backRef.current.pathname = pathname; backRef.current.signedIn = signedIn; snackRef.current = showSnackbar; }, [pathname, signedIn, showSnackbar]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (router.canGoBack()) return false;
      const b = backRef.current;
      if (b.signedIn && b.pathname !== '/') { router.replace('/' as never); return true; }
      const now = Date.now();
      if (now - b.at < 2000) { BackHandler.exitApp(); return true; }
      b.at = now;
      snackRef.current('আবার “পেছনে” চাপলে অ্যাপ বন্ধ হবে', 'info');
      return true;
    });
    return () => sub.remove();
  }, []);  // registered once: screens with their own back step (added later) are always asked first
  const immersive = useImmersive();  // full-screen screens (PC live screen) hide the shell header
  const showHeader = signedIn && pathname !== '/contact' && !immersive;
  const expandedNav = windowClass === 'expanded';

  // Private by default: the recent-apps thumbnail and screenshots show nothing of the owner's chats.
  useEffect(() => {
    // QA builds (tools/build-apk.ps1 -Qa) allow screenshots so the app can be inspected; real builds never do.
    const apply = () => {
      const block = blockScreenshots && process.env.EXPO_PUBLIC_QA !== '1';
      setSecure(block); // the real switch: Android FLAG_SECURE set by our own module
      if (block) void preventScreenCaptureAsync().catch(() => {});
      else void allowScreenCaptureAsync().catch(() => {});
    };
    apply();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') apply(); });
    return () => sub.remove();
  }, [blockScreenshots, prefsLoaded]);

  // First run: nothing works until this phone is paired with the owner's account.
  useEffect(() => {
    if (prefsLoaded && !openRoutes.includes(pathname) && !getStatus().paired) router.replace('/login');
  }, [pathname, prefsLoaded]);

  // Share-to-SUMONIX: if another app shares a photo/audio/video to this app, open /f0 automatically.
  useEffect(() => {
    if (!prefsLoaded || !signedIn) return;
    const checkShare = () => {
      if (pathname !== '/f0' && hasSharedMedia()) router.push('/f0' as never);
    };
    checkShare();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') checkShare(); });
    return () => sub.remove();
  }, [pathname, prefsLoaded, signedIn]);

  if (!prefsLoaded) return null;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'left', 'right']} onTouchStart={noteAppTouch}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />{/* edge-to-edge: Android ignores a background colour (it only logged a warning) */}
      {showHeader ? <AppHeader /> : null}
      {signedIn ? <HealthBanner /> : null}
      {signedIn ? <AutoSync /> : null}
      {/* Android already shrinks the window for the keyboard (adjustResize in the manifest),
          so behaviour="padding" there would shift the content a second time. iOS still needs it.
          (Matches the pattern already used in src/va/VoiceConversation.tsx.) */}
      {/* Android 15+ draws edge-to-edge and no longer shrinks the screen for the keyboard (adjustResize is
          ignored), so a box low on the page hid under the keyboard. There we lift the page ourselves;
          on older Android the system still does it, so nothing is added (no double gap). */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 35) ? 'padding' : undefined}>
        <Stack
          screenOptions={{
            headerShown: false,
            // every page stays upright; only the PC screen follows the phone's rotation (owner 2026-12-22)
            orientation: 'portrait',
            freezeOnBlur: true,
            animation: reduceMotion ? 'none' : 'default',
            contentStyle: { backgroundColor: colors.background, paddingBottom: showNav && !expandedNav ? 0 : insets.bottom, paddingLeft: showNav && expandedNav ? layout.expandedNavWidth : 0 },
          }}
        />
      </KeyboardAvoidingView>
      {showNav ? <PrimaryNav /> : null}
      {signedIn ? <Drawer /> : null}
      {/* Search, guide, control sheet, 4-step setup, secure sign-out, heads-up banner (design handbook §10–14). */}
      <NocturneOverlays signedIn={signedIn} />
      <LockGate>{null}</LockGate>
    </SafeAreaView>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    // One clean professional face for every text, titles in its bold weight (owner 2026-12-17).
    HindSiliguri_400Regular, HindSiliguri_500Medium, HindSiliguri_600SemiBold, HindSiliguri_700Bold,
  });
  // Never let a slow or failed font load trap the app on a blank splash.
  const [fontTimedOut, setFontTimedOut] = useState(false);
  useEffect(() => { const t = setTimeout(() => setFontTimedOut(true), 4000); return () => clearTimeout(t); }, []);
  const canRender = fontsLoaded || Boolean(fontError) || fontTimedOut;
  const [splashDone, setSplashDone] = useState(false);
  const finishSplash = useCallback(() => setSplashDone(true), []);
  // Safety net, independent of the splash's own timer: whatever happens, the splash is gone after 6.5 s.
  useEffect(() => { const t = setTimeout(() => { setSplashDone(true); }, 6500); return () => clearTimeout(t); }, []);
  const hidden = useRef(false);
  useEffect(() => {
    if (canRender && !hidden.current) { hidden.current = true; void SplashScreen.hideAsync().catch(() => {}); }
  }, [canRender]);
  if (!canRender) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <AppErrorBoundary>
        <AppProviders>
          <AppNavigator />
        </AppProviders>
      </AppErrorBoundary>
      {/* Outside the providers on purpose: nothing inside the app can keep the opening screen alive. */}
      {splashDone ? null : <Splash onFinish={finishSplash} />}
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
