import { Linking, Pressable, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { Page } from '../src/va/Page';
import { MENU } from '../src/va/menu';
import { TileGrid } from '../src/va/ui/TileGrid';
import { fonts } from '../src/theme';

/** Group colour — the same four colours the whole app uses (emerald personal · gold business · ocean · red alerts). */
const GROUP_TONE: Record<string, 'emerald' | 'gold' | 'ocean' | 'danger'> = {
  home: 'emerald', inbox: 'emerald', talk: 'emerald', people: 'ocean', tasks: 'ocean', shop: 'gold', alerts: 'danger', settings: 'emerald',
};

/** "আরও" — everything in the app as icon tiles, grouped exactly like the menu (8 groups). One look, one tap. */
export default function MoreScreen() {
  const { bn } = useKit();
  const { dark, pal, ctx } = useNocturnePalette();
  return (
    <Page title={bn ? 'সব কিছু' : 'Everything'} subtitle={bn ? 'যা খুঁজছেন, এক চাপে' : 'One tap to anything'}>
      {/* Telegram বট — অ্যাপের বাইরে খোলে, তাই আলাদা */}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={bn ? 'Telegram বট খুলুন' : 'Open the Telegram bot'}
        accessibilityHint={bn ? 'টেলিগ্রামে সরাসরি নির্দেশ, ভয়েস বা ছবি দিন' : 'Give orders, voice or photos in Telegram'}
        onPress={() => void Linking.openURL('https://t.me/SumonVA_bot').catch(() => {})}
        style={({ pressed }) => [pressed && { opacity: 0.88 }]}
      >
        <LinearGradient colors={dark ? [ctx.ocean.cardStart, ctx.ocean.cardEnd] : ['#E6F6FD', '#F4FBFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 18, borderWidth: 1, borderColor: ctx.ocean.border }}>
          <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#229ED9' }}>
            <AppIcon name="send" size={22} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 14.5, lineHeight: 20, fontFamily: fonts.displayBold, color: pal.textPrimary }}>{bn ? 'Telegram বট' : 'Telegram bot'}</Text>
            <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 17, fontFamily: fonts.medium, color: pal.textSecondary }}>@SumonVA_bot</Text>
          </View>
          <AppIcon name="open-in-new" size={20} color={dark ? ctx.ocean.hi : '#0369A1'} />
        </LinearGradient>
      </Pressable>

      {MENU.map((section) => (
        <View key={section.key} style={{ gap: 8 }}>
          <Text style={{ fontSize: 15, lineHeight: 21, fontFamily: fonts.displayBold, color: pal.textPrimary, marginTop: 4 }}>{bn ? section.bn : section.en}</Text>
          <TileGrid
            tiles={section.items.map((item) => ({ href: item.href, icon: item.icon, label: bn ? item.bn : item.en, hint: bn ? item.hintBn : item.hintEn, tone: GROUP_TONE[section.key] }))}
          />
        </View>
      ))}
    </Page>
  );
}
