import { useMemo, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { AppBadge } from '../src/ui/AppSurface';
import { useKit } from '../src/ui/AppKit';
import { Page } from '../src/va/Page';
import { MENU } from '../src/va/menu';
import { MODULES, notOnPhone } from '../src/va/modules';
import { useAppActive } from '../src/va/hooks';
import { isInstalled } from '../modules/va-bridge';
import { fonts } from '../src/theme';


/** Everything in the app as big tappable cards — the same list the side menu shows. */
export default function MoreScreen() {
  const { bn, colors } = useKit();
  const [openFolds, setOpenFolds] = useState<Record<string, boolean>>({});
  const active = useAppActive(); // asked again every time the app comes back, so installing/removing an app shows at once
  const missing = useMemo(() => (active ? notOnPhone(MODULES, isInstalled) : new Set<string>()), [active]);
  return (
    <Page title={bn ? 'আরও' : 'More'} subtitle={bn ? 'যা খুঁজছেন, এখানেই আছে' : 'Everything is here'}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={bn ? 'আমার অবস্থা ও নিয়ম খুলুন' : 'Open my status and rules'}
        onPress={() => router.push('/rules' as never)}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 72, borderRadius: 16, backgroundColor: '#0A1522', borderWidth: 1, borderColor: 'rgba(52, 211, 153, 0.35)' }, pressed && { opacity: 0.9 }]}
      >
        <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: '#10B981', alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="robot-outline" size={26} color="#FFFFFF" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.displayBold, fontSize: 14, color: '#F8FAFC' }}>{bn ? 'আমার অবস্থা ও নিয়ম' : 'My status & rules'}</Text>
          <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13 }}>{bn ? 'সহকারী চালু বা বন্ধ, কখন নিজে উত্তর দেবে' : 'Assistant on/off, when it replies itself'}</Text>
        </View>
        <AppIcon name="chevron-right" size={22} color="#34D399" />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => void Linking.openURL('https://t.me/SumonVA_bot').catch(() => {})}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 72, borderRadius: 16, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.primaryTint }, pressed && { opacity: 0.92 }]}
      >
        <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="send-circle-outline" size={24} color={colors.onPrimary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '800', color: colors.primary }}>{bn ? 'Telegram বট খুলুন' : 'Open Telegram Bot'}</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{bn ? '@SumonVA_bot — সরাসরি টেলিগ্রামে নির্দেশ, ভয়েস বা ছবি দিন' : '@SumonVA_bot — open directly in Telegram'}</Text>
        </View>
        <AppIcon name="open-in-new" size={20} color={colors.primary} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/ondevice' as never)}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 72, borderRadius: 16, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface }, pressed && { opacity: 0.92 }]}
      >
        <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="download" size={24} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '800', color: colors.textPrimary }}>{bn ? 'ফোনের নিজের সহকারী নামান' : 'Get the on-phone small AI'}</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{bn ? 'ফোন দেখে নিজেই সেরাটা বেছে দেয় — এক চাপে নামে ও চালু হয়' : 'Picks the best one for this phone — one tap to download and turn on'}</Text>
        </View>
        <AppIcon name="chevron-right" size={22} color={colors.primary} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/trust' as never)}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 72, borderRadius: 16, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface }, pressed && { opacity: 0.92 }]}
      >
        <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="shield-check-outline" size={24} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '800', color: colors.textPrimary }}>{bn ? 'সহকারী কতটা ঠিক' : 'How right is the assistant'}</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{bn ? 'কত খসড়া না বদলে গেছে, কোথায় নিজে উত্তর চালু করা নিরাপদ, কী শিখেছে' : 'Accuracy, safe places to turn on, what it learned'}</Text>
        </View>
        <AppIcon name="chevron-right" size={22} color={colors.primary} />
      </Pressable>
      {MENU.map((section) => (

        <View key={section.key} style={{ gap: 10 }}>
          {section.folded ? (
            <Pressable accessibilityRole="button" onPress={() => setOpenFolds((o) => ({ ...o, [section.key]: !o[section.key] }))}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, minHeight: 44 }}>
              <Text style={{ flex: 1, fontWeight: '800', fontSize: 17, color: colors.textPrimary }}>{bn ? section.bn : section.en}</Text>
              <Text style={{ color: colors.textMuted, fontSize: 12.5 }}>{bn ? `${section.items.length}টি` : `${section.items.length}`}</Text>
              <AppIcon name={openFolds[section.key] ? 'chevron-up' : 'chevron-down'} size={22} color={colors.textMuted} />
            </Pressable>
          ) : (
            <Text style={{ fontWeight: '800', fontSize: 17, color: colors.textPrimary, marginTop: 6 }}>{bn ? section.bn : section.en}</Text>
          )}
          {(section.folded && !openFolds[section.key] ? [] : section.items).map((item) => (
            <Pressable key={item.href} accessibilityRole="button" onPress={() => router.push(item.href as never)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 72, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }, pressed && { opacity: 0.92 }]}>
              <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' }}><AppIcon name={item.icon} size={24} color={colors.primary} /></View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontWeight: '700', fontSize: 15.5, color: colors.textPrimary }}>{bn ? item.bn : item.en}</Text>
                  {missing.has(item.href.replace('/m/', '')) && item.href.startsWith('/m/') ? <AppBadge tone="neutral" label={bn ? 'ফোনে নেই' : 'Not on this phone'} /> : null}
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{bn ? item.hintBn : item.hintEn}</Text>
              </View>
              <AppIcon name="chevron-right" size={22} color={colors.textMuted} />
            </Pressable>
          ))}
        </View>
      ))}
      <View style={{ gap: 10 }}>
        <Text style={{ fontWeight: '800', fontSize: 17, color: colors.textPrimary, marginTop: 6 }}>{bn ? 'অ্যাকাউন্ট' : 'Account'}</Text>
        {[
          { href: '/profile', icon: 'account-circle-outline' as const, bn: 'আমার তথ্য', en: 'My details', hintBn: 'আপনার নাম ও পরিচিতি', hintEn: 'Your name and details' },
        ].map((item) => (
          <Pressable key={item.href} accessibilityRole="button" onPress={() => router.push(item.href as never)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 72, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }, pressed && { opacity: 0.92 }]}>
            <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' }}><AppIcon name={item.icon} size={24} color={colors.primary} /></View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', fontSize: 15.5, color: colors.textPrimary }}>{bn ? item.bn : item.en}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{bn ? item.hintBn : item.hintEn}</Text>
            </View>
            <AppIcon name="chevron-right" size={22} color={colors.textMuted} />
          </Pressable>
        ))}
      </View>
    </Page>
  );
}
