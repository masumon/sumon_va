import { memo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { useAppPreferences } from '../app/AppPreferences';
import { fonts } from '../theme';

const LOGO = require('../../assets/icon.png');

/** Preserved original app logo mark (`assets/icon.png`) paired with SUMONIX AI Nocturne Glass typography. */
export const BrandMark = memo(function BrandMark({
  size = 78,
  showName = true,
  light = false,
}: {
  size?: number;
  showName?: boolean;
  light?: boolean;
}) {
  const { colors, language, themeMode } = useAppPreferences();
  const bn = language === 'bn';
  const ink = light ? '#F8FAFC' : colors.textPrimary;
  const tagInk = light || themeMode !== 'light' ? '#34D399' : '#047857';
  return (
    <View style={styles.wrap}>
      <View
        style={[
          styles.logoFrame,
          {
            width: size,
            height: size,
            borderRadius: Math.round(size * 0.30),
          },
        ]}
      >
        <Image
          source={LOGO}
          resizeMode="contain"
          fadeDuration={0}
          style={{ width: Math.round(size * 0.78), height: Math.round(size * 0.78), borderRadius: Math.round(size * 0.22) }}
          accessibilityLabel="SUMONIX AI"
        />
      </View>
      {showName ? (
        <>
          <Text style={[styles.name, { color: ink }]}>SUMONIX AI</Text>
          <Text style={[styles.tag, { color: tagInk }]}>
            {bn ? 'পার্সোনাল মোবাইল ও ABO ENTERPRISE' : 'SYLHETI AUTONOMOUS PERSONAL & ABO AGENT'}
          </Text>
        </>
      ) : null}
    </View>
  );
});

export const PoweredBy = memo(function PoweredBy({ light = false }: { light?: boolean }) {
  const { colors, themeMode } = useAppPreferences();
  const ink = light ? 'rgba(248,250,252,0.72)' : colors.textMuted;
  const goldInk = light || themeMode !== 'light' ? '#FBBF24' : '#B45309';
  return (
    <Text style={[styles.powered, { color: ink }]}>
      Powered by <Text style={{ fontFamily: fonts.bold, color: goldInk }}>ABO ENTERPRISE</Text>
    </Text>
  );
});

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 8 },
  logoFrame: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.42)',
  },
  name: { fontSize: 22, fontFamily: fonts.displayExtraBold, letterSpacing: 1, textAlign: 'center', marginTop: 4 },
  tag: { fontSize: 11.5, fontFamily: fonts.bold, letterSpacing: 0.6, textAlign: 'center' },
  powered: { fontSize: 11.5, fontFamily: fonts.semibold, textAlign: 'center', letterSpacing: 0.4 },
});
