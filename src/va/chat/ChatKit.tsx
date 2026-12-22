// SUMONIX AI — the chat's own small building blocks (owner 2026-12-18: "চ্যাট ও ইনবক্স সম্পূর্ণ নতুন").
// Every button, chip, input and box on the chat screen comes from here, so the whole conversation
// looks like one designed thing in dark and light mode: frosted glass, emerald for "do it",
// gold for "the assistant prepared this", red only for "stop / failed". No flat grey pills, no
// drop shadows (the old look). Text never cuts: every label wraps or shrinks, never clips.
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text, AppTextInput as TextInput } from '../../ui/AppText';
import { AppIcon, type IconName } from '../../ui/AppIcon';
import { useNocturnePalette } from '../../ui/nocturne/NocturnePrimitives';
import { tapLight } from '../../ui/haptics';
import { fonts } from '../../theme';

export type PillTone = 'primary' | 'neutral' | 'gold' | 'danger' | 'soft';

/** Colours of the chat, in one place (dark + light). */
export function useChatColors() {
  const { dark, pal, ctx } = useNocturnePalette();
  return {
    dark,
    pal,
    ctx,
    /** incoming bubble */
    inGrad: [pal.glassCardStart, pal.glassCardEnd] as [string, string],
    inBorder: pal.glassBorder,
    /** my bubble */
    outGrad: (dark ? ['rgba(16, 185, 129, 0.30)', 'rgba(5, 150, 105, 0.22)'] : ['#D9F7EA', '#C4F0DC']) as [string, string],
    outBorder: ctx.emerald.border,
    /** a reply the assistant prepared, waiting for the owner */
    draftGrad: (dark ? ['rgba(245, 158, 11, 0.20)', 'rgba(14, 24, 38, 0.80)'] : ['#FFF6E0', '#FFFBEF']) as [string, string],
    draftBorder: ctx.gold.border,
    accent: dark ? ctx.emerald.hi : '#047857',
    gold: dark ? ctx.gold.hi : '#B45309',
    danger: dark ? ctx.danger.hi : '#DC2626',
    soft: dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.04)',
  };
}

/** A rounded action — the only button shape used inside the chat. */
export function Pill({
  label, icon, tone = 'neutral', onPress, disabled, loading, flex, accessibilityLabel, selected,
}: {
  label: string;
  icon?: IconName;
  tone?: PillTone;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  flex?: boolean;
  accessibilityLabel?: string;
  selected?: boolean;
}) {
  const k = useChatColors();
  const filled = tone === 'primary' || selected;
  const grad: [string, string] = filled
    ? ['#10B981', '#059669']
    : tone === 'gold' ? ['#F59E0B', '#D97706']
      : ['transparent', 'transparent'];
  const fg = filled ? '#FFFFFF' : tone === 'gold' ? '#1F1300' : tone === 'danger' ? k.danger : tone === 'soft' ? k.accent : k.pal.textPrimary;
  const bd = filled ? 'rgba(52, 211, 153, 0.55)' : tone === 'gold' ? 'rgba(251, 191, 36, 0.6)' : tone === 'danger' ? k.ctx.danger.border : tone === 'soft' ? k.ctx.emerald.border : k.pal.glassBorder;
  const bg = filled || tone === 'gold' ? 'transparent' : tone === 'soft' ? k.ctx.emerald.soft : tone === 'danger' ? k.ctx.danger.soft : k.soft;
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!off, selected: !!selected, busy: !!loading }}
      disabled={off}
      hitSlop={4}
      onPress={() => { tapLight(); onPress(); }}
      style={({ pressed }) => [flex && { flex: 1 }, { opacity: disabled ? 0.45 : 1 }, pressed && !off && { transform: [{ scale: 0.97 }] }]}
    >
      <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.pill, { borderColor: bd, backgroundColor: bg }]}>
        {loading ? <ActivityIndicator size="small" color={fg} /> : icon ? <AppIcon name={icon} size={16} color={fg} /> : null}
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[s.pillText, { color: fg }]}>{label}</Text>
      </LinearGradient>
    </Pressable>
  );
}

/** One choice out of several, laid out as wrapping chips (relation, who answers, tone…). */
export function Choices<T extends string>({
  options, value, labelOf, onChange, multi, scroll,
}: {
  options: readonly T[];
  value: T | readonly T[] | null | undefined;
  labelOf: (o: T) => string;
  onChange: (o: T) => void;
  multi?: boolean;
  scroll?: boolean;
}) {
  const k = useChatColors();
  const isOn = (o: T) => (Array.isArray(value) ? (value as readonly T[]).includes(o) : value === o);
  return (
    <View style={[s.choices, scroll && { flexWrap: 'nowrap' }]}>
      {options.map((o) => {
        const on = isOn(o);
        return (
          <Pressable
            key={o}
            accessibilityRole={multi ? 'checkbox' : 'radio'}
            accessibilityState={multi ? { checked: on } : { selected: on }}
            onPress={() => { tapLight(); onChange(o); }}
            style={({ pressed }) => [pressed && { opacity: 0.8 }]}
          >
            {on ? (
              <LinearGradient colors={['#10B981', '#059669']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.choice, { borderColor: 'rgba(52, 211, 153, 0.55)' }]}>
                <Text style={[s.choiceText, { color: '#FFFFFF' }]}>{multi ? '✓ ' : ''}{labelOf(o)}</Text>
              </LinearGradient>
            ) : (
              <View style={[s.choice, { borderColor: k.pal.glassBorder, backgroundColor: k.soft }]}>
                <Text style={[s.choiceText, { color: k.pal.textSecondary }]}>{labelOf(o)}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

/** A glass box with an optional icon + title row — the info sheet's sections. */
export function Section({
  title, icon, hint, tone, children, style, fold,
}: {
  title?: string;
  /** Folds the section: the title opens and closes it. 'open' starts open. */
  fold?: boolean | 'open';
  icon?: IconName;
  hint?: string;
  tone?: 'emerald' | 'gold' | 'danger' | 'ocean';
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const k = useChatColors();
  const t = tone ? k.ctx[tone] : null;
  const grad: [string, string] = t && k.dark ? [t.cardStart, t.cardEnd] : k.inGrad;
  const [open, setOpen] = useState(fold !== true);
  const shown = !fold || open;
  return (
    <LinearGradient colors={grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.section, { borderColor: t ? t.border : k.pal.glassBorder }, style]}>
      {title ? (
        <Pressable disabled={!fold} onPress={() => setOpen((v) => !v)} accessibilityRole={fold ? 'button' : undefined}
          accessibilityState={fold ? { expanded: open } : undefined} style={s.sectionHead}>
          {icon ? (
            <View style={[s.sectionIcon, { backgroundColor: t ? t.soft : k.ctx.emerald.soft, borderColor: t ? t.border : k.ctx.emerald.border }]}>
              <AppIcon name={icon} size={17} color={t ? (k.dark ? t.hi : t.base) : k.accent} />
            </View>
          ) : null}
          <Text style={[s.sectionTitle, { color: k.pal.textPrimary }, fold ? { flex: 1 } : null]}>{title}</Text>
          {fold ? <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={22} color={k.pal.textSecondary} /> : null}
        </Pressable>
      ) : null}
      {shown && hint ? <Text style={[s.hint, { color: k.pal.textSecondary }]}>{hint}</Text> : null}
      {shown ? children : null}
    </LinearGradient>
  );
}

/** The chat's text box (glass, one look for every field on the screen). */
export function GlassInput({
  value, onChangeText, placeholder, multiline, accessibilityLabel, autoFocus, secure, keyboardType, label,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  accessibilityLabel?: string;
  autoFocus?: boolean;
  /** Hidden while typing (passwords, secret keys). */
  secure?: boolean;
  keyboardType?: 'default' | 'phone-pad' | 'number-pad' | 'email-address' | 'url';
  /** Small title above the box. */
  label?: string;
}) {
  const k = useChatColors();
  const box = (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={k.pal.textMuted}
      multiline={multiline}
      autoFocus={autoFocus}
      secureTextEntry={secure}
      autoCapitalize={secure || keyboardType === 'url' || keyboardType === 'email-address' ? 'none' : undefined}
      autoCorrect={secure ? false : undefined}
      keyboardType={keyboardType}
      accessibilityLabel={accessibilityLabel ?? label ?? placeholder}
      style={[s.input, { color: k.pal.textPrimary, borderColor: k.pal.glassBorder, backgroundColor: k.pal.glassDeep }, multiline && { minHeight: 84, textAlignVertical: 'top' }]}
    />
  );
  if (!label) return box;
  return (
    <View style={{ gap: 5 }}>
      <Text style={[s.hint, { color: k.pal.textSecondary }]}>{label}</Text>
      {box}
    </View>
  );
}

/** A square tool tile with a one-word label (the ✨ helper row). */
export function ToolTile({
  icon, label, onPress, active, disabled, accessibilityLabel,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  active?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const k = useChatColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => { tapLight(); onPress(); }}
      style={({ pressed }) => [s.tile, { opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }]}
    >
      {active ? (
        <LinearGradient colors={['#10B981', '#059669']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.tileIcon, { borderColor: 'rgba(52, 211, 153, 0.55)' }]}>
          <AppIcon name={icon} size={21} color="#FFFFFF" />
        </LinearGradient>
      ) : (
        <View style={[s.tileIcon, { borderColor: k.ctx.emerald.border, backgroundColor: k.ctx.emerald.soft }]}>
          <AppIcon name={icon} size={21} color={k.accent} />
        </View>
      )}
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[s.tileText, { color: active ? k.accent : k.pal.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

/** Round icon button for the header / composer (48 dp touch target). */
export function RoundIcon({
  icon, onPress, accessibilityLabel, tone = 'plain', size = 44, disabled,
}: {
  icon: IconName;
  onPress: () => void;
  accessibilityLabel: string;
  tone?: 'plain' | 'primary' | 'soft' | 'danger';
  size?: number;
  disabled?: boolean;
}) {
  const k = useChatColors();
  const filled = tone === 'primary';
  const fg = filled ? '#FFFFFF' : tone === 'danger' ? k.danger : tone === 'soft' ? k.accent : k.pal.textPrimary;
  const inner = (
    <AppIcon name={icon} size={Math.round(size * 0.48)} color={fg} />
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={() => { tapLight(); onPress(); }}
      style={({ pressed }) => [{ opacity: disabled ? 0.45 : 1 }, pressed && !disabled && { transform: [{ scale: 0.93 }] }]}
    >
      {filled ? (
        <LinearGradient colors={['#10B981', '#059669']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.round, { width: size, height: size, borderRadius: size / 2, borderColor: 'rgba(52, 211, 153, 0.55)' }]}>{inner}</LinearGradient>
      ) : (
        <View style={[s.round, {
          width: size, height: size, borderRadius: size / 2,
          borderColor: tone === 'plain' ? 'transparent' : tone === 'danger' ? k.ctx.danger.border : k.ctx.emerald.border,
          backgroundColor: tone === 'plain' ? 'transparent' : tone === 'danger' ? k.ctx.danger.soft : k.ctx.emerald.soft,
        }]}>{inner}</View>
      )}
    </Pressable>
  );
}

/**
 * One setting of a person (owner 2026-12-22: "৩ ডটের এগুলো প্রফেশনালভাবে সাজান — পুরোনো UI বাদ"):
 * a single tidy row — icon · name · what is chosen now · arrow. Tapping opens the choices right under it;
 * the sheet keeps only one row open at a time, so it never turns into a long wall of cards and buttons.
 */
export function SheetRow({
  icon, title, value, open, onToggle, tone = 'emerald', children,
}: {
  icon: IconName;
  title: string;
  /** what is set now, shown under the title (wraps, never cut) */
  value?: string;
  open: boolean;
  onToggle: () => void;
  tone?: 'emerald' | 'gold' | 'danger' | 'ocean';
  children?: ReactNode;
}) {
  const k = useChatColors();
  const t = k.ctx[tone];
  return (
    <View style={[s.row, { borderColor: open ? t.border : k.pal.glassBorder, backgroundColor: open ? (k.dark ? 'rgba(255,255,255,0.045)' : '#FFFFFF') : k.soft }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={value ? `${title}: ${value}` : title}
        onPress={() => { tapLight(); onToggle(); }}
        style={({ pressed }) => [s.rowHead, pressed && { opacity: 0.75 }]}
      >
        <View style={[s.rowIcon, { backgroundColor: t.soft, borderColor: t.border }]}>
          <AppIcon name={icon} size={17} color={k.dark ? t.hi : t.base} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.rowTitle, { color: k.pal.textPrimary }]}>{title}</Text>
          {value ? <Text style={[s.rowValue, { color: k.pal.textSecondary }]}>{value}</Text> : null}
        </View>
        <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={k.pal.textMuted} />
      </Pressable>
      {open && children ? <View style={s.rowBody}>{children}</View> : null}
    </View>
  );
}

/** A titled group inside an open SheetRow — a heading and its content, without a second card frame. */
export function SubBlock({ title, children }: { title: string; children?: ReactNode }) {
  const k = useChatColors();
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 13.5, lineHeight: 19, fontFamily: fonts.bold, color: k.pal.textPrimary }}>{title}</Text>
      {children}
    </View>
  );
}

/** A small grey heading over a group of rows ("এই মানুষ", "উত্তর", "আরও"). */
export function SheetLabel({ children }: { children: string }) {
  const k = useChatColors();
  return <Text style={[s.sheetLabel, { color: k.pal.textMuted }]}>{children}</Text>;
}

const s = StyleSheet.create({
  row: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 58, paddingHorizontal: 12, paddingVertical: 9 },
  rowIcon: { width: 34, height: 34, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 14.5, lineHeight: 20, fontFamily: fonts.bold },
  rowValue: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium, marginTop: 1 },
  rowBody: { gap: 10, paddingHorizontal: 12, paddingBottom: 12, paddingTop: 2 },
  sheetLabel: { fontSize: 12, lineHeight: 16, fontFamily: fonts.bold, letterSpacing: 0.3, marginTop: 6, marginLeft: 4 },
  pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1 },
  pillText: { fontSize: 13, lineHeight: 18, fontFamily: fonts.bold, flexShrink: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  choice: { minHeight: 40, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  choiceText: { fontSize: 13, lineHeight: 18, fontFamily: fonts.semibold },
  section: { borderRadius: 18, borderWidth: 1, paddingVertical: 13, paddingHorizontal: 14, gap: 10 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sectionIcon: { width: 32, height: 32, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { flex: 1, fontSize: 14.5, lineHeight: 20, fontFamily: fonts.displayBold },
  hint: { fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium },
  input: { minHeight: 46, borderRadius: 14, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 10, fontSize: 14.5, lineHeight: 21, fontFamily: fonts.medium },
  tile: { alignItems: 'center', gap: 5, flex: 1, minWidth: 0 },
  tileIcon: { width: 46, height: 46, borderRadius: 15, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  tileText: { fontSize: 11.5, lineHeight: 15, fontFamily: fonts.bold },
  round: { alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
});
