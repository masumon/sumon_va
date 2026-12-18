import { useEffect, useRef, useState } from 'react';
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
  [25, 'নিরাপদ সংযোগ তৈরি হচ্ছে…'],
  [55, 'WhatsApp Business ও বার্তা যুক্ত হচ্ছে…'],
  [84, 'ব্যক্তিগত ও ব্যবসার তথ্য আলাদা করা হলো…'],
  [100, 'SUMONIX AI প্রস্তুত'],
];

/**
 * Professional slow-motion Nocturne Splash Screen (based on sumonix-ai-app-final.html #splash-screen).
 * Smooth dual counter-rotating orbital rings, gentle logo float, animated progress bar, and graceful fade-out.
 */
export function Splash({ onFinish }: { onFinish: () => void }) {
  const reduce = useReducedMotion();
  const spin1 = useSharedValue(0);
  const spin2 = useSharedValue(0);
  const floatY = useSharedValue(0);
  const prog = useSharedValue(0);
  const fade = useSharedValue(1);
  const [stageIdx, setStageIdx] = useState(0);
  const finishedRef = useRef(false);

  const finishSmoothly = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (reduce) {
      onFinish();
      return;
    }
    fade.value = withTiming(0, { duration: 480, easing: Easing.out(Easing.cubic) });
    setTimeout(onFinish, 480);
  };

  useEffect(() => {
    if (!reduce) {
      spin1.value = withRepeat(withTiming(360, { duration: 4800, easing: Easing.linear }), -1, false);
      spin2.value = withRepeat(withTiming(-360, { duration: 6200, easing: Easing.linear }), -1, false);
      floatY.value = withRepeat(
        withSequence(
          withTiming(-5, { duration: 2200, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 2200, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
        false,
      );
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    const stepMs = reduce ? 350 : 780;
    STAGES.forEach((st, i) => {
      timers.push(setTimeout(() => {
        setStageIdx(i);
        prog.value = withTiming(st[0], { duration: reduce ? 200 : 650, easing: Easing.out(Easing.cubic) });
      }, 220 + i * stepMs));
    });

    const totalMs = reduce ? 1600 : 3700;
    timers.push(setTimeout(() => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      if (reduce) {
        onFinish();
      } else {
        fade.value = withTiming(0, { duration: 480, easing: Easing.out(Easing.cubic) });
        timers.push(setTimeout(onFinish, 480));
      }
    }, totalMs));

    return () => timers.forEach(clearTimeout);
  }, [fade, floatY, onFinish, prog, reduce, spin1, spin2]);

  const containerStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const ring1Style = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin1.value}deg` }] }));
  const ring2Style = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin2.value}deg` }] }));
  const logoStyle = useAnimatedStyle(() => ({ transform: [{ translateY: floatY.value }] }));
  const progStyle = useAnimatedStyle(() => ({ width: `${prog.value}%` }));

  const current = STAGES[stageIdx] ?? STAGES[0]!;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, containerStyle]} accessibilityRole="progressbar" accessibilityLabel="Loading SUMONIX AI">
      <LinearGradient colors={['#040810', '#091321', '#061818']} locations={[0, 0.55, 1]} style={styles.fill}>
        <View style={styles.stage}>
          <Animated.View style={[styles.ring1, ring1Style]} />
          <Animated.View style={[styles.ring2, ring2Style]} />
          <Animated.View style={[styles.logoBox, logoStyle]}>
            <Image source={LOGO} resizeMode="contain" fadeDuration={0} style={styles.logoImg} />
          </Animated.View>
        </View>

        <Text style={styles.title}>SUMONIX AI</Text>
        <Text style={styles.subtitle}>ব্যক্তিগত ও ব্যবসায়িক সহকারী · ABO ENTERPRISE</Text>

        <View style={styles.progTrack}>
          <Animated.View style={[styles.progFillWrap, progStyle]}>
            <LinearGradient
              colors={['#F59E0B', '#34D399']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.progFill}
            />
          </Animated.View>
        </View>
        <Text style={styles.statusTxt}>{current[1]}</Text>

        <Pressable accessibilityRole="button" onPress={finishSmoothly} style={({ pressed }) => [styles.skipBtn, pressed && { opacity: 0.8 }]}>
          <Text style={styles.skipTxt}>সরাসরি প্রবেশ →</Text>
        </Pressable>
      </LinearGradient>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  stage: { width: 152, height: 152, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  ring1: {
    position: 'absolute',
    width: 152,
    height: 152,
    borderRadius: 76,
    borderWidth: 2,
    borderColor: 'transparent',
    borderTopColor: '#34D399',
    borderRightColor: 'rgba(52, 211, 153, 0.35)',
  },
  ring2: {
    position: 'absolute',
    width: 122,
    height: 122,
    borderRadius: 61,
    borderWidth: 2,
    borderColor: 'transparent',
    borderBottomColor: '#FBBF24',
    borderLeftColor: 'rgba(251, 191, 36, 0.35)',
  },
  logoBox: {
    width: 84,
    height: 84,
    borderRadius: 26,
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.44)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoImg: { width: 62, height: 62, borderRadius: 18 },
  title: { color: '#F8FAFC', fontSize: 25, fontFamily: fonts.displayExtraBold, letterSpacing: 1.6 },
  subtitle: { color: '#34D399', fontSize: 11.5, fontFamily: fonts.bold, letterSpacing: 0.4, marginTop: 4, textAlign: 'center' },
  progTrack: { width: 220, height: 4, borderRadius: 99, backgroundColor: 'rgba(148, 163, 184, 0.22)', overflow: 'hidden', marginTop: 22 },
  progFillWrap: { height: '100%' },
  progFill: { width: '100%', height: '100%' },
  statusTxt: { color: '#CBD5E1', fontSize: 12, fontFamily: fonts.medium, marginTop: 10, textAlign: 'center' },
  skipBtn: {
    marginTop: 22,
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 27, 41, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.24)',
  },
  skipTxt: { color: '#F8FAFC', fontSize: 12, fontFamily: fonts.bold },
});
