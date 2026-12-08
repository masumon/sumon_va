import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useAppPreferences } from '../app/AppPreferences';

/** A soft pill button. Tapping it shows or hides the longer help text, so dense pages stay clean. */
export function InfoHint({ text }: { text: string }) {
  const { colors, language } = useAppPreferences();
  const [open, setOpen] = useState(false);
  const label = language === 'bn' ? 'বিস্তারিত জানুন' : 'More info';
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        style={({ pressed }) => ({
          alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6,
          minHeight: 48, paddingHorizontal: 16, borderRadius: 999,
          backgroundColor: colors.primaryTint, opacity: pressed ? 0.85 : 1,
        })}>
        <AppIcon name={open ? 'information' : 'information-outline'} size={19} color={colors.primary} />
        <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.primary }}>{label}</Text>
        <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={17} color={colors.primary} />
      </Pressable>
      {open ? (
        <View style={{ borderRadius: 20, padding: 14, backgroundColor: colors.surfaceMuted }}>
          <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textSecondary }}>{text}</Text>
        </View>
      ) : null}
    </View>
  );
}
