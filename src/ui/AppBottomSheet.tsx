import React from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon } from './AppIcon';
import { AppText as Text } from './AppText';
import { useKit } from './AppKit';

type AppBottomSheetProps = {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
};

/** Lightweight 60fps Android-native modal bottom sheet (~50-62% height) with backdrop tap & hardware back support. */
export function AppBottomSheet({ visible, onClose, title, subtitle, children }: AppBottomSheetProps) {
  const { colors, bn } = useKit();
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={bn ? 'বন্ধ করুন' : 'Close'}
        onPress={onClose}
        style={{
          flex: 1,
          backgroundColor: 'rgba(5, 35, 27, 0.52)',
          justifyContent: 'flex-end',
        }}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            maxHeight: '86%',
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderColor: colors.border,
            paddingHorizontal: 18,
            paddingTop: 10,
            paddingBottom: Math.max(18, insets.bottom + 14),
            gap: 10,
          }}
        >
          <View style={{ alignItems: 'center', paddingBottom: 2 }}>
            <View style={{ width: 42, height: 4, borderRadius: 2, backgroundColor: colors.border }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: colors.textPrimary }}>{title}</Text>
              {subtitle ? (
                <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textMuted, marginTop: 4 }}>{subtitle}</Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? 'বন্ধ করুন' : 'Close sheet'}
              onPress={onClose}
              hitSlop={10}
              style={{
                width: 48,
                height: 48,
                borderRadius: 16,
                backgroundColor: colors.surfaceMuted,
                borderWidth: 1,
                borderColor: colors.border,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AppIcon name="close" size={22} color={colors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 10, paddingBottom: 6 }}
          >
            {children}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
