// The app's shared building blocks.
//
// Every module — tasks, memory, debt, and whatever comes next: health, income, study —
// builds its screens from these. That is the whole point: a new module should never have
// to decide what a card looks like, how a form ends, or how a chip behaves. Those
// decisions are made once, here, so the tenth module looks like it was written on the
// same day as the first.
//
// Nothing in this file knows about any module. No debt words, no task words, no routes.
// Anything a component needs to say comes in as a prop or from `common()`. If you find
// yourself wanting to import a module's copy here, the component belongs in that module.
//
// These grew out of the debt module's own kit, which is why the debt screens were the
// first to look finished. Moving them here is what makes that finish available to
// everything else.

import { SoftIcon } from '../va/SoftIcon';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text, AppTextInput as TextInput } from './AppText';
import { AppIcon, type IconName } from './AppIcon';
import { tapLight, tapSelect } from './haptics';
import { useAppPreferences } from '../app/AppPreferences';
import { common } from '../i18n/common';
import { border, control, icon, layout, radius, spacing, typography, type AccentRole, type ThemeAccents, type ThemeColors } from '../theme';
import type { DesignTokens } from '../theme/designs';

/**
 * Theme, shared styles and shared copy — memoised once per screen.
 *
 * `t` is the app-wide vocabulary (save, cancel, close, today…). A module that needs its
 * own words wraps this hook and adds them, rather than pushing them down into here.
 */
export function useKit() {
  const { colors, accents, language, timeFormat, design } = useAppPreferences();
  const bn = language === 'bn';
  const s = useMemo(() => makeKitStyles(colors, design), [colors, design]);
  const t = useMemo(() => common(language), [language]);
  return { colors, accents, language, bn, s, t, timeFormat, design };
}

export type KitStyles = ReturnType<typeof makeKitStyles>;

/**
 * The top of a screen: a back link, a title, an optional subtitle and an optional action.
 *
 * `backLabel` and `backTo` are props rather than constants because "back" means a
 * different place in every module — and a module added next year must be able to say so
 * without editing this file.
 */
export function ScreenHeader({
  title, subtitle, right, backLabel, backTo, onBack, hideBack,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  backLabel?: string;
  backTo?: string;
  /**
   * Replaces the navigation entirely. An editor passes its unsaved-changes gate here
   * (`() => guard.attemptLeave(() => router.dismissTo(...))`) — without it the arrow was
   * the one exit that skipped the "discard changes?" question hardware back and Cancel ask.
   */
  onBack?: () => void;
  /** A top-level screen (a tab) has nowhere to go back to, so it shows no back link. */
  hideBack?: boolean;
}) {
  const { s, t, colors } = useKit();
  return (
    <View style={s.headerWrap}>
      {hideBack ? null : <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel ?? t.back}
        // A label that names a place is a promise about where this lands. It used to call
        // the generic `router.back()` whenever there was any history at all, so arriving at
        // a screen from search, a deep link, a notification or the widget made the arrow
        // say "স্বাস্থ্য" and then go somewhere else entirely. `dismissTo` pops to that
        // route when it is already behind us and navigates there when it is not, so the
        // arrow goes where it says either way. Only an unlabelled header falls back to
        // plain history, which is the one case where no promise was made.
        onPress={() => {
          if (onBack) { onBack(); return; }
          if (backTo) { router.dismissTo(backTo as never); return; }
          if (router.canGoBack()) { router.back(); return; }
          router.replace('/' as never);
        }}
        style={({ pressed }) => StyleSheet.flatten([s.back, pressed && s.pressed])}
      >
        <AppIcon name="arrow-left" size={icon.md} color={colors.primary} />
        <Text numberOfLines={1} style={s.backText}>{backLabel ?? t.back}</Text>
      </Pressable>}
      <View style={s.headerRow}>
        <View style={s.grow}>
          <Text accessibilityRole="header" style={s.title}>{title}</Text>
          {subtitle ? <Text style={s.sub}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
    </View>
  );
}

/**
 * A selectable pill. The pill stays compact so a row of them reads as one control, while
 * the pressable around it is a full 48dp — the project's own `minTouchTarget`, which a
 * chip sized to its text quietly undercuts.
 */
export function Chip({
  label, active, onPress, disabled, icon: ic,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
  icon?: IconName;
}) {
  const { s, colors } = useKit();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => { tapLight(); onPress(); }}
      style={({ pressed }) => StyleSheet.flatten([s.chipHit, disabled && s.disabled, pressed && s.pressed])}
    >
      <View style={[s.chip, active && s.chipOn]}>
        {ic ? <AppIcon name={ic} size={icon.xs} color={active ? colors.onPrimary : colors.textSecondary} /> : null}
        <Text numberOfLines={1} style={[s.chipText, active && s.chipTextOn]}>{label}</Text>
      </View>
    </Pressable>
  );
}

/**
 * A round icon with a one-word label under it — for a screen's own tools (organize, send
 * all, select…), where a long text pill would crowd the row or run off the edge. The full
 * sentence still goes to `hint`: screen readers say it, and a long press shows it.
 */
export function IconAction({
  icon: ic, label, hint, onPress, active, tone = 'neutral', disabled, onHint,
}: {
  icon: IconName;
  label: string;
  hint: string;
  onPress: () => void;
  active?: boolean;
  tone?: 'neutral' | 'primary' | 'success';
  disabled?: boolean;
  /** Called on long press with `hint` — usually a snackbar. */
  onHint?: (hint: string) => void;
}) {
  const { colors } = useKit();
  const fg = active ? colors.onPrimary : tone === 'primary' ? colors.primary : tone === 'success' ? colors.success : colors.textPrimary;
  const bg = active ? colors.primary : tone === 'primary' ? colors.primaryTint : colors.surface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => { tapLight(); onPress(); }}
      onLongPress={onHint ? () => onHint(hint) : undefined}
      hitSlop={4}
      style={({ pressed }) => ({ alignItems: 'center', gap: 3, minWidth: 56, opacity: disabled ? 0.5 : pressed ? 0.7 : 1 })}
    >
      <View style={{ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: bg, borderWidth: 1, borderColor: active || tone === 'primary' ? colors.primary : colors.border }}>
        <AppIcon name={ic} size={22} color={fg} />
      </View>
      <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '700', color: active ? colors.primary : colors.textSecondary }}>{label}</Text>
    </Pressable>
  );
}

/**
 * A row of chips behaving as one choice. Tapping the active one clears it.
 *
 * `labelStyle` exists for one reason: a caller with its own `makeStyles` (most screens
 * outside the debt module) has its own `label` text style, not this file's `s.label` --
 * usually close, sometimes visibly not (bolder weight, different colour or spacing). A
 * first attempt at reusing this component in those screens skipped that check, converted
 * eight call sites, and only caught the mismatch by reading the two style objects side by
 * side afterward -- by then the wallet-picker's own label would have looked subtly
 * different from every other label on the same screen. Passing the caller's own label
 * style back in here is what lets this be reused there with no visual change at all;
 * omitting it keeps every existing caller (the debt module) exactly as it rendered before.
 */
export function ChipGroup<T extends string>({
  label, options, value, onChange, labelOf, hint, labelStyle,
}: {
  label?: string;
  options: readonly T[];
  value: T | null;
  onChange: (next: T | null) => void;
  labelOf: (key: T) => string;
  hint?: string;
  labelStyle?: StyleProp<TextStyle>;
}) {
  const { s } = useKit();
  return (
    <View>
      {label ? <Text style={[s.label, labelStyle]}>{label}</Text> : null}
      <View style={s.chipRow}>
        {options.map((o) => (
          <Chip key={o} label={labelOf(o)} active={value === o} onPress={() => onChange(value === o ? null : o)} />
        ))}
      </View>
      {hint ? <Text style={s.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

/** A labelled text input — the same shape on every form in the app. */
export function Field({
  label, value, onChangeText, placeholder, keyboardType, multiline, hint, autoFocus, secure, autofill,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric' | 'phone-pad';
  multiline?: boolean;
  hint?: string;
  autoFocus?: boolean;
  /** Hide what is typed (passwords). */
  secure?: boolean;
  /** Lets the phone's password manager (Google) offer saved logins: 'email' | 'password' | 'otp'. */
  autofill?: 'email' | 'password' | 'otp';
}) {
  const { s, colors } = useKit();
  const hints = autofill === 'email' ? { autoComplete: 'email' as const, textContentType: 'username' as const, importantForAutofill: 'yes' as const, autoCapitalize: 'none' as const, autoCorrect: false }
    : autofill === 'password' ? { autoComplete: 'current-password' as const, textContentType: 'password' as const, importantForAutofill: 'yes' as const, autoCapitalize: 'none' as const, autoCorrect: false }
    : autofill === 'otp' ? { autoComplete: 'one-time-code' as const, textContentType: 'oneTimeCode' as const, importantForAutofill: 'yes' as const } : {};
  return (
    <View>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        keyboardType={keyboardType}
        multiline={multiline}
        autoFocus={autoFocus}
        secureTextEntry={secure}
        {...hints}
        accessibilityLabel={label}
        style={multiline ? s.textarea : s.input}
      />
      {hint ? <Text style={s.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

/** The bottom bar a form ends with: cancel on the left, save on the right. */
export function FormBar({
  onCancel, onSave, saving, saveLabel, cancelLabel, disabled, danger,
}: {
  onCancel: () => void;
  onSave: () => void | Promise<unknown>;
  saving?: boolean;
  saveLabel?: string;
  cancelLabel?: string;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { s, t, colors } = useKit();
  // `saving` is React state, so two taps inside one frame both saw it false and both saved.
  // The ref flips synchronously on the first tap; it is released when the save settles
  // (a returned promise) or, for a plain handler, on the next frame.
  const busy = useRef(false);
  const press = () => {
    if (busy.current || saving || disabled) return;
    busy.current = true;
    let result: unknown;
    try { result = onSave(); } catch (e) { busy.current = false; throw e; }
    if (result && typeof (result as Promise<unknown>).finally === 'function') {
      (result as Promise<unknown>).finally(() => { busy.current = false; }).catch(() => undefined);
    } else {
      requestAnimationFrame(() => { busy.current = false; });
    }
  };
  return (
    <View style={s.formBar}>
      <Pressable
        accessibilityRole="button"
        onPress={onCancel}
        style={({ pressed }) => StyleSheet.flatten([s.secondary, pressed && s.pressed])}
      >
        <Text numberOfLines={1} style={s.secondaryText}>{cancelLabel ?? t.cancel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: !!saving, disabled: !!disabled }}
        disabled={disabled || saving}
        onPress={press}
        style={({ pressed }) => StyleSheet.flatten([
          s.primary, s.grow,
          danger ? { backgroundColor: colors.danger } : null,
          (disabled || saving) && s.disabled,
          pressed && s.pressed,
        ])}
      >
        {saving ? <ActivityIndicator color={colors.onPrimary} /> : (
          <>
            <AppIcon name="check" size={icon.sm} color={colors.onPrimary} />
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={s.primaryText}>{saveLabel ?? t.save}</Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

/** A 0-100 progress bar. `pct` is clamped, so callers can hand it raw percentages. */
export function Bar({ pct, tone }: { pct: number; tone: AccentRole }) {
  // `pct` is 0-100, not a fraction. Every screen written after the first four passed a
  // 0-1 fraction and drew a bar at roughly zero — correct-looking code, silently wrong
  // output. NaN is caught here too: it would otherwise become a negative width, which
  // React Native lays out as a stretched bar rather than as an error anyone would see.
  const safe = Number.isFinite(pct) ? pct : 0;
  const { s } = useKit();
  const width = `${Math.max(0, Math.min(100, Math.round(safe)))}%` as const;
  return (
    <View style={s.bar} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.max(0, Math.min(100, Math.round(safe))) }}>
      <View style={[s.barFill, { width, backgroundColor: tone.base }]} />
    </View>
  );
}

/** One label/value line — the workhorse of every summary screen. With `onPress` the whole line opens the matching page. */
export function Stat({ label, value, hint, tone, onPress }: { label: string; value: string; hint?: string; tone?: AccentRole; onPress?: () => void }) {
  const { s, colors } = useKit();
  const body = (
    <View style={s.statRow}>
      <View style={s.grow}>
        <Text style={s.statLabel}>{label}</Text>
        {hint ? <Text style={s.statHint}>{hint}</Text> : null}
      </View>
      <Text numberOfLines={1} style={[s.statValue, tone ? { color: tone.on } : null]}>{value}</Text>
      {onPress ? <AppIcon name="chevron-right" size={18} color={colors.textMuted} /> : null}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${value}`} onPress={() => { tapLight(); onPress(); }} style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}>
      {body}
    </Pressable>
  );
}

/** A titled box. With `onPress` the whole box opens the matching page (a small arrow shows it can be tapped). */
export function Card({ title, icon, children, style, onPress }: { title?: string; icon?: IconName; children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const { s, colors } = useKit();
  const chevron = onPress ? <AppIcon name="chevron-right" size={20} color={colors.textMuted} /> : null;
  const head = title && icon ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <SoftIcon name={icon} size={40} />
      <Text numberOfLines={2} style={[s.cardTitle, { flex: 1 }]}>{title}</Text>
      {chevron}
    </View>
  ) : title ? (
    onPress ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text numberOfLines={2} style={[s.cardTitle, { flex: 1 }]}>{title}</Text>
        {chevron}
      </View>
    ) : <Text numberOfLines={2} style={s.cardTitle}>{title}</Text>
  ) : null;
  if (!onPress) {
    return (
      <View style={[s.card, style]}>
        {head}
        {children}
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={() => { tapLight(); onPress(); }} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85 }]}>
      {head}
      {children}
      {!title ? <View style={{ position: 'absolute', top: 12, right: 12 }}>{chevron}</View> : null}
    </Pressable>
  );
}

/**
 * Nothing here yet — and what to do about it.
 *
 * An empty state that only says "nothing here" leaves the user to work out the next move
 * on a screen that has just told them it has nothing to offer. Where there is an obvious
 * next action, `action` puts it inside the same box, so the answer is where the question
 * was asked.
 */
export function EmptyNote({
  icon: ic, text, action, onAction,
}: {
  icon: IconName;
  text: string;
  /** The next thing to do, in the user's language. */
  action?: string;
  onAction?: () => void;
}) {
  const { s, colors } = useKit();
  return (
    <View style={s.emptyBox}>
      <AppIcon name={ic} size={28} color={colors.textMuted} />
      <Text style={s.emptyHint}>{text}</Text>
      {action && onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action}
          onPress={onAction}
          style={({ pressed }) => StyleSheet.flatten([s.emptyAction, pressed && s.pressed])}
        >
          <Text numberOfLines={1} style={s.emptyActionText}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// ── multi-value input ─────────────────────────────────────────────────────────

/** A stored multi-value field: comma-separated, so old single-value rows still read. */
export function splitMulti(value: string | null | undefined): string[] {
  if (!value) return [];
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}
export function joinMulti(values: string[]): string | null {
  const clean = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
  return clean.length ? clean.join(',') : null;
}

/**
 * Pick any number of options, and write your own.
 *
 * A predefined list is a shortcut, never a cage: no fixed set of reasons ever covers why
 * someone borrowed, what a symptom was, or what a study session was for. The custom entry
 * is a labelled row rather than a bare "+", because a bare "+" beside a list of choices
 * reads as decoration and gets ignored.
 */
export function MultiChipGroup({
  label, options, values, onChange, labelOf, hint, addLabel, addPlaceholder, otherKey,
}: {
  label?: string;
  options: readonly string[];
  values: string[];
  onChange: (next: string[]) => void;
  labelOf: (key: string) => string;
  hint?: string;
  addLabel?: string;
  addPlaceholder?: string;
  /** The "অন্যান্য" option: turning it on opens the write-your-own row, so "Other" always says what. */
  otherKey?: string;
}) {
  const { s, t, bn, colors } = useKit();
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  // The typed text goes into `values` as it is typed, not only on ✓. A form's Save reads
  // `values`, and Save tapped with the keyboard still up (no blur, no ✓) used to drop what
  // the user had just written for "অন্যান্য". `live` remembers which entry is the one being
  // typed, so each keystroke replaces it instead of adding another.
  const [live, setLive] = useState<string | null>(null);

  const custom = values.filter((v) => !options.includes(v) && v !== live);
  const toggle = useCallback((key: string) => {
    tapSelect();
    if (key === otherKey && !values.includes(key)) setAdding(true);
    onChange(values.includes(key) ? values.filter((v) => v !== key) : [...values, key]);
  }, [onChange, values, otherKey]);

  const typeDraft = (text: string) => {
    setDraft(text);
    const v = text.trim();
    const base = live !== null ? values.filter((x) => x !== live) : values;
    if (v && !base.includes(v)) { setLive(v); onChange([...base, v]); return; }
    setLive(null);
    if (base !== values) onChange(base);
  };

  const addCustom = () => {
    const v = draft.trim();
    if (!v) { setAdding(false); return; }
    tapSelect();
    if (live === null && !values.includes(v)) onChange([...values, v]);
    setLive(null);
    setDraft('');
    setAdding(false);
  };

  const openAdd = () => { tapLight(); setAdding(true); };
  const addText = addLabel ?? (bn ? 'নিজে লিখে দিন' : 'Write your own');

  return (
    <View>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <View style={s.chipRow}>
        {options.map((o) => (
          <Pressable
            key={o}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: values.includes(o) }}
            accessibilityLabel={labelOf(o)}
            onPress={() => toggle(o)}
            style={({ pressed }) => StyleSheet.flatten([s.chipHit, pressed && s.pressed])}
          >
            <View style={[s.chip, values.includes(o) && s.chipOn]}>
              {values.includes(o) ? <AppIcon name="check" size={icon.xs} color={colors.onPrimary} /> : null}
              <Text numberOfLines={1} style={[s.chipText, values.includes(o) && s.chipTextOn]}>{labelOf(o)}</Text>
            </View>
          </Pressable>
        ))}
        {custom.map((v) => (
          <Pressable
            key={v}
            accessibilityRole="button"
            accessibilityLabel={`${v} — ${t.remove}`}
            onPress={() => toggle(v)}
            style={({ pressed }) => StyleSheet.flatten([s.chipHit, pressed && s.pressed])}
          >
            <View style={[s.chip, s.chipOn]}>
              <Text numberOfLines={1} style={[s.chipText, s.chipTextOn]}>{v}</Text>
              <AppIcon name="close" size={icon.xs} color={colors.onPrimary} />
            </View>
          </Pressable>
        ))}
      </View>

      {adding ? (
        <View style={s.row}>
          <TextInput
            value={draft}
            onChangeText={typeDraft}
            autoFocus
            placeholder={addPlaceholder ?? addText}
            placeholderTextColor={colors.textMuted}
            onSubmitEditing={addCustom}
            returnKeyType="done"
            accessibilityLabel={addPlaceholder ?? addText}
            style={[s.input, s.grow]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.save}
            onPress={addCustom}
            style={({ pressed }) => StyleSheet.flatten([s.iconBtn, { backgroundColor: colors.primary }, pressed && s.pressed])}
          >
            <AppIcon name="check" size={icon.md} color={colors.onPrimary} />
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={addText}
          onPress={openAdd}
          style={({ pressed }) => StyleSheet.flatten([s.addRow, pressed && s.pressed])}
        >
          <AppIcon name="pencil-plus-outline" size={icon.sm} color={colors.primary} />
          <Text numberOfLines={1} style={s.addRowText}>{addText}</Text>
        </Pressable>
      )}

      {hint ? <Text style={s.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

/** A labelled on/off row — the gate in front of an optional section. */
export function ToggleRow({
  label, hint, value, onChange, icon: ic,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (next: boolean) => void;
  icon?: IconName;
}) {
  const { s, colors } = useKit();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      onPress={() => { tapSelect(); onChange(!value); }}
      style={({ pressed }) => StyleSheet.flatten([s.toggleRow, pressed && s.pressed])}
    >
      {ic ? (
        <View style={[s.avatar, { backgroundColor: value ? colors.primaryTint : colors.surfaceMuted }]}>
          <AppIcon name={ic} size={icon.md} color={value ? colors.primary : colors.textMuted} />
        </View>
      ) : null}
      <View style={s.grow}>
        <Text numberOfLines={3} style={s.listTitle}>{label}</Text>
        {hint ? <Text style={s.listMeta}>{hint}</Text> : null}
      </View>
      <View style={[s.track, { backgroundColor: value ? colors.primary : colors.borderStrong }]}>
        <View
          style={[
            s.knob,
            {
              // M021: knob is always the colour that sits ON the track (onPrimary),
              // never lime-on-lime — in dim mode the old lime knob on the light
              // lime track was ~1.1:1 and near-invisible.
              backgroundColor: value ? colors.onPrimary : colors.surface,
              borderWidth: 1,
              borderColor: colors.borderStrong,
            },
            value && s.knobOn,
          ]}
        />
      </View>
    </Pressable>
  );
}

/** Demo-style collapsible fold ("আরও বিস্তারিত দেখুন") so primary screens stay calm and short. */
export function MoreBox({
  title,
  hint,
  defaultOpen = false,
  children,
}: {
  title?: string;
  hint?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const { bn, colors, design } = useKit();
  const [open, setOpen] = useState(defaultOpen);
  const label = title || (bn ? 'আরও বিস্তারিত দেখুন' : 'Show more details');
  return (
    <View style={{ marginBottom: spacing.smd }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        onPress={() => { tapSelect(); setOpen((v) => !v); }}
        style={({ pressed }) => [
          {
            minHeight: 52,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
            paddingHorizontal: 18,
            paddingVertical: 12,
            borderRadius: design.radiusCard,
            borderWidth: border.thin,
            borderColor: design.cardBorder,
            backgroundColor: design.cardFill,
            ...(design.shadow ?? {}),
          },
          pressed && { opacity: 0.8 },
        ]}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: '800' }}>{label}</Text>
          {hint ? <Text style={{ color: colors.textMuted, fontSize: 12.5, marginTop: 2 }}>{hint}</Text> : null}
        </View>
        <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={22} color={colors.primary} />
      </Pressable>
      {open ? <View style={{ marginTop: spacing.sm, gap: spacing.xs }}>{children}</View> : null}
    </View>
  );
}

function makeKitStyles(colors: ThemeColors, design: DesignTokens) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xxl + spacing.xl },
    center: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
    headerWrap: { marginBottom: spacing.smd },
    headerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, marginTop: spacing.xs },
    back: { minHeight: layout.minTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: spacing.smd, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: border.thin, borderColor: colors.border, marginBottom: spacing.sm, ...(design.shadow ?? {}) },
    backText: { flexShrink: 1, color: colors.primary, ...typography.callout, fontWeight: '800' },
    title: { color: colors.textPrimary, fontSize: 23, lineHeight: 31, fontFamily: typography.title.fontFamily, fontWeight: '700' },
    sub: { color: colors.textMuted, fontSize: 13.5, lineHeight: 20, fontFamily: typography.caption.fontFamily, marginTop: 2 },
    grow: { flex: 1, minWidth: 0 },

    card: { borderWidth: border.thin, borderColor: design.cardBorder, borderRadius: design.radiusCard, backgroundColor: design.cardFill, padding: 18, marginBottom: spacing.smd, ...(design.shadow ?? {}) },
    cardTitle: { color: colors.textPrimary, ...typography.cardTitle, fontWeight: '800', marginBottom: spacing.sm },
    sectionTitle: { color: colors.textPrimary, fontSize: 17, lineHeight: 24, fontFamily: typography.cardTitle.fontFamily, fontWeight: '800', marginBottom: spacing.sm, marginTop: spacing.md },

    statRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
    statLabel: { color: colors.textSecondary, ...typography.bodySmall },
    statHint: { color: colors.textMuted, ...typography.caption, marginTop: 1 },
    statValue: { color: colors.textPrimary, ...typography.bodySmall, fontWeight: '800', fontFamily: typography.numeric.fontFamily },

    big: { color: colors.textPrimary, ...typography.display, fontWeight: '800', fontFamily: typography.numeric.fontFamily },
    bigLabel: { color: colors.textSecondary, ...typography.caption, marginTop: 2 },

    bar: { height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted, overflow: 'hidden', marginTop: spacing.xs },
    barFill: { height: '100%', borderRadius: radius.pill },

    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
    chipHit: { minHeight: layout.minTouchTarget, justifyContent: 'center', flexShrink: 0 },
    chip: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.mdPlus, justifyContent: 'center', borderRadius: design.radiusChip, borderWidth: border.thin, borderColor: colors.border, backgroundColor: colors.surface, ...(design.shadow ?? {}) },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary, ...(design.shadow ?? {}) },
    chipText: { flexShrink: 1, color: colors.textPrimary, fontSize: 14.5, lineHeight: 20, fontFamily: typography.callout.fontFamily, fontWeight: '700' },
    chipTextOn: { color: colors.onPrimary === '#FFFFFF' ? design.onDeep : colors.onPrimary },

    // The custom-entry affordance: a labelled row, not a chip pretending to be an option.
    addRow: { minHeight: layout.minTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
    addRowText: { flexShrink: 1, color: colors.primary, ...typography.caption, fontWeight: '800' },
    iconBtn: { width: control.inputHeight, height: control.inputHeight, borderRadius: design.radiusButton, alignItems: 'center', justifyContent: 'center' },

    fieldHint: { color: colors.textMuted, ...typography.caption, marginTop: spacing.xs },
    textarea: { minHeight: 96, borderWidth: 1.5, borderColor: colors.border, borderRadius: 18, backgroundColor: colors.surfaceMuted, color: colors.textPrimary, padding: spacing.md, ...typography.body, textAlignVertical: 'top' },
    formBar: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.smd, borderTopWidth: border.thin, borderTopColor: colors.border, backgroundColor: colors.surface },
    secondary: { minHeight: control.buttonHeight, paddingHorizontal: spacing.lg, borderRadius: design.radiusButton, borderWidth: border.thin, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
    secondaryText: { flexShrink: 1, color: colors.textSecondary, ...typography.callout, fontWeight: '800' },
    dangerBtn: { minHeight: control.buttonHeight, borderRadius: design.radiusButton, borderWidth: border.thin, borderColor: colors.danger, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
    dangerText: { flexShrink: 1, color: colors.danger, ...typography.callout, fontWeight: '800' },

    input: { minHeight: 54, borderWidth: 1.5, borderColor: colors.border, borderRadius: 18, backgroundColor: colors.surfaceMuted, color: colors.textPrimary, paddingHorizontal: spacing.md, ...typography.input },
    label: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontFamily: typography.callout.fontFamily, fontWeight: '700', marginBottom: spacing.xs, marginTop: spacing.smd },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },

    primary: { minHeight: control.buttonHeight, borderRadius: design.radiusButton, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
    primaryText: { flexShrink: 1, color: colors.onPrimary, ...typography.callout, fontWeight: '800' },
    ghost: { minHeight: control.buttonHeight, borderRadius: design.radiusButton, borderWidth: border.thin, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.md },
    ghostText: { flexShrink: 1, color: colors.primary, ...typography.callout, fontWeight: '800' },

    listRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.smd, borderWidth: border.thin, borderColor: design.cardBorder, borderRadius: 24, backgroundColor: design.cardFill, padding: 15, minHeight: 74, marginBottom: spacing.sm, ...(design.shadow ?? {}) },
    listTitle: { flexShrink: 1, color: colors.textPrimary, fontSize: 16, lineHeight: 22, fontFamily: typography.callout.fontFamily, fontWeight: '700' },
    listMeta: { color: colors.textMuted, fontSize: 13.5, lineHeight: 19, fontFamily: typography.caption.fontFamily, marginTop: 2 },
    listAmt: { color: colors.textPrimary, ...typography.bodySmall, fontWeight: '800', fontFamily: typography.numeric.fontFamily },

    badge: { borderWidth: border.thin, borderRadius: design.radiusChip, paddingHorizontal: spacing.sm, paddingVertical: 2 },
    badgeText: { ...typography.caption, fontWeight: '800' },

    avatar: { width: 46, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    toggleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: control.rowMinHeight, paddingVertical: spacing.xs },
    track: { width: 60, height: 34, borderRadius: radius.pill, padding: 4, justifyContent: 'center' },
    knob: { width: 26, height: 26, borderRadius: radius.pill },
    knobOn: { alignSelf: 'flex-end' },

    emptyBox: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl, paddingHorizontal: spacing.md, borderWidth: border.thin, borderColor: colors.border, borderRadius: design.radiusCard, backgroundColor: colors.surface, ...(design.shadow ?? {}) },
    emptyAction: { minHeight: layout.minTouchTarget, marginTop: spacing.sm, paddingHorizontal: spacing.lg, borderRadius: design.radiusButton, borderWidth: border.thin, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    emptyActionText: { color: colors.primary, ...typography.callout, fontWeight: '800', flexShrink: 1 },
    emptyHint: { color: colors.textMuted, fontSize: 14.5, lineHeight: 22, fontFamily: typography.caption.fontFamily, textAlign: 'center', paddingHorizontal: spacing.md },

    disabled: { opacity: 0.5 },
    pressed: { opacity: 0.78 },
  });
}

export type { ThemeAccents, ThemeColors, AccentRole, IconName };
