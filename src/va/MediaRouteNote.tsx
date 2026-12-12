import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useKit } from '../ui/AppKit';
import { mediaRouteText, type MediaRoute } from './onDevice';

/** ভয়েস/ছবি পাঠানোর আগে মালিক দেখে কোথায় যাচ্ছে — ফোনেই থাকবে, নাকি ইন্টারনেটে যাবে। */
export function MediaRouteNote({ kind, route }: { kind: 'voice' | 'photo'; route: MediaRoute }) {
  const { colors, bn } = useKit();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 18, backgroundColor: colors.surface }}>
      <AppIcon name={route === 'on-phone' ? 'cellphone' : route === 'cloud-private-blocked' ? 'lock-outline' : 'cloud-outline'} size={14} color={colors.textMuted} />
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: colors.textMuted }}>{mediaRouteText(route, kind, bn)}</Text>
    </View>
  );
}
