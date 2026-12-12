import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import type { IconName } from '../src/ui/AppKit';
import { useKit } from '../src/ui/AppKit';
import { Hero } from '../src/va/Hero';
import { Page } from '../src/va/Page';
import { num } from '../src/va/bd';

const STEPS: { icon: IconName; bn: string; en: string; bodyBn: string; bodyEn: string }[] = [
  { icon: 'inbox-multiple-outline', bn: 'সহকারী সব বার্তা দেখে', en: 'The assistant sees every message', bodyBn: 'WhatsApp, Messenger, SMSসহ সব মাধ্যমের বার্তা এক জায়গায় আসে।', bodyEn: 'Messages from WhatsApp, Messenger, SMS and every way arrive in one place.' },
  { icon: 'microphone-message', bn: 'বললেই কাজ হবে', en: 'Just say it', bodyBn: 'বাংলা বা সিলেটিতে বলুন — উত্তর তৈরি করে পাঠানোর আগে দেখাবে।', bodyEn: 'Speak in Bangla or Sylheti — it prepares the reply and shows you before sending.' },
  { icon: 'bell-ring-outline', bn: 'শুধু জরুরিতে জানাবে', en: 'It tells you only when it matters', bodyBn: 'বাকি সব নীরবে সামলাবে, যাতে আপনি নিশ্চিন্ত থাকেন।', bodyEn: 'Everything else is handled quietly, so you can relax.' },
  { icon: 'checkbox-marked-circle-outline', bn: 'কাজ মনে করিয়ে দেবে', en: 'It reminds you of work', bodyBn: 'আজকের কাজ আর দেরি হওয়া কাজ এক নজরে দেখতে পাবেন।', bodyEn: 'Today’s work and overdue work, at a glance.' },
  { icon: 'shield-check-outline', bn: 'নিয়ম আপনার হাতে', en: 'You hold the rules', bodyBn: 'সব চালু/বন্ধ সুইচ দিয়ে যেকোনো সময় সব বন্ধ করা যাবে।', bodyEn: 'One all on/off switch stops everything, any time.' },
];

/** Five short cards shown once after sign-in, in plain words, so nobody needs a manual. */
export default function TourScreen() {
  const { bn, colors } = useKit();
  const [i, setI] = useState(0);
  const step = STEPS[i]!;
  const last = i === STEPS.length - 1;
  return (
    <Page title={bn ? 'এক নজরে দেখুন' : 'Quick tour'} subtitle={bn ? 'ছোট্ট পরিচিতি' : 'A short introduction'} bottomPadding={48}>
      <Hero icon={step.icon} eyebrow={bn ? `${num(i + 1, true)} / ${num(STEPS.length, true)}` : `${i + 1} of ${STEPS.length}`} title={bn ? step.bn : step.en} />
      <Text style={{ fontSize: 16.5, lineHeight: 27, textAlign: 'center', color: colors.textPrimary, paddingHorizontal: 8 }}>{bn ? step.bodyBn : step.bodyEn}</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginVertical: 8 }}>
        {STEPS.map((s, k) => <View key={s.bn} style={{ width: k === i ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: k === i ? colors.primary : colors.border }} />)}
      </View>
      <View style={{ gap: 10 }}>
        <AppButton label={last ? (bn ? 'শুরু করুন' : 'Start') : (bn ? 'পরেরটা দেখুন' : 'Next')} icon={last ? 'check' : 'arrow-right'} onPress={() => (last ? router.replace('/setup' as never) : setI(i + 1))} />
        {i > 0 ? <AppButton variant="ghost" label={bn ? 'আগেরটা দেখুন' : 'Back'} icon={'arrow-left' as IconName} onPress={() => setI(i - 1)} /> : null}
        {!last ? <AppButton variant="ghost" label={bn ? 'এড়িয়ে যান' : 'Skip'} onPress={() => router.replace('/setup' as never)} /> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', opacity: 0.7 }}>
        <AppIcon name="help-circle-outline" size={18} color={colors.textMuted} />
        <Text style={{ flex: 1, fontSize: 12 }}>{bn ? 'পরে আবার দেখতে চাইলে “অ্যাপ সম্পর্কে” পেজ থেকে দেখতে পারবেন।' : 'To see this again, open About.'}</Text>
      </View>
    </Page>
  );
}
