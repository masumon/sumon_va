import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type PropsWithChildren } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from './AppText';
import { soundNormal, success as soundSuccess, warn as soundWarn } from './haptics';
import Animated, { Easing, FadeInUp, FadeOutUp, ZoomIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon } from './AppIcon';
import { useAppPreferences } from '../app/AppPreferences';
import { isTechnicalMessage, logAppError } from '../services/error-log';
import { border, control, elevation, fonts, layout, opacity, spacing, typography } from '../theme';

type SnackbarTone = 'success' | 'info' | 'warning' | 'danger';
type SnackbarAction = { label: string; onPress: () => void };
type SnackbarState = { id: number; message: string; tone: SnackbarTone; action?: SnackbarAction; durationMs: number } | null;
type FeedbackContextValue = { showSnackbar: (message: string, tone?: SnackbarTone, action?: SnackbarAction) => void };
const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function AppFeedbackProvider({ children }: PropsWithChildren) {
  const [snackbar, setSnackbar] = useState<SnackbarState>(null);
  const sequence = useRef(0);
  const { language: feedbackLanguage } = useAppPreferences();
  const showSnackbar = useCallback((message: string, tone: SnackbarTone = 'info', action?: SnackbarAction) => {
    const bareError = feedbackLanguage === 'bn' && (tone === 'danger' || tone === 'warning') && !/[\u0980-\u09FF]/.test(message ?? '');
    const shown = isTechnicalMessage(message) || bareError
      ? logAppError('snackbar', new Error(message), feedbackLanguage === 'bn' ? 'কাজটি করা গেল না — আবার চেষ্টা করুন।' : 'That did not work — please try again.')
      : message;
    const durationMs = action ? 6500 : tone === 'danger' ? 4500 : 3000;
    sequence.current += 1;
    if (tone === 'success') soundSuccess();
    else if (tone === 'danger' || tone === 'warning') soundWarn();
    else soundNormal();
    setSnackbar({ id: sequence.current, message: shown, tone, action, durationMs });
  }, [feedbackLanguage]);

  useEffect(() => {
    if (!snackbar) return;
    const timeout = setTimeout(() => setSnackbar((cur) => (cur?.id === snackbar.id ? null : cur)), snackbar.durationMs);
    return () => clearTimeout(timeout);
  }, [snackbar]);

  const dismiss = useCallback(() => setSnackbar(null), []);
  const value = useMemo(() => ({ showSnackbar }), [showSnackbar]);
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {snackbar ? <AppSnackbar key={snackbar.id} {...snackbar} onDismiss={dismiss} /> : null}
    </FeedbackContext.Provider>
  );
}

export function useAppFeedback() {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error('useAppFeedback must be used inside AppFeedbackProvider');
  return value;
}

/** 1:1 Nocturne Countdown Toast (.toast + .toast-prog, lines 480–489 & 819–827 of sumonix-ai-app-final.html) */
export function AppSnackbar({
  message,
  tone,
  action,
  durationMs = 3000,
  onDismiss,
}: {
  message: string;
  tone: SnackbarTone;
  action?: SnackbarAction;
  durationMs?: number;
  onDismiss?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { reduceMotion } = useAppPreferences();
  const dotClr = tone === 'danger' ? '#F87171' : tone === 'warning' ? '#FBBF24' : tone === 'info' ? '#38BDF8' : '#34D399';
  const borderColor = tone === 'danger' ? 'rgba(248, 113, 113, 0.42)' : tone === 'warning' ? 'rgba(245, 158, 11, 0.42)' : 'rgba(16, 185, 129, 0.42)';

  const prog = useSharedValue(100);
  useEffect(() => {
    prog.value = reduceMotion ? 0 : withTiming(0, { duration: durationMs, easing: Easing.linear });
  }, [durationMs, prog, reduceMotion]);
  const barStyle = useAnimatedStyle(() => ({ width: `${prog.value}%` }));

  return (
    <Animated.View
      pointerEvents="box-none"
      accessibilityLiveRegion="polite"
      entering={reduceMotion ? undefined : FadeInUp.duration(180)}
      exiting={reduceMotion ? undefined : FadeOutUp.duration(160)}
      style={[styles.snackbarWrap, { top: insets.top + 62 }]}
    >
      <Pressable
        onPress={onDismiss}
        accessible
        accessibilityRole={tone === 'danger' ? 'alert' : 'text'}
        style={[styles.toast, { borderColor }]}
      >
        <View style={[styles.toastDot, { backgroundColor: dotClr }]} />
        <Text numberOfLines={3} style={styles.toastText}>{message}</Text>
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={() => { action.onPress(); onDismiss?.(); }}
            hitSlop={8}
            style={({ pressed }) => [styles.snackAction, pressed && styles.pressed]}
          >
            <Text style={[styles.snackActionText, { color: '#34D399' }]}>{action.label}</Text>
          </Pressable>
        ) : null}
        {!reduceMotion ? (
          <Animated.View style={[styles.toastProgWrap, barStyle]}>
            <LinearGradient colors={['#F59E0B', '#34D399']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />
          </Animated.View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

type DialogIconName = ComponentProps<typeof AppIcon>['name'];
type DialogTone = 'primary' | 'danger' | 'warning' | 'success';

export function AppConfirmDialog({
  visible,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger = false,
  icon,
  iconTone,
  confirmIcon,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  icon?: DialogIconName;
  iconTone?: DialogTone;
  confirmIcon?: DialogIconName;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { colors, reduceMotion } = useAppPreferences();
  const tone = iconTone ?? (danger ? 'danger' : 'primary');
  const toneColor = tone === 'danger' ? colors.danger : tone === 'warning' ? colors.warning : tone === 'success' ? colors.success : colors.primary;
  const accent = danger ? colors.danger : colors.primary;
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={[styles.backdropScroll, { backgroundColor: colors.overlay }]} contentContainerStyle={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={cancelLabel} onPress={onCancel} />
        <Animated.View entering={reduceMotion ? undefined : ZoomIn.duration(180)} style={styles.dialogWrap}>
          <View style={[styles.dialog, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            {icon ? (
              <View style={[styles.dialogIcon, { backgroundColor: toneColor + '1F', borderColor: toneColor + '3D' }]}>
                <AppIcon name={icon} size={control.iconSize + 8} color={toneColor} />
              </View>
            ) : null}
            <Text maxFontSizeMultiplier={1.6} style={[styles.dialogTitle, icon ? styles.dialogTitleCentered : null, { color: colors.textPrimary }]}>{title}</Text>
            {description ? <Text maxFontSizeMultiplier={1.6} style={[styles.dialogDescription, icon ? styles.dialogTitleCentered : null, { color: colors.textSecondary }]}>{description}</Text> : null}
            <View style={styles.dialogActions}>
              <Pressable accessibilityRole="button" onPress={onCancel} style={({ pressed }) => StyleSheet.flatten([styles.dialogButton, styles.dialogButtonGrow, { borderColor: colors.border, backgroundColor: colors.surfaceMuted }, pressed && styles.pressed])}>
                <Text maxFontSizeMultiplier={1.5} numberOfLines={2} style={[styles.dialogCancelText, { color: colors.textPrimary }]}>{cancelLabel}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={onConfirm} style={({ pressed }) => StyleSheet.flatten([styles.dialogButton, styles.dialogButtonGrow, styles.dialogConfirmRow, { backgroundColor: accent, borderColor: accent }, pressed && styles.pressed])}>
                {confirmIcon ? <AppIcon name={confirmIcon} size={control.iconSize - 2} color="#FFFFFF" /> : null}
                <Text maxFontSizeMultiplier={1.5} numberOfLines={2} style={[styles.dialogConfirmText, { color: '#FFFFFF' }]}>{confirmLabel}</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  snackbarWrap: { position: 'absolute', left: 12, right: 12, zIndex: 950, alignItems: 'center' },
  toast: {
    width: '100%',
    maxWidth: layout.snackbarMaxWidth,
    borderRadius: 13,
    borderWidth: 1,
    backgroundColor: 'rgba(9, 16, 28, 0.96)',
    paddingTop: 10,
    paddingBottom: 13,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    overflow: 'hidden',
    ...elevation.floating,
  },
  toastDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  toastText: { color: '#F8FAFC', fontSize: 12.2, lineHeight: 17, fontFamily: fonts.semibold, flex: 1 },
  toastProgWrap: { position: 'absolute', left: 0, bottom: 0, height: 2.5 },
  snackAction: { minHeight: 30, justifyContent: 'center', paddingHorizontal: 8 },
  snackActionText: { fontSize: 12, fontFamily: fonts.bold },
  dialogWrap: { width: '100%', maxWidth: layout.dialogMaxWidth },
  backdropScroll: { flex: 1 },
  backdrop: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  dialog: { width: '100%', maxWidth: layout.dialogMaxWidth, borderWidth: border.thin, borderRadius: 22, overflow: 'hidden', padding: spacing.lg, ...elevation.floating },
  dialogIcon: { alignSelf: 'center', width: 56, height: 56, borderRadius: 999, borderWidth: border.thin, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md },
  dialogTitle: { ...typography.dialogTitle },
  dialogTitleCentered: { textAlign: 'center' },
  dialogDescription: { ...typography.bodySmall, marginTop: spacing.sm },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.lg, flexWrap: 'wrap' },
  dialogButton: { minHeight: 42, minWidth: layout.minTouchTarget, borderWidth: border.thin, borderRadius: 12, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' },
  dialogButtonGrow: { flex: 1, flexBasis: 120 },
  dialogConfirmRow: { flexDirection: 'row', gap: spacing.xs },
  dialogCancelText: { fontFamily: fonts.bold, fontSize: 13 },
  dialogConfirmText: { fontFamily: fonts.bold, fontSize: 13 },
  pressed: { opacity: opacity.pressed },
});
