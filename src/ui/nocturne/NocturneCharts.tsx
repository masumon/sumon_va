import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Rect, Text as SvgText } from 'react-native-svg';
import { AppText as Text } from '../AppText';
import { useAppPreferences } from '../../app/AppPreferences';
import { fonts } from '../../theme';

/**
 * 1:1 SVG Chrono Circle Ring from sumonix-ai-app-final.html (svgCircleRing, r=26, C=163).
 */
export const SvgCircleRing = memo(function SvgCircleRing({
  pct,
  color = '#34D399',
  size = 68,
  label,
}: {
  pct: number;
  color?: string;
  size?: number;
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const off = Math.round(163 - (163 * clamped) / 100);
  return (
    <View style={[styles.ringWrap, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox="0 0 66 66">
        <Circle cx="33" cy="33" r="26" fill="none" stroke="rgba(148,163,184,0.22)" strokeWidth={5.5} />
        <G rotation={-90} origin="33, 33">
          <Circle
            cx="33"
            cy="33"
            r="26"
            fill="none"
            stroke={color}
            strokeWidth={5.5}
            strokeLinecap="round"
            strokeDasharray="163"
            strokeDashoffset={off}
          />
        </G>
      </Svg>
      <Text style={[styles.ringVal, { color }]} maxFontSizeMultiplier={1.1}>
        {label ?? `${clamped}%`}
      </Text>
    </View>
  );
});

/**
 * 1:1 SVG Multi-Segment Donut Chart from sumonix-ai-app-final.html (svgMultiDonut, r=30).
 */
export const SvgMultiDonut = memo(function SvgMultiDonut({
  segments,
  centerTop,
  centerSub,
  size = 92,
}: {
  segments: { val: number; color: string }[];
  centerTop: string;
  centerSub: string;
  size?: number;
}) {
  const { colors } = useAppPreferences();
  const sum = segments.reduce((s, x) => s + Math.max(0, x.val), 0);
  const C = 2 * Math.PI * 30;
  let offset = 0;
  return (
    <View style={[styles.ringWrap, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox="0 0 88 88">
        <Circle cx="44" cy="44" r="30" fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth={9} />
        {sum > 0 ? (
          <G rotation={-90} origin="44, 44">
            {segments.map((seg, i) => {
              const v = Math.max(0, seg.val);
              const len = (v / sum) * C;
              const curOff = offset;
              offset += len;
              if (len <= 0.1) return null;
              return (
                <Circle
                  key={i}
                  cx="44"
                  cy="44"
                  r="30"
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={9}
                  strokeDasharray={`${len.toFixed(1)} ${(C - len).toFixed(1)}`}
                  strokeDashoffset={-curOff}
                />
              );
            })}
          </G>
        ) : null}
      </Svg>
      <View style={styles.donutCenter} pointerEvents="none">
        <Text style={[styles.donutTop, { color: colors.textPrimary }]} maxFontSizeMultiplier={1.1}>
          {centerTop}
        </Text>
        <Text style={[styles.donutSub, { color: colors.textMuted }]} maxFontSizeMultiplier={1.1}>
          {centerSub}
        </Text>
      </View>
    </View>
  );
});

/**
 * 1:1 SVG Bar Chart from sumonix-ai-app-final.html (svgBarChart).
 */
export const SvgBarChart = memo(function SvgBarChart({
  items,
}: {
  items: { lbl: string; val: number; tag?: string; color: string }[];
}) {
  const { colors } = useAppPreferences();
  const max = Math.max(1, ...items.map((x) => x.val));
  const bw = 26;
  const gap = 16;
  const w = Math.max(120, items.length * (bw + gap) + 20);
  return (
    <View style={{ width: '100%' }}>
      <Svg width="100%" height={124} viewBox={`0 0 ${w} 118`}>
        {items.map((it, i) => {
          const h = it.val > 0 ? Math.max(10, Math.round((it.val / max) * 76)) : 4;
          const x = 14 + i * (bw + gap);
          const y = 92 - h;
          return (
            <G key={i}>
              <Rect x={x} y={y} width={bw} height={h} rx={7} fill={it.val > 0 ? it.color : 'rgba(148,163,184,0.22)'} />
              <SvgText
                x={x + bw / 2}
                y={y - 5}
                textAnchor="middle"
                fontSize={9.5}
                fontWeight="700"
                fill={colors.textSecondary}
              >
                {it.tag ?? String(it.val)}
              </SvgText>
              <SvgText
                x={x + bw / 2}
                y={109}
                textAnchor="middle"
                fontSize={10}
                fontWeight="600"
                fill={colors.textMuted}
              >
                {it.lbl}
              </SvgText>
            </G>
          );
        })}
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  ringWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  ringVal: { position: 'absolute', fontSize: 13, fontFamily: fonts.bold },
  donutCenter: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  donutTop: { fontSize: 13.5, lineHeight: 16, fontFamily: fonts.bold },
  donutSub: { fontSize: 10.5, lineHeight: 13, fontFamily: fonts.semibold },
});
