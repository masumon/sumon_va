import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts } from '../theme';

/** A small glass pill. Tapping it shows or hides the longer help text, so dense pages stay clean. */
export function InfoHint({ text }: { text: string }) {
  const { bn, pal, ctx } = useNocturnePalette();
  const [open, setOpen] = useState(false);
  const label = bn ? 'বিস্তারিত জানুন' : 'More info';
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        style={({ pressed }) => ({
          alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6,
          minHeight: 34, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1,
          borderColor: ctx.ocean.border, backgroundColor: ctx.ocean.soft, opacity: pressed ? 0.85 : 1,
        })}>
        <AppIcon name={open ? 'information' : 'information-outline'} size={16} color={ctx.ocean.hi} />
        <Text style={{ fontSize: 11.5, fontFamily: fonts.bold, color: ctx.ocean.hi }}>{label}</Text>
        <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={15} color={ctx.ocean.hi} />
      </Pressable>
      {open ? (
        <View style={{ borderRadius: 14, padding: 12, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glass }}>
          <Text style={{ fontSize: 12.5, lineHeight: 20, color: pal.textSecondary }}>{text}</Text>
        </View>
      ) : null}
    </View>
  );
}
