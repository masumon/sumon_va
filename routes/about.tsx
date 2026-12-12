import { Linking, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppButton } from '../src/ui/AppSurface';
import { AppText as Text } from '../src/ui/AppText';
import { Card, useKit } from '../src/ui/AppKit';
import { Page } from '../src/va/Page';
import { BrandMark, PoweredBy } from '../src/va/BrandMark';
import { APP_VERSION, CREDITS } from '../src/va/config';
import { bd } from '../src/va/bd';

function Link({ label, url }: { label: string; url: string }) {
  const { colors } = useKit();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label} hitSlop={8}
      onPress={() => void Linking.openURL(url).catch(() => {})}
      style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
      <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 15.5 }}>{label}</Text>
    </Pressable>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const { colors } = useKit();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, minHeight: 48 }}>
      <Text style={{ color: colors.textSecondary, fontSize: 14.5 }}>{label}</Text>
      <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 14.5, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

export default function AboutScreen() {
  const { bn, colors } = useKit();
  return (
    <Page title={bn ? 'অ্যাপ সম্পর্কে' : 'About'} subtitle={bn ? 'তথ্য ও সংস্করণ' : 'Information and version'} back={bn ? 'আরও' : 'More'} bottomPadding={48}>
      <View style={{ alignItems: 'center', gap: 10, paddingTop: 12, paddingHorizontal: 8 }}>
        <BrandMark size={96} showName={false} />
        <Text accessibilityRole="header" style={{ fontSize: 26, lineHeight: 34, fontWeight: '800', color: colors.textPrimary, textAlign: 'center' }}>
          {bn ? 'সুমন সহকারী' : 'Sumon Assistant'}
        </Text>
        <Text style={{ fontSize: 15.5, lineHeight: 24, color: colors.textSecondary, textAlign: 'center', maxWidth: 420 }}>
          {bn
            ? 'আপনার ব্যক্তিগত ভার্চুয়াল সহকারী — বার্তা, কল আর কাজ সামলায়, জরুরি হলেই শুধু আপনাকে জানায়।'
            : 'Your personal virtual assistant — it handles messages, calls and work, and tells you only when it matters.'}
        </Text>
      </View>
      <Card icon="information-outline" title={bn ? 'এই অ্যাপ' : 'This app'}>
        <Text style={{ lineHeight: 24, fontSize: 15, color: colors.textPrimary }}>
          {bn
            ? 'WhatsApp, Telegram, SMS, মিসড কল ও অন্য চ্যাট অ্যাপের সব বার্তা এক জায়গায়। সহকারী সাধারণ প্রশ্নের উত্তর দেয়। পরিবার ও জরুরি বার্তা আপনাকে সঙ্গে সঙ্গে জানায়। আপনার ব্যক্তিগত বার্তা শুধু আপনার ফোনে আর আপনার নিজের সহকারীর সিস্টেমে থাকে।'
            : 'Every message from WhatsApp, Telegram, SMS, missed calls and other chat apps in one place. The assistant answers routine questions; family and urgent messages reach you at once. Your private messages stay on your phone and your own assistant system.'}
        </Text>
        <View style={{ marginTop: 8 }}>
          <Row label={bn ? 'সংস্করণ' : 'Version'} value={bn ? bd(APP_VERSION) : APP_VERSION} />
          <Row label={bn ? 'ভাষা' : 'Language'} value={bn ? 'বাংলা ও সিলেটি' : 'Bangla and Sylheti'} />
        </View>
      </Card>
      <Card icon="account-heart-outline" title={bn ? 'যাঁরা বানিয়েছেন' : 'Made by'}>
        <View style={{ gap: 4 }}>
          <View>
            <Text style={{ color: colors.textSecondary, fontSize: 13.5 }}>{bn ? 'পরিচালনা ও তৈরি' : 'Built by'}</Text>
            <Link label={CREDITS.maker.name} url={CREDITS.maker.url} />
          </View>
          <View>
            <Text style={{ color: colors.textSecondary, fontSize: 13.5 }}>{bn ? 'প্রতিষ্ঠান' : 'Company'}</Text>
            <Link label={CREDITS.company.name} url={CREDITS.company.url} />
          </View>
        </View>
      </Card>
      <AppButton icon="school-outline" label={bn ? 'এক নজরে দেখুন' : 'See the quick tour'} onPress={() => router.push('/tour' as never)} />
      <PoweredBy />
    </Page>
  );
}
