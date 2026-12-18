import { Linking, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppButton } from '../src/ui/AppSurface';
import { AppText as Text } from '../src/ui/AppText';
import { Card, useKit } from '../src/ui/AppKit';
import { useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { fonts } from '../src/theme';
import { Page } from '../src/va/Page';
import { BrandMark, PoweredBy } from '../src/va/BrandMark';
import { APP_VERSION, CREDITS } from '../src/va/config';
import { bd } from '../src/va/bd';

function Link({ label, url }: { label: string; url: string }) {
  const { ctx } = useNocturnePalette();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label} hitSlop={8}
      onPress={() => void Linking.openURL(url).catch(() => {})}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
      <Text style={{ color: ctx.emerald.hi, fontFamily: fonts.displayBold, fontSize: 14.5 }}>{label}</Text>
    </Pressable>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const { pal } = useNocturnePalette();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, minHeight: 44 }}>
      <Text style={{ color: pal.textSecondary, fontFamily: fonts.medium, fontSize: 13.5 }}>{label}</Text>
      <Text style={{ color: pal.textPrimary, fontFamily: fonts.displayBold, fontSize: 13.5, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

export default function AboutScreen() {
  const { bn } = useKit();
  const { pal } = useNocturnePalette();
  return (
    <Page title={bn ? 'অ্যাপ সম্পর্কে' : 'About'} subtitle={bn ? 'তথ্য ও সংস্করণ' : 'Information and version'} back={bn ? 'আরও' : 'More'} bottomPadding={48}>
      <View style={{ alignItems: 'center', gap: 8, paddingTop: 10, paddingHorizontal: 8 }}>
        <BrandMark size={88} showName={false} />
        <Text accessibilityRole="header" style={{ fontSize: 24, lineHeight: 32, fontFamily: fonts.displayExtraBold, color: pal.textPrimary, textAlign: 'center' }}>
          SUMONIX AI
        </Text>
        <Text style={{ fontSize: 14, lineHeight: 22, fontFamily: fonts.medium, color: pal.textSecondary, textAlign: 'center', maxWidth: 420 }}>
          {bn
            ? 'সিলেটি-প্রধান ব্যক্তিগত ও ব্যবসায়িক AI সহকারী — WhatsApp Business Coexistence, ABO ENTERPRISE ও দৈনন্দিন কাজ সামলায়।'
            : 'Sylheti-first personal & business AI assistant — handles WhatsApp Business Coexistence, ABO ENTERPRISE, and daily tasks.'}
        </Text>
      </View>
      <Card icon="information-outline" title={bn ? 'এই অ্যাপ' : 'This app'}>
        <Text style={{ lineHeight: 22, fontSize: 13.5, fontFamily: fonts.regular, color: pal.textPrimary }}>
          {bn
            ? 'WhatsApp Business Coexistence, ব্যক্তিগত বার্তা ও মিসড কলের সব খবর এক জায়গায়। সহকারী যাচাইকৃত ব্যবসায়িক তথ্য দিয়ে গ্রাহকের প্রশ্নের উত্তর দেয়, অর্ডার ও সাপোর্ট সাজায়, আর পরিবার ও জরুরি খবর আপনাকে সঙ্গে সঙ্গে জানায়। আপনার ব্যক্তিগত তথ্য সুরক্ষিতভাবে শুধু আপনার নিয়ন্ত্রণেই থাকে।'
            : 'WhatsApp Business Coexistence, personal messages, and missed calls in one place. Answers customer inquiries from verified business data, manages order drafts and support, and alerts you immediately for family and urgent matters.'}
        </Text>
        <View style={{ marginTop: 8 }}>
          <Row label={bn ? 'সংস্করণ' : 'Version'} value={bn ? bd(APP_VERSION) : APP_VERSION} />
          <Row label={bn ? 'ভাষা' : 'Language'} value={bn ? 'সিলেটি, বাংলা ও English' : 'Sylheti, Bangla & English'} />
        </View>
      </Card>
      <Card icon="account-heart-outline" title={bn ? 'যাঁরা বানিয়েছেন' : 'Made by'}>
        <View style={{ gap: 4 }}>
          <View>
            <Text style={{ color: pal.textMuted, fontFamily: fonts.medium, fontSize: 12.5 }}>{bn ? 'পরিচালনা ও তৈরি' : 'Built by'}</Text>
            <Link label={CREDITS.maker.name} url={CREDITS.maker.url} />
          </View>
          <View>
            <Text style={{ color: pal.textMuted, fontFamily: fonts.medium, fontSize: 12.5 }}>{bn ? 'প্রতিষ্ঠান' : 'Company'}</Text>
            <Link label={CREDITS.company.name} url={CREDITS.company.url} />
          </View>
        </View>
      </Card>
      <AppButton icon="school-outline" label={bn ? 'এক নজরে দেখুন' : 'See the quick tour'} onPress={() => router.push('/tour' as never)} />
      <PoweredBy />
    </Page>
  );
}
