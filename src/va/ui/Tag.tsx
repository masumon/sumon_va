import { StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { AppText as Text } from '../../ui/AppText';
import { fonts } from '../../theme';
import { useNocturnePalette } from '../../ui/nocturne/NocturnePrimitives';

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];
export type TagTone = 'emerald' | 'gold' | 'ocean' | 'danger';

/** ছোট রঙিন চিহ্ন (আইকন + এক-দুই শব্দ) — অবস্থা, মাপ, সংখ্যা দেখাতে। */
export function Tag({ icon, label, tone = 'emerald' }: { icon?: IconName; label: string; tone?: TagTone }) {
  const { ctx } = useNocturnePalette();
  const c = ctx[tone];
  return (
    <View style={[s.chip, { backgroundColor: c.soft, borderColor: c.border }]}>
      {icon ? <MaterialCommunityIcons name={icon} size={13} color={c.base} /> : null}
      <Text style={[s.text, { color: c.base }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, borderWidth: 1, alignSelf: 'flex-start' },
  text: { fontSize: 11.5, lineHeight: 16, fontFamily: fonts.bold },
});
