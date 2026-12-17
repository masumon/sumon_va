import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';
import { fonts } from '../theme';
import { mediaRouteText, type MediaRoute } from './onDevice';

/** ভয়েস/ছবি পাঠানোর আগে মালিক দেখে কোথায় যাচ্ছে — ফোনেই থাকবে, নাকি ইন্টারনেটে যাবে। */
export function MediaRouteNote({ kind, route }: { kind: 'voice' | 'photo'; route: MediaRoute }) {
  const { pal, bn } = useNocturnePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: pal.glassBorder }}>
      <AppIcon name={route === 'on-phone' ? 'cellphone' : route === 'cloud-private-blocked' ? 'lock-outline' : 'cloud-outline'} size={14} color={pal.textMuted} />
      <Text style={{ flex: 1, fontSize: 11.5, lineHeight: 17, fontFamily: fonts.medium, color: pal.textMuted }}>{mediaRouteText(route, kind, bn)}</Text>
    </View>
  );
}
