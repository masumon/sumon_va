import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import type { IconName } from '../ui/AppKit';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { NOCTURNE_RADII } from '../theme/nocturne';
import { fonts, spacing } from '../theme';

/** The big card at the top of a screen — SUMONIX Nocturne hero bento (emerald glass, square icon tile). */
export function Hero({ icon, eyebrow, title, subtitle, right, children }: { icon?: IconName; eyebrow?: string; title: string; subtitle?: string; right?: ReactNode; children?: ReactNode; grad?: [string, string] }) {
  const { dark, pal, ctx } = useNocturnePalette();
  const e = ctx.emerald;
  const grad: [string, string] = dark ? [e.cardStart, e.cardEnd] : [pal.glassCardStart, pal.glassCardEnd];
  return (
    <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.card, { borderColor: e.border }]}>
      <View style={styles.top}>
        {icon ? <View style={[styles.icon, { backgroundColor: e.soft, borderColor: e.border }]}><AppIcon name={icon} size={22} color={e.hi} /></View> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          {eyebrow ? <Text style={[styles.eyebrow, { color: e.hi }]}>{eyebrow}</Text> : null}
          <Text numberOfLines={2} style={[styles.title, { color: pal.textPrimary }]}>{title}</Text>
          {subtitle ? <Text numberOfLines={3} style={[styles.sub, { color: pal.textSecondary }]}>{subtitle}</Text> : null}
        </View>
        {right ? <View style={{ flexShrink: 0, maxWidth: 96 }}>{right}</View> : null}
      </View>
      {children ? <View style={{ marginTop: spacing.smd }}>{children}</View> : null}
    </LinearGradient>
  );
}

/** A number inside a Hero ("12 waiting"). */
export function HeroStat({ value, label, onPress }: { value: string; label: string; onPress?: () => void }) {
  const { pal } = useNocturnePalette();
  const body = (
    <>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.statValue, { color: pal.textPrimary }]}>{value}</Text>
      <Text numberOfLines={2} style={[styles.statLabel, { color: pal.textMuted }]}>{label}</Text>
    </>
  );
  const box = [styles.stat, { backgroundColor: pal.glass, borderColor: pal.glassBorder }];
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} onPress={onPress} style={({ pressed }) => [...box, { opacity: pressed ? 0.7 : 1, minHeight: 48 }]}>{body}</Pressable>
    : <View style={box}>{body}</View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: NOCTURNE_RADII.hero, borderWidth: 1, padding: 15, overflow: 'hidden' },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.smd },
  icon: { width: 44, height: 44, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { fontSize: 11, lineHeight: 15, fontFamily: fonts.bold, marginBottom: 2 },
  title: { fontSize: 19, lineHeight: 26, fontFamily: fonts.displayBold },
  sub: { fontSize: 12.5, lineHeight: 19, marginTop: 4, fontFamily: fonts.regular },
  stat: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center' },
  statValue: { fontSize: 20, lineHeight: 26, fontFamily: fonts.displayBold, textAlign: 'center' },
  statLabel: { fontSize: 11, lineHeight: 15, textAlign: 'center', fontFamily: fonts.medium },
});
