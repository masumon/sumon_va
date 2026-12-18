import { memo, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text } from '../AppText';
import { useAppPreferences } from '../../app/AppPreferences';
import { fonts } from '../../theme';
import {
  CONTEXT_TOKENS,
  CONTEXT_TOKENS_LIGHT,
  HONEST_STATUS_META,
  NOCTURNE_DARK,
  NOCTURNE_LIGHT,
  NOCTURNE_RADII,
  type HonestStatus,
  type NocturneContext,
} from '../../theme/nocturne';
import { NocturneIcon, type NocturneIconName } from './NocturneIcons';
import { tapSelect } from '../haptics';

export function useNocturnePalette() {
  const { themeMode, language, reduceMotion } = useAppPreferences();
  const dark = themeMode !== 'light';
  const pal = dark ? NOCTURNE_DARK : NOCTURNE_LIGHT;
  const ctx = dark ? CONTEXT_TOKENS : CONTEXT_TOKENS_LIGHT;
  return { dark, bn: language === 'bn', reduceMotion, pal, ctx };
}

/** Frosted Glass Card (.card / .card-emerald / .card-gold / .card-ocean / .card-danger) */
export function GlassCard({
  tone = 'default',
  onPress,
  style,
  children,
  accessibilityLabel,
}: {
  tone?: 'default' | NocturneContext;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  accessibilityLabel?: string;
}) {
  const { dark, pal, ctx } = useNocturnePalette();
  const tok = tone === 'default' ? null : ctx[tone];
  const gradColors: [string, string] = tok
    ? [tok.cardStart, tok.cardEnd]
    : [pal.glassCardStart, pal.glassCardEnd];
  const borderColor = tok ? tok.border : pal.glassBorder;
  const lightLift = !dark ? { shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 } : null;

  const inner = (
    <LinearGradient
      colors={gradColors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.card, { borderColor }, lightLift, style]}
    >
      {children}
    </LinearGradient>
  );

  if (!onPress) return inner;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={() => { tapSelect(); onPress(); }}
      style={({ pressed }) => [pressed && styles.cardPressed]}
    >
      {inner}
    </Pressable>
  );
}

/** Hero Bento Card (.hero-bento) */
export function HeroBento({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const { dark, ctx } = useNocturnePalette();
  const colors: [string, string, string] = dark
    ? ['rgba(16, 185, 129, 0.20)', 'rgba(15, 25, 39, 0.84)', 'rgba(245, 158, 11, 0.18)']
    : ['rgba(16, 185, 129, 0.16)', 'rgba(255, 255, 255, 0.94)', 'rgba(245, 158, 11, 0.16)'];
  return (
    <LinearGradient
      colors={colors}
      locations={[0, 0.55, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.heroBento, { borderColor: ctx.emerald.border }, style]}
    >
      {children}
    </LinearGradient>
  );
}

/** 38px Square-Icon Box (.sq-ic) */
export const SquareIconBox = memo(function SquareIconBox({
  icon,
  tone = 'emerald',
  size = 38,
}: {
  icon: NocturneIconName;
  tone?: NocturneContext;
  size?: number;
}) {
  const { ctx } = useNocturnePalette();
  const t = ctx[tone];
  return (
    <View
      style={[
        styles.sqIc,
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.29),
          backgroundColor: t.soft,
          borderColor: t.border,
        },
      ]}
    >
      <NocturneIcon name={icon} size={Math.round(size * 0.48)} color={t.hi} />
    </View>
  );
});

/** Compact 38px Square-Icon Action Card (.action-card) */
export function SquareActionCard({
  tone,
  icon,
  eyebrow,
  title,
  onPress,
}: {
  tone: 'gold' | 'emerald' | 'ocean';
  icon: NocturneIconName;
  eyebrow: string;
  title: string;
  onPress: () => void;
}) {
  const { dark, pal, ctx } = useNocturnePalette();
  const t = ctx[tone];
  const grad: [string, string] = dark
    ? [t.cardStart, 'rgba(17, 27, 41, 0.72)']
    : [pal.glassCardStart, pal.glassCardEnd];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() => { tapSelect(); onPress(); }}
      style={({ pressed }) => [pressed && styles.cardPressed]}
    >
      <LinearGradient
        colors={grad}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.actionCard, { borderColor: t.border }]}
      >
        <SquareIconBox icon={icon} tone={tone} size={38} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.agEye, { color: t.hi }]} numberOfLines={1}>{eyebrow}</Text>
          <Text style={[styles.agTtl, { color: pal.textPrimary }]} numberOfLines={2}>{title}</Text>
        </View>
      </LinearGradient>
    </Pressable>
  );
}

/** Nocturne Glass Button (.btn) */
export function NocturneButton({
  label,
  icon,
  variant = 'primary',
  size = 'md',
  onPress,
  disabled,
  style,
}: {
  label: string;
  icon?: NocturneIconName;
  variant?: 'primary' | 'secondary' | 'gold' | 'ocean' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { dark, pal, ctx } = useNocturnePalette();
  const minHeight = size === 'sm' ? 34 : size === 'lg' ? 44 : 38;
  const padH = size === 'sm' ? 10 : size === 'lg' ? 16 : 13;
  const fontSize = size === 'sm' ? 11.8 : size === 'lg' ? 13.5 : 12.5;
  const rad = size === 'sm' ? 10 : size === 'lg' ? 13 : NOCTURNE_RADII.btn;

  const palette = (() => {
    if (variant === 'primary') {
      return {
        grad: (dark ? ['rgba(16, 185, 129, 0.34)', 'rgba(5, 150, 105, 0.56)'] : ['#10B981', '#059669']) as [string, string],
        text: '#ECFDF5',
        border: 'rgba(52, 211, 153, 0.54)',
      };
    }
    if (variant === 'gold') {
      return { grad: ['#F59E0B', '#D97706'] as [string, string], text: '#060B14', border: 'rgba(251, 191, 36, 0.55)' };
    }
    if (variant === 'ocean') {
      return {
        grad: [ctx.ocean.soft, ctx.ocean.soft] as [string, string],
        text: dark ? '#E0F2FE' : '#0369A1',
        border: ctx.ocean.border,
      };
    }
    if (variant === 'danger') {
      return { grad: [ctx.danger.soft, ctx.danger.soft] as [string, string], text: ctx.danger.base, border: ctx.danger.border };
    }
    if (variant === 'ghost') {
      return { grad: ['transparent', 'transparent'] as [string, string], text: pal.textSecondary, border: 'transparent' };
    }
    return { grad: [pal.glass, pal.glass] as [string, string], text: pal.textPrimary, border: pal.glassBorder };
  })();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={size === 'sm' ? 6 : undefined}
      onPress={() => { tapSelect(); onPress(); }}
      style={({ pressed }) => [disabled && { opacity: 0.45 }, pressed && !disabled && { transform: [{ scale: 0.97 }] }, style]}
    >
      <LinearGradient
        colors={palette.grad}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.btn, { minHeight, paddingHorizontal: padH, borderRadius: rad, borderColor: palette.border }]}
      >
        {icon ? <NocturneIcon name={icon} size={15} color={palette.text} /> : null}
        <Text style={[styles.btnText, { fontSize, color: palette.text }]} numberOfLines={1}>{label}</Text>
      </LinearGradient>
    </Pressable>
  );
}

/** 34x34 Header/Sheet Icon Button (.btn-icon) */
export function NocturneIconButton({
  icon,
  onPress,
  accessibilityLabel,
  color,
  borderColor,
  pipCount,
}: {
  icon: NocturneIconName;
  onPress: () => void;
  accessibilityLabel: string;
  color?: string;
  borderColor?: string;
  pipCount?: number;
}) {
  const { dark, pal } = useNocturnePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      onPress={() => { tapSelect(); onPress(); }}
      style={({ pressed }) => [
        styles.btnIcon,
        {
          backgroundColor: dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.75)',
          borderColor: borderColor ?? 'rgba(148, 163, 184, 0.18)',
        },
        pressed && { transform: [{ scale: 0.93 }] },
      ]}
    >
      <NocturneIcon name={icon} size={17} color={color ?? pal.textPrimary} />
      {pipCount && pipCount > 0 ? (
        <View style={[styles.notifPip, { borderColor: pal.bgCanvas1 }]}>
          <Text style={styles.notifPipText} maxFontSizeMultiplier={1}>
            {pipCount > 99 ? '99+' : String(pipCount)}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Context Pill Badge (.badge) */
export const ContextBadge = memo(function ContextBadge({
  label,
  tone = 'emerald',
}: {
  label: string;
  tone?: NocturneContext | 'muted';
}) {
  const { dark, pal, ctx } = useNocturnePalette();
  const cfg =
    tone === 'muted'
      ? { bg: 'rgba(148, 163, 184, 0.14)', fg: pal.textSecondary, bd: 'rgba(148, 163, 184, 0.25)' }
      : tone === 'ocean'
        ? { bg: dark ? ctx.ocean.soft : 'rgba(14, 116, 144, 0.12)', fg: dark ? '#BAE6FD' : '#0369A1', bd: ctx.ocean.border }
        : { bg: ctx[tone].soft, fg: dark ? ctx[tone].hi : ctx[tone].base, bd: ctx[tone].border };

  return (
    <View style={[styles.badge, { backgroundColor: cfg.bg, borderColor: cfg.bd }]}>
      <Text style={[styles.badgeText, { color: cfg.fg }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
        {label}
      </Text>
    </View>
  );
});

/** 6 Honest Statuses Badge (Completed | Awaiting Approval | Pending | Draft | Blocked | Failed) */
export const HonestStatusBadge = memo(function HonestStatusBadge({
  status,
  showEnglish = false,
}: {
  status: HonestStatus;
  showEnglish?: boolean;
}) {
  const { bn } = useNocturnePalette();
  const meta = HONEST_STATUS_META[status] ?? HONEST_STATUS_META.Pending;
  const prefix = status === 'Failed' ? '✕ ' : '● ';
  return <ContextBadge tone={meta.tone} label={prefix + (bn && !showEnglish ? meta.bn : meta.en)} />;
});

/** Top Nocturne Status Strip (.nocturne-strip) */
export function NocturneStrip({
  label,
  dotTone = 'emerald',
  progressPct,
}: {
  label: string;
  dotTone?: NocturneContext;
  progressPct: number;
}) {
  const { pal, ctx } = useNocturnePalette();
  const dotColor = ctx[dotTone].base;
  const pct = Math.max(8, Math.min(100, Math.round(progressPct)));
  return (
    <View style={styles.nocturneStrip}>
      <View style={[styles.statusCapsule, { backgroundColor: pal.glassDeep, borderColor: pal.glassBorder }]}>
        <View style={[styles.cDot, { backgroundColor: dotColor }]} />
        <Text style={[styles.capsuleText, { color: pal.textPrimary }]} numberOfLines={1}>{label}</Text>
      </View>
      <View style={styles.slimProg}>
        <LinearGradient
          colors={['#F59E0B', '#34D399']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ height: '100%', width: `${pct}%` }}
        />
      </View>
    </View>
  );
}

/** Glowing Center Divider (.glow-divider) */
export const GlowDivider = memo(function GlowDivider() {
  return (
    <LinearGradient
      colors={['transparent', '#10B981', 'transparent']}
      start={{ x: 0, y: 0.5 }}
      end={{ x: 1, y: 0.5 }}
      style={styles.glowDivider}
    />
  );
});

/** Orbital Pulse Shortcut Rail (.pulse-rail) */
export type PulseRailNode = {
  id: string;
  label: string;
  icon: NocturneIconName;
  grad: [string, string];
  fg: string;
  pip?: number;
  onPress: () => void;
};

export function PulseRail({ nodes }: { nodes: PulseRailNode[] }) {
  const { pal } = useNocturnePalette();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pulseRail}>
      {nodes.map((n) => (
        <Pressable
          key={n.id}
          accessibilityRole="button"
          accessibilityLabel={n.label}
          onPress={() => { tapSelect(); n.onPress(); }}
          style={({ pressed }) => [styles.pulseNode, pressed && { transform: [{ scale: 0.93 }] }]}
        >
          <LinearGradient colors={n.grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.pulseRing}>
            <View style={[styles.pulseIn, { backgroundColor: pal.glassDeep }]}>
              <NocturneIcon name={n.icon} size={20} color={n.fg} />
            </View>
            {n.pip && n.pip > 0 ? (
              <View style={[styles.pulsePip, { borderColor: pal.bgCanvas1 }]}>
                <Text style={styles.notifPipText} maxFontSizeMultiplier={1}>{n.pip > 99 ? '99+' : String(n.pip)}</Text>
              </View>
            ) : null}
          </LinearGradient>
          <Text style={[styles.pulseLbl, { color: pal.textSecondary }]} numberOfLines={2} maxFontSizeMultiplier={1.15}>
            {n.label}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Underline Tabs (.tabs / .tab-btn) */
export function NocturneTabs<T extends string>({
  items,
  value,
  onChange,
  accent = 'emerald',
}: {
  items: { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
  accent?: NocturneContext;
}) {
  const { pal, ctx } = useNocturnePalette();
  const activeColor = ctx[accent].hi;
  return (
    <View style={[styles.tabsWrap, { borderBottomColor: pal.glassBorder }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
        {items.map((it) => {
          const active = it.key === value;
          return (
            <Pressable
              key={it.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => { tapSelect(); onChange(it.key); }}
              style={[styles.tabBtn, active && { borderBottomColor: activeColor }]}
            >
              <Text style={[styles.tabText, { color: active ? activeColor : pal.textSecondary }]}>
                {it.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Horizontal Filter Chips (.chip-scroll / .chip) */
export function ChipScroll<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { key: T; label: string }[];
  value?: T;
  onChange: (key: T) => void;
}) {
  const { pal } = useNocturnePalette();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScroll}>
      {items.map((it) => {
        const active = value !== undefined && it.key === value;
        return (
          <Pressable
            key={it.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => { tapSelect(); onChange(it.key); }}
          >
            {active ? (
              <LinearGradient colors={['#10B981', '#059669']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.chip, { borderColor: 'rgba(52, 211, 153, 0.5)' }]}>
                <Text style={[styles.chipText, { color: '#FFFFFF' }]}>{it.label}</Text>
              </LinearGradient>
            ) : (
              <View style={[styles.chip, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
                <Text style={[styles.chipText, { color: pal.textSecondary }]}>{it.label}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Nocturne Toggle Switch (.switch) */
export function NocturneSwitch({
  value,
  onChange,
  disabled,
  accessibilityLabel,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      hitSlop={8}
      onPress={() => { tapSelect(); onChange(!value); }}
      style={[
        styles.swTrack,
        { backgroundColor: value ? '#10B981' : 'rgba(148, 163, 184, 0.32)' },
        disabled && { opacity: 0.45 },
      ]}
    >
      <View style={[styles.swThumb, value && { transform: [{ translateX: 18 }] }]} />
    </Pressable>
  );
}

/** Nocturne Initials Avatar (.avatar) */
export const NocturneAvatar = memo(function NocturneAvatar({
  initials,
  size = 38,
}: {
  initials: string;
  size?: number;
}) {
  return (
    <LinearGradient
      colors={['#0E3A4D', '#10B981']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.34),
        },
      ]}
    >
      <Text style={{ color: '#FFFFFF', fontFamily: fonts.bold, fontSize: Math.round(size * 0.34) }} maxFontSizeMultiplier={1.1}>
        {(initials || 'SU').slice(0, 2).toUpperCase()}
      </Text>
    </LinearGradient>
  );
});

/** Right-Swipe Task Row (.swipe-wrap / dx > 72px → toggle complete) */
export function SwipeTaskRow({
  done,
  revealLabel,
  onToggle,
  children,
}: {
  done: boolean;
  revealLabel: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { ctx } = useNocturnePalette();
  const tx = useSharedValue(0);
  const gesture = Gesture.Pan()
    .activeOffsetX(12)
    .failOffsetY([-14, 14])
    .onUpdate((e) => {
      tx.value = Math.max(0, Math.min(110, e.translationX));
    })
    .onEnd((e) => {
      if (e.translationX > 72) {
        tx.value = withTiming(0, { duration: 180 });
        runOnJS(onToggle)();
      } else {
        tx.value = withSpring(0, { damping: 18, stiffness: 200 });
      }
    });

  const cardStyle = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }] }));
  // The green word sits behind a see-through card: show it only while the card is pulled.
  const bgStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, tx.value / 40) }));

  return (
    <View style={[styles.swipeWrap, { borderColor: ctx.emerald.border }]}>
      <Animated.View style={[styles.swipeBg, bgStyle]} pointerEvents="none">
        <Text style={[styles.swipeBgText, { color: ctx.emerald.hi }]}>{revealLabel}</Text>
      </Animated.View>
      <GestureDetector gesture={gesture}>
        <Animated.View style={cardStyle}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

/** Android Heads-Up / Alert Notification Card (.and-notif) */
export function HeadsUpCard({
  tone,
  metaLeft,
  metaRight,
  title,
  body,
  actionLabel,
  onAction,
  secondLabel,
  onSecond,
  isPrivate,
  priorityBadge,
  read,
}: {
  tone: NocturneContext;
  metaLeft: string;
  metaRight?: string;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  secondLabel?: string;
  onSecond?: () => void;
  isPrivate?: boolean;
  priorityBadge?: string;
  read?: boolean;
}) {
  const { bn, dark, pal, ctx } = useNocturnePalette();
  const [expanded, setExpanded] = useState(false);
  const tok = ctx[tone];
  const isLong = body.length > 130;
  return (
    <LinearGradient
      colors={dark ? ['rgba(17, 27, 41, 0.94)', 'rgba(8, 15, 26, 0.97)'] : ['rgba(255,255,255,0.96)', 'rgba(244,249,252,0.94)']}
      style={[
        styles.andNotif,
        {
          borderColor: tok.border,
          borderLeftColor: tok.base,
          opacity: read ? 0.78 : 1,
        },
      ]}
    >
      <View style={styles.andNotifMeta}>
        <Text style={[styles.andNotifMetaText, { color: pal.textMuted }]} numberOfLines={1}>
          <Text style={{ color: tok.hi, fontFamily: fonts.bold }}>● </Text>
          {metaLeft}
        </Text>
        {metaRight ? <Text style={[styles.andNotifTime, { color: pal.textMuted }]}>{metaRight}</Text> : null}
      </View>
      <Text style={[styles.andNotifTitle, { color: pal.textPrimary }]}>{title}</Text>
      <Text numberOfLines={expanded ? undefined : 3} style={[styles.andNotifBody, { color: pal.textSecondary }]}>{body}</Text>
      {isLong ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={8}
          onPress={() => setExpanded((v) => !v)}
          style={{ alignSelf: 'flex-start', paddingVertical: 2 }}
        >
          <Text style={[styles.andNotifActText, { color: tok.hi }]}>
            {expanded ? (bn ? 'ছোট করে দেখুন ▴' : 'Show less ▴') : (bn ? 'পুরোটা পড়ুন ▾' : 'Read more ▾')}
          </Text>
        </Pressable>
      ) : null}
      <View style={[styles.andNotifActs, { borderTopColor: 'rgba(148, 163, 184, 0.14)' }]}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          {actionLabel && onAction ? (
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { tapSelect(); onAction(); }} style={styles.andNotifActBtn}>
              <Text style={[styles.andNotifActText, { color: tok.hi }]}>{actionLabel}</Text>
            </Pressable>
          ) : null}
          {secondLabel && onSecond ? (
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { tapSelect(); onSecond(); }} style={styles.andNotifActBtn}>
              <Text style={[styles.andNotifActText, { color: pal.textMuted }]}>{secondLabel}</Text>
            </Pressable>
          ) : null}
        </View>
        {isPrivate ? (
          <ContextBadge tone="ocean" label={bn ? 'গোপন (তালা-পর্দায় লুকানো)' : 'Private'} />
        ) : priorityBadge ? (
          <ContextBadge tone="muted" label={priorityBadge} />
        ) : null}
      </View>
    </LinearGradient>
  );
}

/** Nocturne Frosted Bottom Sheet (.sheet-backdrop / .sheet-box) */
export function NocturneSheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { pal } = useNocturnePalette();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close sheet" />
        <View style={[styles.sheetBox, { backgroundColor: pal.glassDeep, borderColor: pal.glassBorder, paddingBottom: Math.max(24, insets.bottom + 18) }]}>
          <View style={styles.sheetHandle} />
          <View style={[styles.sheetHeader, { borderBottomColor: pal.glassBorder }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.sheetTitle, { color: pal.textPrimary }]}>{title}</Text>
              {subtitle ? <Text style={[styles.sheetSub, { color: pal.textSecondary }]}>{subtitle}</Text> : null}
            </View>
            <NocturneIconButton icon="close" accessibilityLabel="Close" onPress={onClose} />
          </View>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ maxHeight: 480 }}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: NOCTURNE_RADII.card,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  cardPressed: { transform: [{ scale: 0.985 }] },
  heroBento: {
    borderRadius: NOCTURNE_RADII.hero,
    borderWidth: 1,
    padding: 15,
  },
  sqIc: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 13,
    borderRadius: NOCTURNE_RADII.act,
    borderWidth: 1,
  },
  agEye: { fontSize: 10.5, lineHeight: 14, fontFamily: fonts.bold },
  agTtl: { fontSize: 14, lineHeight: 19, fontFamily: fonts.displayBold, marginTop: 1 },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    paddingVertical: 7,
  },
  btnText: { fontFamily: fonts.bold },
  btnIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  notifPip: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    borderRadius: 99,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifPipText: { color: '#FFFFFF', fontSize: 10.5, lineHeight: 13, fontFamily: fonts.bold },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText: { fontSize: 10.5, lineHeight: 14, fontFamily: fonts.bold },
  nocturneStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 8,
  },
  statusCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 1,
  },
  cDot: { width: 7, height: 7, borderRadius: 99 },
  capsuleText: { fontSize: 11, lineHeight: 15, fontFamily: fonts.bold },
  slimProg: { width: 96, height: 4, borderRadius: 99, backgroundColor: 'rgba(148, 163, 184, 0.24)', overflow: 'hidden' },
  glowDivider: { height: 1.5, width: '46%', alignSelf: 'center', marginVertical: 10 },
  pulseRail: { gap: 10, paddingVertical: 4, paddingHorizontal: 2 },
  pulseNode: { alignItems: 'center', gap: 5, minWidth: 62, maxWidth: 70 },
  pulseRing: { width: 50, height: 50, borderRadius: 17, padding: 2, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  pulseIn: { width: '100%', height: '100%', borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  pulsePip: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 99,
    backgroundColor: '#EF4444',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseLbl: { fontSize: 11, lineHeight: 15, fontFamily: fonts.bold, textAlign: 'center' },
  tabsWrap: { borderBottomWidth: 1, marginBottom: 10 },
  tabBtn: { paddingVertical: 8, paddingHorizontal: 11, minHeight: 38, borderBottomWidth: 2, borderBottomColor: 'transparent', justifyContent: 'center' },
  tabText: { fontSize: 12, lineHeight: 16, fontFamily: fonts.bold },
  chipScroll: { gap: 6, paddingBottom: 4 },
  chip: { paddingVertical: 5, paddingHorizontal: 11, minHeight: 34, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold },
  swTrack: { width: 42, height: 24, borderRadius: 99, justifyContent: 'center', paddingHorizontal: 3 },
  swThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#FFFFFF' },
  avatar: { borderWidth: 1, borderColor: 'rgba(52, 211, 153, 0.35)', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  swipeWrap: { position: 'relative', borderRadius: 18, overflow: 'hidden', backgroundColor: 'rgba(16, 185, 129, 0.18)', borderWidth: 1 },
  swipeBg: { ...StyleSheet.absoluteFill, justifyContent: 'center', paddingLeft: 16 },
  swipeBgText: { fontSize: 12, fontFamily: fonts.bold, color: '#34D399' },
  andNotif: { borderRadius: 16, paddingVertical: 12, paddingHorizontal: 13, borderWidth: 1, borderLeftWidth: 3.5, gap: 6 },
  andNotifMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  andNotifMetaText: { fontSize: 11, lineHeight: 15, fontFamily: fonts.semibold, flexShrink: 1 },
  andNotifTime: { fontSize: 11, lineHeight: 15, fontFamily: fonts.medium, flexShrink: 0 },
  andNotifTitle: { fontSize: 14, lineHeight: 20, fontFamily: fonts.displayBold },
  andNotifBody: { fontSize: 12.5, lineHeight: 19.5, fontFamily: fonts.medium },
  andNotifActs: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingTop: 6, borderTopWidth: 1, marginTop: 2 },
  andNotifActBtn: { paddingVertical: 5, paddingHorizontal: 6, minHeight: 32, justifyContent: 'center' },
  andNotifActText: { fontSize: 12, fontFamily: fonts.bold },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(4, 8, 16, 0.64)', justifyContent: 'flex-end' },
  sheetBox: { width: '100%', maxHeight: '88%', borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, paddingTop: 10, paddingHorizontal: 16 },
  sheetHandle: { width: 44, height: 4, borderRadius: 99, backgroundColor: 'rgba(148, 163, 184, 0.45)', alignSelf: 'center', marginBottom: 12 },
  sheetHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 12, paddingBottom: 10, borderBottomWidth: 1 },
  sheetTitle: { fontSize: 15.5, lineHeight: 21, fontFamily: fonts.displayBold },
  sheetSub: { fontSize: 11, lineHeight: 15, fontFamily: fonts.medium, marginTop: 2 },
});
