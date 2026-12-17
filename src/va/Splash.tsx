import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { fonts } from '../theme';

const LOGO = require('../../assets/icon.png');

const STAGES: [number, string][] = [
  [28, 'সিলেটি Language Core চালু হচ্ছে...'],
  [58, 'Meta Coexistence Connector যাচাই হচ্ছে...'],
  [86, 'Personal ও ABO Context পৃথকীকরণ সম্পন্ন...'],
  [100, 'SUMONIX AI প্রস্তুত!'],
];

/**
 * 1:1 Nocturne Animated Splash Screen from sumonix-ai-app-final.html (#splash-screen, lines 532–549 & 978–1000).
 * Keeps the original BrandMark logo (`assets/icon.png`) inside dual counter-rotating orbital rings.
 */
export function Splash({ onFinish }: { onFinish: () => void }) {
  const reduce = useReducedMotion();
  const spin1 = useSharedValue(0);
  const spin2 = useSharedValue(0);
  const floatY = useSharedValue(0);
  const [stageIdx, setStageIdx] = useState(0);

  useEffect(() => {
    if (!reduce) {
      spin1.value = withRepeat(withTiming(360, { duration: 2400, easing: Easing.linear }), -1, false);
      spin2.value = withRepeat(withTiming(-360, { duration: 3000, easing: Easing.linear }), -1, false);
      floatY.value = withRepeat(
        withSequence(
          withTiming(-4, { duration: 1300, easing: Easing.inOut(Easing.ease) }),
          withTiming(0, { duration: 1300, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
        false,
      );
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    STAGES.forEach((_, i) => {
      timers.push(setTimeout(() => setStageIdx(i), 120 + i * 380));
    });
    timers.push(setTimeout(onFinish, reduce ? 1000 : 1950));
    return () => timers.forEach(clearTimeout);
  }, [floatY, onFinish, reduce, spin1, spin2]);

  const ring1Style = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin1.value}deg` }] }));
  const ring2Style = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin2.value}deg` }] }));
  const logoStyle = useAnimatedStyle(() => ({ transform: [{ translateY: floatY.value }] }));

  const current = STAGES[stageIdx] ?? STAGES[0]!;

  return (
    <View style={StyleSheet.absoluteFill} accessibilityRole="progressbar" accessibilityLabel="Loading SUMONIX AI">
      <LinearGradient colors={['#040810', '#091321', '#061818']} locations={[0, 0.55, 1]} style={styles.fill}>
        <View style={styles.stage}>
          <Animated.View style={[styles.ring1, ring1Style]} />
          <Animated.View style={[styles.ring2, ring2Style]} />
          <Animated.View style={[styles.logoBox, logoStyle]}>
            <Image source={LOGO} resizeMode="contain" fadeDuration={0} style={styles.logoImg} />
          </Animated.View>
        </View>

        <Text style={styles.title}>SUMONIX AI</Text>
        <Text style={styles.subtitle}>SYLHETI AUTONOMOUS PERSONAL & ABO AGENT</Text>

        <View style={styles.progTrack}>
          <LinearGradient
            colors={['#F59E0B', '#34D399']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={[styles.progFill, { width: `${current[0]}%` }]}
          />
        </View>
        <Text style={styles.statusTxt}>{current[1]}</Text>

        <Pressable accessibilityRole="button" onPress={onFinish} style={({ pressed }) => [styles.skipBtn, pressed && { opacity: 0.8 }]}>
          <Text style={styles.skipTxt}>সরাসরি প্রবেশ →</Text>
        </Pressable>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  stage: { width: 142, height: 142, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  ring1: {
    position: 'absolute',
    width: 142,
    height: 142,
    borderRadius: 71,
    borderWidth: 2,
    borderColor: 'transparent',
    borderTopColor: '#34D399',
    borderRightColor: 'rgba(52, 211, 153, 0.35)',
  },
  ring2: {
    position: 'absolute',
    width: 114,
    height: 114,
    borderRadius: 57,
    borderWidth: 2,
    borderColor: 'transparent',
    borderBottomColor: '#FBBF24',
    borderLeftColor: 'rgba(251, 191, 36, 0.35)',
  },
  logoBox: {
    width: 78,
    height: 78,
    borderRadius: 24,
    backgroundColor: 'rgba(16, 185, 129, 0.20)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoImg: { width: 58, height: 58, borderRadius: 16 },
  title: { color: '#F8FAFC', fontSize: 24, fontFamily: fonts.displayExtraBold, letterSpacing: 1.4 },
  subtitle: { color: '#34D399', fontSize: 11, fontFamily: fonts.bold, letterSpacing: 0.9, marginTop: 3, textAlign: 'center' },
  progTrack: { width: 200, height: 4, borderRadius: 99, backgroundColor: 'rgba(148, 163, 184, 0.24)', overflow: 'hidden', marginTop: 18 },
  progFill: { height: '100%' },
  statusTxt: { color: '#CBD5E1', fontSize: 11.5, fontFamily: fonts.medium, marginTop: 9, textAlign: 'center' },
  skipBtn: {
    marginTop: 18,
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 27, 41, 0.68)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.24)',
  },
  skipTxt: { color: '#F8FAFC', fontSize: 12, fontFamily: fonts.bold },
});
