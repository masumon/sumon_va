import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { useAppPreferences } from '../app/AppPreferences';
import { NOCTURNE_DARK, NOCTURNE_LIGHT } from '../theme/nocturne';

const STARS = [
  { x: '18%', y: '14%', r: 1.8, gold: false },
  { x: '78%', y: '24%', r: 1.8, gold: true },
  { x: '12%', y: '48%', r: 1.5, gold: false },
  { x: '86%', y: '62%', r: 1.5, gold: true },
  { x: '28%', y: '78%', r: 1.8, gold: false },
  { x: '70%', y: '86%', r: 1.4, gold: true },
] as const;

/**
 * Living Ambient Nocturne Background (z:0) — 1:1 match to sumonix-ai-app-final.html.
 * Memoised single SVG layer so cheap phones (Snapdragon 695 class) render at 60fps.
 */
export const AppBackdrop = memo(function AppBackdrop() {
  const { themeMode } = useAppPreferences();
  const dark = themeMode !== 'light';
  const dim = themeMode === 'dim';
  const pal = dark ? NOCTURNE_DARK : NOCTURNE_LIGHT;

  if (dim) {
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: pal.bgOuter }]} />;
  }

  const orbScale = dark ? 1 : 0.45;
  const starOpacity = dark ? 0.55 : 0.18;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} accessible={false} importantForAccessibility="no-hide-descendants">
      <LinearGradient
        colors={[pal.bgCanvas1, pal.bgCanvas2, pal.bgCanvas3]}
        locations={[0, 0.52, 1]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="ntOrb1" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#10B981" stopOpacity={0.28 * orbScale} />
            <Stop offset="1" stopColor="#10B981" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="ntOrb2" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#F59E0B" stopOpacity={0.20 * orbScale} />
            <Stop offset="1" stopColor="#F59E0B" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="ntOrb3" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#0E7490" stopOpacity={0.24 * orbScale} />
            <Stop offset="1" stopColor="#0E7490" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="ntOrb4" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#10B981" stopOpacity={0.18 * orbScale} />
            <Stop offset="1" stopColor="#10B981" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx="10%" cy="6%" r="44%" fill="url(#ntOrb1)" />
        <Circle cx="94%" cy="28%" r="42%" fill="url(#ntOrb2)" />
        <Circle cx="8%" cy="76%" r="44%" fill="url(#ntOrb3)" />
        <Circle cx="90%" cy="94%" r="38%" fill="url(#ntOrb4)" />
        {STARS.map((s, i) => (
          <Circle
            key={i}
            cx={s.x}
            cy={s.y}
            r={s.r}
            fill={s.gold ? '#FBBF24' : '#34D399'}
            fillOpacity={starOpacity}
          />
        ))}
      </Svg>
    </View>
  );
});
