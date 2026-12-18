import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';
import { AppText as Text } from '../ui/AppText';
import { useAppPreferences } from '../app/AppPreferences';
import { fonts } from '../theme';
import {
  CONTEXT_TOKENS,
  CONTEXT_TOKENS_LIGHT,
  NOCTURNE_DARK,
  NOCTURNE_LIGHT,
  NOCTURNE_PAGES,
  SCENARIO_GROUPS,
  pageSpecForPathname,
  type NocturneContext,
} from '../theme/nocturne';
import {
  ContextBadge,
  GlassCard,
  HeadsUpCard,
  NocturneButton,
  NocturneSheet,
  NocturneStrip,
} from '../ui/nocturne/NocturnePrimitives';
import { NocturneIcon, type NocturneIconName } from '../ui/nocturne/NocturneIcons';
import { unpair } from '../../modules/va-bridge';
import { va } from './api';
import { clearOfflineCache, useLoad } from './hooks';
import { allMenuItems } from './menu';
import { useShell } from './shell';
import { tapSelect } from '../ui/haptics';

/**
 * Global Nocturne Overlays mounted once in RootLayout:
 * 1) Control & Brain Center Sheet (5th bottom dock tab)
 * 2) Global Search Sheet (contacts, tasks, all 10 screens + sub-routes, 50 scenario groups)
 * 3) Sylheti Self-Guidance Sheet (current screen context + 1-tap question launch to /f0)
 * 4) Secure Sign Out Sheet + Animated Secure Logout Screen (#logout-screen)
 * 5) Full-Screen 4-Step Setup (#onboarding-screen, shown when !onboarded or reopened from Settings)
 * 6) Live Android Heads-Up Notification Banner (#android-headsup)
 */
export function NocturneOverlays({ signedIn }: { signedIn: boolean }) {
  const db = useSQLiteContext();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { language, setLanguage, themeMode, onboarded, completeOnboarding, reduceMotion } = useAppPreferences();
  const bn = language === 'bn';
  const dark = themeMode !== 'light';
  const pal = dark ? NOCTURNE_DARK : NOCTURNE_LIGHT;
  const tok = dark ? CONTEXT_TOKENS : CONTEXT_TOKENS_LIGHT;

  const searchOpen = useShell((s) => s.searchOpen);
  const guideOpen = useShell((s) => s.guideOpen);
  const controlOpen = useShell((s) => s.controlOpen);
  const logoutPromptOpen = useShell((s) => s.logoutPromptOpen);
  const loggingOut = useShell((s) => s.loggingOut);
  const forceOnboarding = useShell((s) => s.forceOnboarding);
  const headsUp = useShell((s) => s.headsUp);
  const closeOverlays = useShell((s) => s.closeOverlays);
  const promptLogout = useShell((s) => s.promptLogout);
  const setLoggingOut = useShell((s) => s.setLoggingOut);
  const setForceOnboarding = useShell((s) => s.setForceOnboarding);
  const hideHeadsUp = useShell((s) => s.hideHeadsUp);

  // ── Global Search State ──
  const [query, setQuery] = useState('');
  // The server already searches name/phone/notes (`q`), so only that page of results is fetched —
  // a short pause after typing keeps it to one request per word instead of one per letter.
  const [searchQ, setSearchQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearchQ(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);
  const contactsLoad = useLoad(() => va.contacts('all', searchQ), `search-contacts:${searchQ}`, undefined, {
    enabled: searchOpen && signedIn && searchQ.length >= 2,
  });

  const searchHits = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pages = Object.values(NOCTURNE_PAGES)
      .filter((p) => !q || p.bn.toLowerCase().includes(q) || p.en.toLowerCase().includes(q) || p.subBn.toLowerCase().includes(q))
      .slice(0, 5);
    const subRoutes = q
      ? allMenuItems()
          .filter((m) => m.bn.toLowerCase().includes(q) || m.en.toLowerCase().includes(q) || m.hintBn.toLowerCase().includes(q))
          .slice(0, 4)
      : [];
    const contacts = q.length >= 2 ? (contactsLoad.data?.items ?? []).slice(0, 4) : [];
    const scenarios = SCENARIO_GROUPS.filter(
      (g) => !q || g.t.toLowerCase().includes(q) || g.who.toLowerCase().includes(q) || String(g.g) === q,
    ).slice(0, 4);
    return { pages, subRoutes, contacts, scenarios };
  }, [contactsLoad.data?.items, query]);

  // ── 4-Step Setup State ──
  const showSetup = signedIn && (!onboarded || forceOnboarding);
  const [setupStep, setSetupStep] = useState(1);
  useEffect(() => {
    if (!showSetup) return undefined;
    const t = setTimeout(() => setSetupStep(1), 0);
    return () => clearTimeout(t);
  }, [showSetup]);

  const finishSetup = () => {
    setForceOnboarding(false);
    void completeOnboarding();
  };

  // ── Animated Secure Logout State ──
  const [logoutPct, setLogoutPct] = useState(20);
  const [logoutDone, setLogoutDone] = useState(false);
  const spin = useSharedValue(0);

  useEffect(() => {
    if (!loggingOut) return undefined;
    const t0 = setTimeout(() => { setLogoutPct(20); setLogoutDone(false); }, 0);
    if (!reduceMotion) {
      spin.value = 0;
      spin.value = withRepeat(withTiming(360, { duration: 1100, easing: Easing.linear }), -1, false);
    }
    const t1 = setTimeout(() => setLogoutPct(68), 180);
    const t2 = setTimeout(() => {
      setLogoutPct(100);
      setLogoutDone(true);
    }, 560);
    const t3 = setTimeout(async () => {
      try { await va.logout(); } catch { /* local lock proceeds even offline */ }
      try { await clearOfflineCache(db); } catch { /* ignore */ }
      unpair();
      setLoggingOut(false);
      router.replace('/login' as never);
    }, 1060);
    return () => {
      clearTimeout(t0);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [db, loggingOut, reduceMotion, setLoggingOut, spin]);

  const logoutRingStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: logoutDone ? '0deg' : `${spin.value}deg` }],
  }));

  const currentSpec = pageSpecForPathname(pathname) ?? NOCTURNE_PAGES.home;

  const controlItems: { href: string; icon: NocturneIconName; label: string; tone: NocturneContext }[] = [
    { href: '/profile', icon: 'users', label: bn ? 'মানুষ ও সম্পর্ক' : 'People', tone: 'ocean' },
    { href: '/tasks', icon: 'check', label: bn ? 'কাজ ও গোপন খাতা' : 'Tasks & notes', tone: 'emerald' },
    { href: '/ai-audit', icon: 'cpu', label: bn ? 'সহকারী কী পারে' : 'What it can do', tone: 'emerald' },
    { href: '/setup', icon: 'shield', label: bn ? 'অনুমতি' : 'Permissions', tone: 'gold' },
    { href: '/alerts', icon: 'bell', label: bn ? 'জরুরি খবর' : 'Urgent alerts', tone: 'danger' },
    { href: '/settings', icon: 'settings', label: bn ? 'সেটিংস' : 'Settings', tone: 'ocean' },
  ];

  const guideQuestions = [
    'অ্যাপের অপশন কোথায়?',
    'ABO ওয়েবসাইটে কী সুবিধা আছে?',
    'WhatsApp Business চালু আছে কি?',
    'দোকানে কোন মাল আছে?',
  ];

  return (
    <>
      {/* 1. Control & Brain Center Sheet (5th bottom dock tab) */}
      <NocturneSheet
        visible={controlOpen}
        title={bn ? 'নিয়ন্ত্রণ' : 'Control'}
        subtitle={bn ? 'সব দরকারি পাতা এক জায়গায়' : 'All key pages in one place'}
        onClose={closeOverlays}
      >
        <View style={styles.grid2}>
          {controlItems.map((it) => (
            <View key={it.href} style={styles.gridCell}>
              <GlassCard
                tone={it.tone}
                onPress={() => {
                  closeOverlays();
                  if (pathname !== it.href) router.push(it.href as never);
                }}
                style={styles.ctrlCard}
              >
                <NocturneIcon name={it.icon} size={18} color={tok[it.tone].hi} />
                <Text style={[styles.ctrlLabel, { color: pal.textPrimary }]} numberOfLines={2}>{it.label}</Text>
              </GlassCard>
            </View>
          ))}
        </View>
        <View style={{ gap: 8, marginTop: 10 }}>
          <NocturneButton
            variant="secondary"
            icon="grid"
            label={bn ? 'সব মাধ্যম ও সাব-স্ক্রিন দেখুন' : 'All Tools & Modules'}
            onPress={() => {
              closeOverlays();
              router.push('/more' as never);
            }}
          />
          <NocturneButton
            variant="danger"
            label={bn ? 'নিরাপদে সাইন আউট করুন' : 'Secure Sign Out'}
            onPress={promptLogout}
          />
        </View>
      </NocturneSheet>

      {/* 2. Global Search Sheet */}
      <NocturneSheet
        visible={searchOpen}
        title={bn ? 'খুঁজুন' : 'Search'}
        subtitle={bn ? 'মানুষ, কথা, অর্ডার বা পাতা খুঁজুন' : 'Find people, chats, orders or pages'}
        onClose={closeOverlays}
      >
        <View style={[styles.searchBox, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
          <NocturneIcon name="search" size={16} color={pal.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={bn ? 'যেমন: মা, অর্ডার, ফেরত' : 'e.g. Mother, order, refund'}
            placeholderTextColor={pal.textMuted}
            style={[styles.searchInput, { color: pal.textPrimary }]}
            autoFocus
          />
        </View>

        <View style={{ gap: 7, marginTop: 10 }}>
          {searchHits.contacts.map((c) => (
            <GlassCard
              key={c.id}
              tone={c.is_family ? 'ocean' : c.category === 'business' ? 'gold' : 'emerald'}
              onPress={() => {
                closeOverlays();
                router.push(`/contact?id=${encodeURIComponent(c.id)}` as never);
              }}
              style={styles.searchRow}
            >
              <Text style={[styles.searchRowTitle, { color: pal.textPrimary }]} numberOfLines={1}>
                {c.name || c.phone}
              </Text>
              <ContextBadge tone="ocean" label={bn ? 'কন্টাক্ট' : 'Contact'} />
            </GlassCard>
          ))}

          {searchHits.pages.map((p) => (
            <GlassCard
              key={p.id}
              onPress={() => {
                closeOverlays();
                router.push(p.href as never);
              }}
              style={styles.searchRow}
            >
              <Text style={[styles.searchRowTitle, { color: pal.textPrimary }]} numberOfLines={1}>
                {bn ? p.bn : p.en}
              </Text>
              <ContextBadge tone="emerald" label={bn ? 'স্ক্রিন' : 'Screen'} />
            </GlassCard>
          ))}

          {searchHits.subRoutes.map((m) => (
            <GlassCard
              key={m.href}
              onPress={() => {
                closeOverlays();
                router.push(m.href as never);
              }}
              style={styles.searchRow}
            >
              <Text style={[styles.searchRowTitle, { color: pal.textPrimary }]} numberOfLines={1}>
                {bn ? m.bn : m.en}
              </Text>
              <ContextBadge tone="muted" label={bn ? 'সাব-স্ক্রিন' : 'Tool'} />
            </GlassCard>
          ))}

          {searchHits.scenarios.map((g) => (
            <GlassCard
              key={g.g}
              onPress={() => {
                closeOverlays();
                router.push(`/simulate?group=${g.g}` as never);
              }}
              style={styles.searchRow}
            >
              <Text style={[styles.searchRowTitle, { color: pal.textPrimary, flex: 1 }]} numberOfLines={1}>
                Group {g.g}: {g.t}
              </Text>
              <ContextBadge tone="gold" label={`${g.s}–${g.e}`} />
            </GlassCard>
          ))}
        </View>
      </NocturneSheet>

      {/* 3. Sylheti Self-Guidance Sheet */}
      <NocturneSheet
        visible={guideOpen}
        title={bn ? 'SUMONIX অ্যাপ ও ওয়েবসাইট গাইড' : 'SUMONIX App & Website Guide'}
        subtitle={bn ? `বর্তমান স্ক্রিন: ${currentSpec.bn}` : `Current screen: ${currentSpec.en}`}
        onClose={closeOverlays}
      >
        <GlassCard tone="emerald" style={{ marginBottom: 10 }}>
          <Text style={{ fontSize: 12.6, lineHeight: 19, color: pal.textPrimary, fontFamily: fonts.medium }}>
            <Text style={{ color: tok.emerald.hi, fontFamily: fonts.bold }}>সিলেটি গাইড: </Text>
            তুমি এখন <Text style={{ fontFamily: fonts.bold }}>{bn ? currentSpec.bn : currentSpec.en}</Text> স্ক্রিনে আছো। কোনো অপশন বা ABO ওয়েবসাইটের নিয়ম না বুঝলে নিচের যেকোনো প্রশ্নে চাপ দাও, আমি সিলেটিতে ধাপে ধাপে বুঝাই দিমু।
          </Text>
        </GlassCard>
        <View style={{ gap: 7 }}>
          {guideQuestions.map((q) => (
            <Pressable
              key={q}
              accessibilityRole="button"
              onPress={() => {
                tapSelect();
                closeOverlays();
                router.push(`/f0?ask=${encodeURIComponent(q)}` as never);
              }}
              style={[styles.guideBtn, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}
            >
              <Text style={{ color: tok.emerald.hi, fontFamily: fonts.bold, fontSize: 13 }}>✦</Text>
              <Text style={{ color: pal.textPrimary, fontFamily: fonts.semibold, fontSize: 12.8, flex: 1 }}>{q}</Text>
            </Pressable>
          ))}
        </View>
      </NocturneSheet>

      {/* 4. Secure Sign Out Confirmation Sheet */}
      <NocturneSheet
        visible={logoutPromptOpen}
        title={bn ? 'নিরাপদে সাইন আউট করবেন?' : 'Secure Sign Out?'}
        subtitle={bn ? 'আপনার সব তথ্য তালাবদ্ধ হবে' : 'Your data will be locked'}
        onClose={closeOverlays}
      >
        <Text style={{ fontSize: 13, lineHeight: 19, color: pal.textSecondary, fontFamily: fonts.medium, marginBottom: 14 }}>
          {bn
            ? 'আপনার ডেটা সার্ভারে সুরক্ষিত থাকবে; কেবল এই ফোনের সক্রিয় সেশনটি লক ও বিচ্ছিন্ন হবে।'
            : 'Your data stays safely stored; the active session on this phone will be locked.'}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <NocturneButton variant="secondary" label={bn ? 'বাতিল' : 'Cancel'} onPress={closeOverlays} style={{ flex: 1 }} />
          <NocturneButton variant="danger" label={bn ? 'সাইন আউট' : 'Sign Out'} onPress={() => setLoggingOut(true)} style={{ flex: 1 }} />
        </View>
      </NocturneSheet>

      {/* 5. Full-Screen 4-Step Setup (#onboarding-screen) */}
      {showSetup ? (
        <View style={[StyleSheet.absoluteFill, { zIndex: 820 }]}>
          <LinearGradient
            colors={[pal.bgCanvas1, pal.bgCanvas2, pal.bgCanvas3]}
            locations={[0, 0.52, 1]}
            style={[styles.obWrap, { paddingTop: Math.max(16, insets.top + 12), paddingBottom: Math.max(24, insets.bottom + 16) }]}
          >
            <View style={[styles.obCard, { backgroundColor: pal.glassDeep, borderColor: tok.emerald.border }]}>
              <NocturneStrip label="SUMONIX Setup" dotTone="gold" progressPct={setupStep * 25} />

              <View style={styles.obBody}>
                {setupStep === 1 ? (
                  <>
                    <ContextBadge tone="emerald" label={bn ? 'ধাপ ১/৪ • ভাষা ও সিলেটি কোর' : 'Step 1/4 • Sylheti Core'} />
                    <Text style={[styles.obHeading, { color: pal.textPrimary }]}>
                      {bn ? 'মালিকের সাথে প্রধান ভাষা: সিলেটি' : 'Owner Primary Language: Sylheti'}
                    </Text>
                    <Text style={[styles.obDesc, { color: pal.textSecondary }]}>
                      {bn
                        ? 'মালিকের সাথে সবসময় স্বাভাবিক সিলেটিতে কথা বলবে, আর গ্রাহকের ভাষা বুঝে সিলেটি/বাংলা/English-এ উত্তর দেবে।'
                        : 'Speaks natural Sylheti with owner and adapts to customer language.'}
                    </Text>
                    <View style={{ gap: 10 }}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void setLanguage('bn')}
                        style={[
                          styles.obChoice,
                          {
                            backgroundColor: bn ? 'rgba(16, 185, 129, 0.16)' : pal.glass,
                            borderColor: bn ? tok.emerald.base : pal.glassBorder,
                          },
                        ]}
                      >
                        <Text style={{ color: tok.emerald.hi, fontFamily: fonts.bold, fontSize: 13 }}>
                          সম্পূর্ণ বাংলা অ্যাপ + সিলেটি AI (প্রস্তাবিত)
                        </Text>
                        <Text style={{ color: pal.textSecondary, fontFamily: fonts.medium, fontSize: 11.8, marginTop: 2 }}>
                          সকল মেনু বাংলায়, মালিকের চ্যাট স্বাভাবিক সিলেটিতে।
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void setLanguage('en')}
                        style={[
                          styles.obChoice,
                          {
                            backgroundColor: !bn ? 'rgba(16, 185, 129, 0.16)' : pal.glass,
                            borderColor: !bn ? tok.emerald.base : pal.glassBorder,
                          },
                        ]}
                      >
                        <Text style={{ color: tok.gold.hi, fontFamily: fonts.bold, fontSize: 13 }}>
                          English App UI + Sylheti Owner Core
                        </Text>
                        <Text style={{ color: pal.textSecondary, fontFamily: fonts.medium, fontSize: 11.8, marginTop: 2 }}>
                          English chrome with Sylheti personal intelligence.
                        </Text>
                      </Pressable>
                    </View>
                  </>
                ) : null}

                {setupStep === 2 ? (
                  <>
                    <ContextBadge tone="gold" label={bn ? 'ধাপ ২/৪ • WhatsApp Business' : 'Step 2/4 • WhatsApp Business'} />
                    <Text style={[styles.obHeading, { color: pal.textPrimary }]}>
                      {bn ? 'WhatsApp Business App অক্ষুণ্ণ থাকবে' : 'Keep WhatsApp Business App Intact'}
                    </Text>
                    <View style={{ gap: 10, marginTop: 6 }}>
                      <GlassCard tone="emerald">
                        <Text style={{ color: tok.emerald.hi, fontFamily: fonts.bold, fontSize: 13 }}>✓ WhatsApp Business অ্যাপ আগের মতোই চলবে</Text>
                        <Text style={{ color: pal.textSecondary, fontSize: 12, marginTop: 3 }}>
                          একই নম্বরে App ও AI একসাথে চলবে; সরাসরি Meta Graph/Cloud API মাইগ্রেশন হবে না।
                        </Text>
                      </GlassCard>
                      <GlassCard tone="ocean">
                        <Text style={{ color: '#7DD3FC', fontFamily: fonts.bold, fontSize: 13 }}>✓ Duplicate Reply প্রতিরোধ</Text>
                        <Text style={{ color: pal.textSecondary, fontSize: 12, marginTop: 3 }}>
                          মালিক নিজে App থেকে উত্তর দিলে AI সেই কথায় আর পুনরাবৃত্তি করবে না।
                        </Text>
                      </GlassCard>
                    </View>
                  </>
                ) : null}

                {setupStep === 3 ? (
                  <>
                    <ContextBadge tone="ocean" label={bn ? 'ধাপ ৩/৪ • Autonomous বনাম Approval' : 'Step 3/4 • Autonomy & Privacy'} />
                    <Text style={[styles.obHeading, { color: pal.textPrimary }]}>
                      {bn ? 'স্বয়ংক্রিয় কাজ ও মালিকের অনুমোদন' : 'Smart Autonomy with Guardrails'}
                    </Text>
                    <View style={{ gap: 10, marginTop: 6 }}>
                      <GlassCard tone="emerald">
                        <Text style={{ color: pal.textPrimary, fontSize: 12.4, lineHeight: 18 }}>
                          <Text style={{ color: tok.emerald.hi, fontFamily: fonts.bold }}>নিজে করবে: </Text>
                          সাধারণ প্রশ্ন, যাচাইকৃত দাম/স্টক, অর্ডার Draft, Follow-up, Emoji Reaction ও দৈনিক সারাংশ।
                        </Text>
                      </GlassCard>
                      <GlassCard tone="danger">
                        <Text style={{ color: pal.textPrimary, fontSize: 12.4, lineHeight: 18 }}>
                          <Text style={{ color: '#F87171', fontFamily: fonts.bold }}>মালিকের অনুমোদন লাগবে: </Text>
                          টাকা/Refund, চুক্তি, স্ক্রিনশট পেমেন্ট যাচাই, NID/মামলা/ব্যাংক নথি এবং পরিবারের জরুরি সিদ্ধান্ত।
                        </Text>
                      </GlassCard>
                    </View>
                  </>
                ) : null}

                {setupStep === 4 ? (
                  <>
                    <ContextBadge tone="emerald" label={bn ? 'ধাপ ৪/৪ • প্রস্তুত' : 'Step 4/4 • Ready'} />
                    <Text style={[styles.obHeading, { color: pal.textPrimary }]}>
                      {bn ? 'আপনার পার্সোনাল SUMONIX AI প্রস্তুত!' : 'Your Personal SUMONIX AI Is Ready!'}
                    </Text>
                    <Text style={[styles.obDesc, { color: pal.textSecondary }]}>
                      {bn
                        ? 'হোম, ইনবক্স, সিলেটি কথা বলা, ABO দোকান ও ৫০০ পরীক্ষা — সব প্রস্তুত।'
                        : 'Home, inbox, Sylheti voice, ABO shop & smart alerts — all ready.'}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      <ContextBadge tone="emerald" label={bn ? 'জরুরি খবর' : 'Urgent alerts'} />
                      <ContextBadge tone="gold" label={bn ? 'ABO-র ১৪ ধরনের প্রশ্ন' : 'ABO: 14 question types'} />
                      <ContextBadge tone="ocean" label="5-Mode Per Contact" />
                      <ContextBadge tone="emerald" label={bn ? 'নিরাপদ সহকারী' : 'Secure Assistant'} />
                    </View>
                  </>
                ) : null}
              </View>

              <View style={[styles.obFooter, { borderTopColor: pal.glassBorder }]}>
                <NocturneButton variant="ghost" size="sm" label={bn ? 'এড়িয়ে যান' : 'Skip'} onPress={finishSetup} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {setupStep > 1 ? (
                    <NocturneButton variant="secondary" size="sm" label={bn ? 'পেছনে' : 'Back'} onPress={() => setSetupStep((s) => s - 1)} />
                  ) : null}
                  <NocturneButton
                    variant="primary"
                    size="sm"
                    label={setupStep === 4 ? (bn ? 'অ্যাপ চালু করুন →' : 'Enter App →') : (bn ? 'পরবর্তী →' : 'Next →')}
                    onPress={() => (setupStep < 4 ? setSetupStep((s) => s + 1) : finishSetup())}
                  />
                </View>
              </View>
            </View>
          </LinearGradient>
        </View>
      ) : null}

      {/* 6. Animated Secure Logout Screen (#logout-screen) */}
      {loggingOut ? (
        <View style={[StyleSheet.absoluteFill, { zIndex: 910 }]}>
          <LinearGradient colors={['#040810', '#091321', '#061818']} style={styles.logoutFill}>
            <View style={styles.logoutRingWrap}>
              <Animated.View
                style={[
                  styles.logoutRing,
                  logoutDone && styles.logoutRingDone,
                  logoutRingStyle,
                ]}
              />
              <Text style={styles.logoutIcon}>{logoutDone ? '✓' : '↻'}</Text>
            </View>
            <Text style={styles.logoutTitle}>
              {logoutDone ? (bn ? 'নিরাপদে লক সম্পন্ন' : 'Session Locked') : (bn ? 'নিরাপদে সাইন আউট হচ্ছে...' : 'Signing out securely...')}
            </Text>
            <Text style={styles.logoutSub}>
              {bn ? 'ব্যক্তিগত ভল্ট ও ওয়ার্কস্পেস লক করা হচ্ছে।' : 'Locking private vault & workspaces.'}
            </Text>
            <View style={styles.logoutProg}>
              <LinearGradient colors={['#F59E0B', '#34D399']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: '100%', width: `${logoutPct}%` }} />
            </View>
          </LinearGradient>
        </View>
      ) : null}

      {/* 7. Live Android Heads-Up Banner (#android-headsup) */}
      {headsUp ? (
        <View style={[styles.headsUpHost, { top: Math.max(10, insets.top + 8) }]} pointerEvents="box-none">
          <HeadsUpCard
            tone={headsUp.tone}
            metaLeft={headsUp.channel}
            metaRight="✕"
            title={headsUp.title}
            body={headsUp.body}
            actionLabel={headsUp.act1}
            onAction={() => {
              const target = headsUp.targetHref;
              hideHeadsUp();
              if (target) router.push(target as never);
            }}
            secondLabel={headsUp.act2 ?? (bn ? 'পরে' : 'Dismiss')}
            onSecond={hideHeadsUp}
            isPrivate={headsUp.priv}
            priorityBadge={headsUp.priority}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  grid2: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  gridCell: { width: '48%', flexGrow: 1 },
  ctrlCard: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 54 },
  ctrlLabel: { fontSize: 12.5, lineHeight: 16, fontFamily: fonts.bold, flex: 1 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  searchInput: { flex: 1, fontSize: 13.5, fontFamily: fonts.medium, paddingVertical: 8 },
  searchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 10, paddingHorizontal: 12 },
  searchRowTitle: { fontSize: 13, fontFamily: fonts.bold },
  guideBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  obWrap: { flex: 1, paddingHorizontal: 15 },
  obCard: { flex: 1, borderRadius: 22, borderWidth: 1, padding: 16, justifyContent: 'space-between' },
  obBody: { flex: 1, justifyContent: 'center', gap: 8 },
  obHeading: { fontSize: 20, lineHeight: 26, fontFamily: fonts.displayExtraBold, marginTop: 4 },
  obDesc: { fontSize: 12.6, lineHeight: 19, fontFamily: fonts.medium, marginBottom: 6 },
  obChoice: { padding: 12, borderRadius: 14, borderWidth: 1.5 },
  obFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, borderTopWidth: 1 },
  logoutFill: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  logoutRingWrap: { width: 88, height: 88, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  logoutRing: {
    position: 'absolute',
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 2.5,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderTopColor: '#34D399',
    borderRightColor: '#FBBF24',
  },
  logoutRingDone: { borderColor: '#10B981' },
  logoutIcon: { fontSize: 24, color: '#34D399', fontFamily: fonts.bold },
  logoutTitle: { color: '#F8FAFC', fontSize: 18, fontFamily: fonts.displayBold, marginBottom: 4, textAlign: 'center' },
  logoutSub: { color: '#CBD5E1', fontSize: 12, fontFamily: fonts.medium, textAlign: 'center', maxWidth: 250 },
  logoutProg: { width: 190, height: 4, borderRadius: 99, backgroundColor: 'rgba(148,163,184,0.24)', overflow: 'hidden', marginTop: 14 },
  headsUpHost: { position: 'absolute', left: 10, right: 10, zIndex: 940 },
});
