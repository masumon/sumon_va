import { View } from 'react-native';
import { AppIcon, type IconName } from '../ui/AppIcon';
import { useAppPreferences } from '../app/AppPreferences';

export type SoftTone = 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** An outline icon inside a softly tinted rounded square. Colours come from the active theme only. */
export function SoftIcon({ name, tone = 'primary', size = 46, color }: { name: IconName; tone?: SoftTone; size?: number; color?: string }) {
  const { colors, accents } = useAppPreferences();
  // Pastel tile + deep icon, as in the demo. `color` (when a caller passes one) still wins for the icon.
  const tile = tone === 'success' ? accents.green : tone === 'warning' ? accents.orange : tone === 'danger' ? accents.red : tone === 'info' ? accents.blue : tone === 'accent' ? accents.purple : tone === 'neutral' ? null : accents.green;
  const fg = color ?? (tile ? tile.on : colors.textSecondary);
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.35), backgroundColor: tile ? tile.soft : colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
      <AppIcon name={name} size={Math.round(size * 0.55)} color={fg} />
    </View>
  );
}
