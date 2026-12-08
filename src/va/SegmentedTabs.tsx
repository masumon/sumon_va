import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { tapSelect } from '../ui/haptics';
import { useKit } from '../ui/AppKit';
import { border, layout, spacing, typography } from '../theme';

export type TabItem<T extends string> = { key: T; label: string };

/** Shared segmented tab bar using theme tokens and 48dp touch targets across all screens. */
export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  const { colors, design } = useKit();
  return (
    <View style={[styles.row, { backgroundColor: colors.surfaceMuted, borderRadius: 999, borderColor: colors.border }]}>
      {items.map((item) => {
        const active = value === item.key;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (!active) {
                tapSelect();
                onChange(item.key);
              }
            }}
            style={({ pressed }) => [
              styles.tab,
              {
                borderRadius: 999,
                backgroundColor: active ? colors.primary : 'transparent',
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                typography.label,
                { color: active ? (colors.onPrimary === '#FFFFFF' ? design.onDeep : colors.onPrimary) : colors.textSecondary, textAlign: 'center', fontSize: 14 },
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.xs,
    borderWidth: border.thin,
  },
  tab: {
    flex: 1,
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
