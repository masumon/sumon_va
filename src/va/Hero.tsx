import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import type { IconName } from '../ui/AppKit';
import { useAppPreferences } from '../app/AppPreferences';
import { spacing } from '../theme';

/** The big card at the top of a screen: an icon, a headline, a line of context, and room for chips or numbers. One look for every screen. */
export function Hero({ icon, eyebrow, title, subtitle, right, children, grad: gradOverride }: { icon?: IconName; eyebrow?: string; title: string; subtitle?: string; right?: ReactNode; children?: ReactNode; grad?: [string, string] }) {
  const { themeMode, design } = useAppPreferences();
  // Each design theme has its own gradient; low light uses a warm near-black so nothing glares in a dark room.
  const grad: [string, string] = gradOverride && themeMode !== 'dim' ? gradOverride : design.heroGrad;
  const ink = '#FFFFFF';
  const soft = '#D7ECDD';
  return (
    <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.card, { borderRadius: design.radiusHero }, design.heroShadow ?? undefined]}>
      <View style={styles.top}>
        {icon ? <View style={[styles.icon, { backgroundColor: design.lime }]}><AppIcon name={icon} size={26} color={design.limeInk} /></View> : null}
        <View style={{ flex: 1 }}>
          {eyebrow ? <Text style={[styles.eyebrow, { color: design.lime }]}>{eyebrow}</Text> : null}
          <Text numberOfLines={2} style={[styles.title, { color: ink }]}>{title}</Text>
          {subtitle ? <Text numberOfLines={3} style={[styles.sub, { color: soft }]}>{subtitle}</Text> : null}
        </View>
        {right ? <View style={{ flexShrink: 0, maxWidth: 96 }}>{right}</View> : null}
      </View>
      {children ? <View style={{ marginTop: spacing.smd }}>{children}</View> : null}
    </LinearGradient>
  );
}

/** A number inside a Hero ("12 waiting"). */
export function HeroStat({ value, label, onPress }: { value: string; label: string; onPress?: () => void }) {
  const ink = '#FFFFFF';
  const body = (
    <>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.statValue, { color: ink }]}>{value}</Text>
      <Text numberOfLines={2} style={[styles.statLabel, { color: '#CFE5D8', lineHeight: 17 }]}>{label}</Text>
    </>
  );
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} onPress={onPress} style={({ pressed }) => [styles.stat, { opacity: pressed ? 0.7 : 1, minHeight: 48 }]}>{body}</Pressable>
    : <View style={styles.stat}>{body}</View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 32, padding: 22, overflow: 'hidden' },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.smd },
  icon: { width: 52, height: 52, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { fontSize: 12.5, fontWeight: '800', marginBottom: 4 },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '800' },
  sub: { fontSize: 14.5, lineHeight: 23, marginTop: 5 },
  stat: { flex: 1, minWidth: 0, backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', borderRadius: 20, paddingVertical: 12, paddingHorizontal: 8, alignItems: 'center' },
  statValue: { fontSize: 24, fontWeight: '800', textAlign: 'center' },
  statLabel: { fontSize: 12.5, textAlign: 'center' },
});
