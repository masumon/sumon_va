import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts } from '../theme';

/**
 * Compact inline info toggle. Tapping shows or hides the explanation below so cards stay uncluttered.
 * When `inline` is true, renders a minimal icon+label trigger suitable for aligning beside a section heading.
 */
export function InfoHint({ text, inline = false }: { text: string; inline?: boolean }) {
  const { bn, pal, ctx } = useNocturnePalette();
  const [open, setOpen] = useState(false);
  const label = bn ? 'বিস্তারিত' : 'Details';
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={bn ? 'বিস্তারিত জানুন' : 'More info'}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          minHeight: inline ? 28 : 30,
          paddingHorizontal: inline ? 6 : 9,
          paddingVertical: 3,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: open ? ctx.ocean.border : pal.glassBorder,
          backgroundColor: open ? ctx.ocean.soft : 'transparent',
          opacity: pressed ? 0.75 : 1,
        })}
      >
        <AppIcon name={open ? 'information' : 'information-outline'} size={15} color={open ? ctx.ocean.hi : pal.textMuted} />
        <Text style={{ fontSize: 11.5, lineHeight: 15, fontFamily: fonts.semibold, color: open ? ctx.ocean.hi : pal.textSecondary }}>{label}</Text>
        <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={14} color={open ? ctx.ocean.hi : pal.textMuted} />
      </Pressable>
      {open ? (
        <View style={{ borderRadius: 12, paddingVertical: 9, paddingHorizontal: 11, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glass }}>
          <Text style={{ fontSize: 12, lineHeight: 19, fontFamily: fonts.medium, color: pal.textSecondary }}>{text}</Text>
        </View>
      ) : null}
    </View>
  );
}
