import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { AppText as Text } from '../ui/AppText';
import { AppBadge, AppButton } from '../ui/AppSurface';
import { Card, useKit } from '../ui/AppKit';
import { useAppFeedback } from '../ui/AppFeedback';
import { getStatus, isAccessibilityEnabled, openAccessibilitySettings, openAppSettings, openBatterySettings, openVivoBackgroundPowerSettings } from '../../modules/va-bridge';
import { fonts } from '../theme';
import { useAppActive } from './hooks';
import { phoneSwitchState } from './phoneSwitches';

/**
 * ফোনের দুটি জরুরি সুইচ এক কার্ডে, অনুমতি (setup) পেজে পাশাপাশি দুটো বোতাম:
 * বাঁয়ে Accessibility (নিজে উত্তর পাঠানো), ডানে ব্যাটারি সীমাহীন (পেছনে চলা)।
 * বোতাম চাপলে সরাসরি ফোনের ঠিক জায়গায় যায় (এই অ্যাপের নিজের সুইচ-পাতা /
 * ব্যাটারি-ছাড়ের অনুরোধ)। অবস্থা সবসময় ফোনের আসল উত্তর; সেটিংস থেকে ফিরে
 * এলেই (focus / app active / ২ সেকেন্ডের টিক) আবার পড়া হয়।
 */
export function PhoneSwitchesCard({ onChanged }: { onChanged?: () => void }) {
  const { bn, pal } = useKit();
  const { showSnackbar } = useAppFeedback();
  const appActive = useAppActive();
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  useEffect(() => {
    if (!appActive) return undefined;
    const id = setInterval(refresh, 2000);
    return () => clearInterval(id);
  }, [appActive, refresh]);

  const sw = phoneSwitchState(getStatus(), isAccessibilityEnabled());
  const signature = `${sw.accessibilityOn}|${sw.batteryOn}`;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (seen.current === null) { seen.current = signature; return; }
    if (seen.current !== signature) { seen.current = signature; onChanged?.(); }
  }, [signature, onChanged]);

  const row = (title: string, on: boolean, why: string, how: string) => (
    <View style={{ marginTop: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glass }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={{ flex: 1, fontFamily: fonts.displayBold, fontSize: 14.5, lineHeight: 20, color: pal.textPrimary }}>{title}</Text>
        <AppBadge tone={on ? 'success' : 'danger'} label={on ? (bn ? 'চালু' : 'On') : (bn ? 'বন্ধ' : 'Off')} />
      </View>
      <Text style={{ marginTop: 6, color: pal.textSecondary, fontFamily: fonts.medium, fontSize: 13, lineHeight: 19 }}>{why}</Text>
      <Text style={{ marginTop: 4, color: pal.textMuted, fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 18 }}>{how}</Text>
    </View>
  );

  return (
    <Card icon="cellphone-cog" title={bn ? 'ফোনের দুটি জরুরি সুইচ — এক জায়গায়' : 'Two important phone switches — in one place'}>
      <Text style={{ color: pal.textSecondary, fontFamily: fonts.medium, fontSize: 13, lineHeight: 20 }}>
        {sw.bothOn
          ? (bn ? 'দুটোই চালু আছে। সহকারী নিজে উত্তর পাঠাতে পারবে, আর ফোন অ্যাপটাকে পেছনে বন্ধ করবে না।' : 'Both are on. The assistant can send replies itself, and the phone will not kill it in the background.')
          : (bn ? 'নিচের দুটি সুইচ চালু করে নিন। বোতাম দুটো পাশাপাশি আছে — চাপলেই সরাসরি ফোনের ঠিক জায়গায় নিয়ে যাবে, খুঁজতে হবে না।' : 'Turn on the two switches below. The two buttons sit side by side and go straight to the right place on the phone.')}
      </Text>

      {row(
        bn ? '১. নিজে উত্তর পাঠানোর সুইচ' : '1. Auto-send replies (Accessibility)',
        sw.accessibilityOn,
        bn ? 'চালু থাকলে সহকারী WhatsApp Business-এ নিজে উত্তর পাঠাতে পারে।' : 'Lets the assistant send replies itself in WhatsApp Business.',
        bn ? 'বাঁয়ের বোতাম চাপলে সরাসরি এই অ্যাপের সুইচের পাতা খুলবে, সেখানে চালু করুন। তালিকা এলে “SUMONIX AI (অটো-পাঠানো)” চেপে চালু করুন।' : 'The left button opens this app’s own switch page — turn it on there. If a list opens, tap “SUMONIX AI (অটো-পাঠানো)” first.',
      )}

      {row(
        bn ? '২. ব্যাটারি সীমাহীন (পেছনে চলা)' : '2. Unrestricted battery (keep running)',
        sw.batteryOn,
        bn ? 'না দিলে ফোন অ্যাপটাকে বন্ধ করে দেয়, তখন বার্তা দেরিতে আসে।' : 'Otherwise the phone puts the app to sleep and messages arrive late.',
        bn ? 'ডানের বোতাম চাপলে ফোন নিজে জিজ্ঞেস করবে — “অনুমতি দিন” চাপুন।' : 'The right button makes the phone ask — press “Allow”.',
      )}

      {/* মালিকের নির্দেশ: দুটো বোতাম পাশাপাশি, একই অনুমতি পেজে। */}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
        <AppButton
          style={{ flex: 1 }}
          icon="cog-outline"
          label={sw.accessibilityOn ? (bn ? 'সুইচের পাতা' : 'Accessibility page') : (bn ? 'সুইচ চালু করুন' : 'Turn on Accessibility')}
          accessibilityLabel={bn ? 'এই অ্যাপের নিজে উত্তর পাঠানোর সুইচের পাতা খুলুন' : 'Open this app’s Accessibility switch page'}
          onPress={() => {
            if (!sw.accessibilityOn && getStatus().restrictedBlocked) {
              openAppSettings();
              showSnackbar(bn ? 'সুইচটা এখন ধূসর থাকবে। উপরে ডানে ⋮ চাপুন → “সীমাবদ্ধ সেটিংসের অনুমতি দিন”, তারপর ফিরে এসে আবার চাপুন।' : 'The switch is greyed out. Tap ⋮ top right → “Allow restricted settings”, then come back and tap again.', 'info');
              return;
            }
            if (!openAccessibilitySettings()) {
              showSnackbar(bn ? 'সুইচের পাতা খোলা যায়নি — ফোনের সেটিংস → “Accessibility” লেখা জায়গায় গিয়ে “SUMONIX AI (অটো-পাঠানো)” চালু করুন' : 'Could not open the switch page — go to Settings → Accessibility and turn on this app', 'danger');
            }
          }}
        />
        <AppButton
          style={{ flex: 1 }}
          icon="battery-charging"
          label={sw.batteryOn ? (bn ? 'ব্যাটারি আবার দেখুন' : 'Check battery') : (bn ? 'ব্যাটারি সীমাহীন করুন' : 'Unrestricted battery')}
          accessibilityLabel={bn ? 'ব্যাটারি সীমাহীন করার পাতা খুলুন' : 'Open the unrestricted-battery page'}
          onPress={() => {
            if (!openBatterySettings()) {
              showSnackbar(bn ? 'ব্যাটারির পাতা খোলা যায়নি — ফোনের সেটিংস → ব্যাটারিতে গিয়ে এই অ্যাপের ব্যাটারি “সীমাহীন” করুন' : 'Could not open the battery page — set this app to “Unrestricted” in Settings → Battery', 'danger');
            }
          }}
        />
      </View>
      <View style={{ marginTop: 8 }}>
        <AppButton
          variant="secondary"
          icon="battery-charging"
          label={bn ? 'Vivo-র পেছনের পাওয়ার পাতা (Vivo ফোনে এটাও চালু করুন)' : 'Vivo background-power page (also turn on, on Vivo)'}
          accessibilityLabel={bn ? 'Vivo-র পেছনের পাওয়ার পাতা খুলুন' : 'Open the Vivo background-power page'}
          onPress={() => {
            if (!openVivoBackgroundPowerSettings()) {
              showSnackbar(bn ? 'Vivo-র সঠিক পাতা সরাসরি খোলা যায়নি — ব্যাটারি ব্যবহারের পাতা খুলেছে, সেখান থেকে ফিরে সেটিংস → ব্যাটারি → Background power consumption management খুঁজুন' : 'The exact Vivo page could not be opened directly — the battery usage page opened instead', 'info');
            }
          }}
        />
      </View>
    </Card>
  );
}
