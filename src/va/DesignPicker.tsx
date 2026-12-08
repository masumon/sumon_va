import { Pressable, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useAppPreferences } from '../app/AppPreferences';
import { DESIGN_INFO } from '../theme/designs';
import { spacing } from '../theme';

/** Settings → অ্যাপের রং: pick a look. Each one still follows the day / night mode chosen below it. */
export function DesignPicker() {
  const { colors, designId, setDesignTheme, language } = useAppPreferences();
  const bn = language === 'bn';
  return (
    <View style={{ gap: spacing.smd }} accessibilityRole="radiogroup">
      {DESIGN_INFO.map((d) => {
        const on = d.id === designId;
        return (
          <Pressable key={d.id} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${bn ? d.bn : d.en}. ${bn ? d.hintBn : d.hintEn}`}
            onPress={() => { if (!on) void setDesignTheme(d.id); }}
            style={({ pressed }) => ({
              flexDirection: 'row', alignItems: 'center', gap: spacing.smd, minHeight: 80, padding: spacing.md,
              borderRadius: 26, borderWidth: on ? 2 : 1, borderColor: on ? colors.primary : colors.border,
              backgroundColor: on ? colors.primaryTint : colors.surface, opacity: pressed ? 0.92 : 1,
            })}>
            <LinearGradient colors={[d.swatch[0], d.swatch[1]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
              style={{ width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: d.swatch[2], borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)' }} />
            </LinearGradient>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: colors.textPrimary, fontSize: 16.5, fontWeight: '800' }}>{bn ? d.bn : d.en}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{bn ? d.hintBn : d.hintEn}</Text>
              {on ? <Text style={{ color: colors.primary, fontSize: 12.5, fontWeight: '800' }}>{bn ? 'এখন এটাই চালু আছে' : 'In use now'}</Text> : null}
            </View>
            {on
              ? <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="check" size={19} color={colors.onPrimary} /></View>
              : <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: colors.borderStrong }} />}
          </Pressable>
        );
      })}
    </View>
  );
}
