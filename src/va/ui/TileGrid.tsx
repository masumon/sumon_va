// SUMONIX AI — icon tiles (owner 2026-12-18: "সব জায়গায় লেখা নয়, কিছু জায়গায় আইকন").
// A grid of square glass tiles: a big icon, a short name under it. The long explanation is still
// there for screen readers (accessibilityHint) — the eye sees only the icon and two words.
// Used by "More" and by each main page to open its helper pages.
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from '../../ui/AppText';
import { AppIcon, type IconName } from '../../ui/AppIcon';
import { useNocturnePalette } from '../../ui/nocturne/NocturnePrimitives';
import { tapLight } from '../../ui/haptics';
import { fonts } from '../../theme';

/** darker ink for light mode, so the icon stays readable on a white tile */
const LIGHT_INK = { emerald: '#047857', gold: '#B45309', ocean: '#0369A1', danger: '#DC2626' } as const;

export type Tile = {
  href?: string;
  onPress?: () => void;
  icon: IconName;
  label: string;
  hint?: string;
  tone?: 'emerald' | 'gold' | 'ocean' | 'danger';
  /** small red count in the corner (e.g. waiting items) */
  count?: number;
};

export function TileGrid({ tiles, columns = 4 }: { tiles: Tile[]; columns?: 3 | 4 }) {
  const { dark, pal, ctx } = useNocturnePalette();
  // Exact width from the real row width: percentages + gaps overflowed by 1dp on a 360dp phone and dropped the 4th tile.
  const [rowW, setRowW] = useState(0);
  const GAP = 8;
  const width = rowW > 0 ? Math.floor((rowW - GAP * (columns - 1)) / columns) : (columns === 3 ? '31%' : '23%');
  return (
    <View style={s.grid} onLayout={(e) => setRowW(e.nativeEvent.layout.width)}>
      {tiles.map((t) => {
        const tone = t.tone ?? 'emerald';
        const tok = ctx[tone];
        const fg = dark ? tok.hi : LIGHT_INK[tone];
        return (
          <Pressable
            key={t.href ?? t.label}
            accessibilityRole="button"
            accessibilityLabel={t.label}
            accessibilityHint={t.hint}
            onPress={() => { tapLight(); if (t.onPress) t.onPress(); else if (t.href) router.push(t.href as never); }}
            style={({ pressed }) => [{ width }, pressed && { transform: [{ scale: 0.95 }], opacity: 0.9 }]}
          >
            <LinearGradient colors={[pal.glassCardStart, pal.glassCardEnd]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.tile, { borderColor: pal.glassBorder }, !dark && s.tileLight]}>
              <View style={[s.icon, { backgroundColor: tok.soft, borderColor: tok.border }]}>
                <AppIcon name={t.icon} size={22} color={fg} />
                {t.count && t.count > 0 ? (
                  <View style={[s.pip, { borderColor: pal.bgCanvas1 }]}><Text style={s.pipText} maxFontSizeMultiplier={1}>{t.count > 99 ? '99+' : String(t.count)}</Text></View>
                ) : null}
              </View>
              <Text numberOfLines={2} style={[s.label, { color: pal.textPrimary }]} maxFontSizeMultiplier={1.25}>{t.label}</Text>
            </LinearGradient>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 16, borderWidth: 1, minHeight: 96 },
  tileLight: { shadowColor: '#0F172A', shadowOpacity: 0.05, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  icon: { width: 44, height: 44, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.semibold, textAlign: 'center' },
  pip: { position: 'absolute', top: -5, right: -7, minWidth: 19, height: 19, paddingHorizontal: 4, borderRadius: 10, backgroundColor: '#EF4444', borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  pipText: { color: '#FFFFFF', fontSize: 10.5, lineHeight: 13, fontFamily: fonts.bold },
});
