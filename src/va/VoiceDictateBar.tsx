import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts } from '../theme';

const BAR_WEIGHTS = [0.45, 0.78, 1.0, 0.68, 0.92, 0.62, 0.42] as const;

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

/**
 * Compact ChatGPT-style inline dictation bar shown right inside/above the composer while listening:
 * [ ● 0:04   |||ı|||   শুনছি… ]   [ ✕ ]  [ ✓ ]
 */
export function VoiceDictateBar({
  bn,
  level,
  elapsedSec,
  onStop,
  onCancel,
}: {
  bn: boolean;
  level: number;
  elapsedSec: number;
  onStop: () => void;
  onCancel: () => void;
}) {
  const { dark, pal, ctx } = useNocturnePalette();
  const clamped = Math.max(0.12, Math.min(1, level));
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        s.bar,
        {
          borderColor: ctx.emerald.border,
          backgroundColor: dark ? 'rgba(16, 185, 129, 0.12)' : '#ECFDF5',
        },
      ]}
    >
      <View style={s.left}>
        <View style={[s.dot, { backgroundColor: '#EF4444' }]} />
        <Text style={[s.timer, { color: pal.textPrimary }]}>{formatTimer(elapsedSec)}</Text>
        <View style={s.wave} accessible={false}>
          {BAR_WEIGHTS.map((w, i) => {
            const h = Math.max(4, Math.round(4 + clamped * 16 * w));
            return (
              <View
                key={i}
                style={[s.waveBar, { height: h, backgroundColor: dark ? ctx.emerald.hi : '#059669' }]}
              />
            );
          })}
        </View>
        <Text numberOfLines={1} style={[s.hint, { color: pal.textSecondary }]}>
          {bn ? 'বলুন, লেখা উঠছে…' : 'Listening…'}
        </Text>
      </View>

      <View style={s.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? 'বাতিল করুন' : 'Cancel dictation'}
          hitSlop={8}
          onPress={onCancel}
          style={({ pressed }) => [
            s.btn,
            { borderColor: pal.glassBorder, backgroundColor: pal.glass, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <AppIcon name="close" size={16} color={pal.textSecondary} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? 'শোনা বন্ধ করুন' : 'Stop listening'}
          hitSlop={8}
          onPress={onStop}
          style={({ pressed }) => [
            s.btn,
            { borderColor: ctx.emerald.border, backgroundColor: ctx.emerald.base, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <AppIcon name="check" size={16} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  left: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  dot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  timer: { fontSize: 12, lineHeight: 16, fontFamily: fonts.bold, minWidth: 32 },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 20 },
  waveBar: { width: 2.5, borderRadius: 2 },
  hint: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.semibold, flex: 1, minWidth: 0 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  btn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
