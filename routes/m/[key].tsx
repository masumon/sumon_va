import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppState } from '../../src/ui/AppSurface';
import { useKit } from '../../src/ui/AppKit';
import { ModuleScreen } from '../../src/va/ModuleScreen';
import { moduleByKey } from '../../src/va/modules';

/** /m/whatsapp-business, /m/whatsapp-personal, /m/messenger, /m/sms … — one screen, one module per route.
 *  The old /m/whatsapp opens the business page (see moduleByKey). */
export default function ModuleRoute() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const { bn, colors } = useKit();
  const insets = useSafeAreaInsets();
  const mod = moduleByKey(String(key));
  if (mod) return <ModuleScreen key={mod.key} mod={mod} />;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right, justifyContent: 'center' }}>
      <AppState
        icon="help-circle-outline"
        title={bn ? 'এই মাধ্যমটি পাওয়া যায়নি' : 'This way was not found'}
        description={bn ? 'মাধ্যমের তালিকা থেকে আবার বেছে নিন।' : 'Please choose again from the list.'}
        actionLabel={bn ? 'মাধ্যমের তালিকায় যান' : 'Go to ways and apps'}
        onAction={() => router.replace('/channels' as never)}
      />
    </View>
  );
}
