import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import type { IconName } from '../src/ui/AppKit';
import { useKit } from '../src/ui/AppKit';
import { GlassCard, useNocturnePalette } from '../src/ui/nocturne/NocturnePrimitives';
import { fonts } from '../src/theme';
import { Hero } from '../src/va/Hero';
import { Page } from '../src/va/Page';
import { num } from '../src/va/bd';

const STEPS: { icon: IconName; bn: string; en: string; bodyBn: string; bodyEn: string }[] = [
  { icon: 'whatsapp', bn: 'WhatsApp ও কল এক জায়গায়', en: 'WhatsApp & calls in one place', bodyBn: 'WhatsApp Business Coexistence, ব্যক্তিগত বার্তা আর মিসড কল এক নজরে গোছানো থাকে।', bodyEn: 'WhatsApp Business Coexistence, personal messages, and missed calls stay organized in one place.' },
  { icon: 'microphone-message', bn: 'সিলেটি বা বাংলায় বললেই কাজ হবে', en: 'Just say it in Sylheti or Bangla', bodyBn: 'স্বাভাবিকভাবে কথা বলুন — সহকারী বুঝে উত্তর বলে আর বার্তা পাঠানোর আগে আপনাকে দেখায়।', bodyEn: 'Speak naturally in Sylheti or Bangla — it answers live and always confirms before sending.' },
  { icon: 'storefront-outline', bn: 'ABO ENTERPRISE ব্যবসার সহকারী', en: 'ABO ENTERPRISE business assistant', bodyBn: 'যাচাইকৃত পণ্য, দাম, অর্ডার ড্রাফট ও সাপোর্ট সামলায় — গুরুত্বপূর্ণ অনুমোদনে আপনার সম্মতি নেয়।', bodyEn: 'Handles verified products, order drafts, and customer support with owner approval.' },
  { icon: 'bell-ring-outline', bn: 'শুধু জরুরিতে জানাবে', en: 'Alerts only when urgent', bodyBn: 'পরিবার ও জরুরি খবর সঙ্গে সঙ্গে জানায়, বাকি কাজ নীরবে গুছিয়ে রাখে।', bodyEn: 'Family and urgent updates reach you immediately while routine noise stays quiet.' },
  { icon: 'shield-check-outline', bn: 'নিয়ম সম্পূর্ণ আপনার হাতে', en: 'Full control in your hands', bodyBn: 'যেকোনো সময় এক সুইচেই স্বয়ংক্রিয় কাজ চালু বা বন্ধ করতে পারবেন।', bodyEn: 'One master switch lets you pause or resume automation anytime.' },
];

/** Five short cards shown once after sign-in, in plain words, so nobody needs a manual. */
export default function TourScreen() {
  const { bn } = useKit();
  const { pal, ctx } = useNocturnePalette();
  const [i, setI] = useState(0);
  const step = STEPS[i]!;
  const last = i === STEPS.length - 1;
  return (
    <Page title={bn ? 'এক নজরে দেখুন' : 'Quick tour'} subtitle={bn ? 'ছোট্ট পরিচিতি' : 'A short introduction'} bottomPadding={48}>
      <Hero icon={step.icon} eyebrow={bn ? `${num(i + 1, true)} / ${num(STEPS.length, true)}` : `${i + 1} of ${STEPS.length}`} title={bn ? step.bn : step.en} />
      <GlassCard>
        <Text style={{ fontSize: 15, lineHeight: 24, fontFamily: fonts.medium, textAlign: 'center', color: pal.textPrimary }}>
          {bn ? step.bodyBn : step.bodyEn}
        </Text>
      </GlassCard>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginVertical: 6 }}>
        {STEPS.map((s, k) => <View key={s.bn} style={{ width: k === i ? 24 : 8, height: 8, borderRadius: 4, backgroundColor: k === i ? ctx.emerald.base : pal.glassBorder }} />)}
      </View>
      <View style={{ gap: 10 }}>
        <AppButton label={last ? (bn ? 'শুরু করুন' : 'Start') : (bn ? 'পরেরটা দেখুন' : 'Next')} icon={last ? 'check' : 'arrow-right'} onPress={() => (last ? router.replace('/setup' as never) : setI(i + 1))} />
        {i > 0 ? <AppButton variant="ghost" label={bn ? 'আগেরটা দেখুন' : 'Back'} icon={'arrow-left' as IconName} onPress={() => setI(i - 1)} /> : null}
        {!last ? <AppButton variant="ghost" label={bn ? 'এড়িয়ে যান' : 'Skip'} onPress={() => router.replace('/setup' as never)} /> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <AppIcon name="help-circle-outline" size={18} color={pal.textMuted} />
        <Text style={{ flex: 1, fontSize: 12, fontFamily: fonts.medium, color: pal.textMuted }}>{bn ? 'পরে আবার দেখতে চাইলে “অ্যাপ সম্পর্কে” পেজ থেকে দেখতে পারবেন।' : 'To see this again, open About.'}</Text>
      </View>
    </Page>
  );
}
