import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useKit } from '../ui/AppKit';
import { mediaRouteBn, type MediaRoute } from './onDevice';

/** ভয়েস/ছবি পাঠানোর আগে মালিক দেখে কোথায় যাচ্ছে — ফোনে নাকি ক্লাউডে (Phase 0)। */
export function MediaRouteNote({ kind, route }: { kind: 'voice' | 'photo'; route: MediaRoute }) {
  const { colors, bn } = useKit();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, backgroundColor: colors.surfaceMuted }}>
      <AppIcon name={route === 'on-phone' ? 'cellphone' : route === 'cloud-private-blocked' ? 'lock-outline' : 'cloud-outline'} size={14} color={colors.textMuted} />
      <Text style={{ flex: 1, fontSize: 11.5, color: colors.textMuted }}>{bn ? mediaRouteBn(route, kind) : route}</Text>
    </View>
  );
}
