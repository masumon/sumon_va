import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { SoftIcon } from './SoftIcon';
import type { IconName } from '../ui/AppKit';
import { GlassCard, useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts, spacing, type AccentRole } from '../theme';

/** One number with a label and an icon. Dashboard tiles and report tiles share Nocturne Glass styling. */
export function StatTile({ label, value, icon, tone, onPress }: { label: string; value: string; icon: IconName; tone?: AccentRole; onPress?: () => void }) {
  const { pal, ctx } = useNocturnePalette();
  return (
    <View style={styles.cell}>
      <GlassCard
        accessibilityLabel={onPress ? `${label} ${value}` : undefined}
        onPress={onPress}
        style={[
          styles.tile,
          tone && { backgroundColor: tone.soft, borderColor: tone.border },
        ]}
      >
        <View style={styles.top}>
          <SoftIcon name={icon} size={40} color={tone ? tone.on : ctx.emerald.hi} />
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.value, { color: tone ? tone.on : pal.textPrimary }]}>{value}</Text>
        </View>
        <Text numberOfLines={2} style={[styles.label, { color: tone ? tone.on : pal.textSecondary }]}>{label}</Text>
      </GlassCard>
    </View>
  );
}

export function TileGrid({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{children}</View>;
}

const styles = StyleSheet.create({
  cell: { flexBasis: '47%', flexGrow: 1 },
  tile: { padding: 13, minHeight: 94, justifyContent: 'space-between', gap: 6 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  value: { fontSize: 22, lineHeight: 28, fontFamily: fonts.displayExtraBold, flex: 1, minWidth: 0, flexShrink: 1, textAlign: 'right' },
  label: { fontSize: 12.5, lineHeight: 17, fontFamily: fonts.bold },
});
