import { View } from 'react-native';
import { AppIcon, type IconName } from '../ui/AppIcon';
import { useNocturnePalette } from '../ui/nocturne/NocturnePrimitives';

export type SoftTone = 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** SUMONIX Nocturne square icon tile (.sq-ic): soft context tint, thin context border, bright icon. */
export function SoftIcon({ name, tone = 'primary', size = 46, color }: { name: IconName; tone?: SoftTone; size?: number; color?: string }) {
  const { pal, ctx } = useNocturnePalette();
  const t = tone === 'warning' ? ctx.gold : tone === 'danger' ? ctx.danger : tone === 'info' || tone === 'accent' ? ctx.ocean : tone === 'neutral' ? null : ctx.emerald;
  const s = Math.min(size, 44);
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ width: s, height: s, borderRadius: Math.round(s * 0.3), borderWidth: 1, borderColor: t ? t.border : pal.glassBorder, backgroundColor: t ? t.soft : pal.glass, alignItems: 'center', justifyContent: 'center' }}>
      <AppIcon name={name} size={Math.round(s * 0.5)} color={color ?? (t ? t.hi : pal.textSecondary)} />
    </View>
  );
}
