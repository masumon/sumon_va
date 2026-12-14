import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type PropsWithChildren } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import Animated, { FadeInUp, FadeOutUp, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon } from './AppIcon';
import { useAppPreferences } from '../app/AppPreferences';
import { isTechnicalMessage, logAppError } from '../services/error-log';
import { border, control, elevation, layout, opacity, radius, spacing, typography } from '../theme';

type SnackbarTone = 'success' | 'info' | 'warning' | 'danger';
type SnackbarAction = { label: string; onPress: () => void };
type SnackbarState = { id: number; message: string; tone: SnackbarTone; action?: SnackbarAction } | null;
type FeedbackContextValue = { showSnackbar: (message: string, tone?: SnackbarTone, action?: SnackbarAction) => void };
const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function AppFeedbackProvider({ children }: PropsWithChildren) {
  const [snackbar, setSnackbar] = useState<SnackbarState>(null);
  const sequence = useRef(0);
  // Many screens pass a caught error's own text straight here; a native file error read
  // "No file exists at /data/user/…". That text goes to Diagnostics instead, and the person
  // gets a sentence. Anything the app wrote itself passes through untouched.
  const { language: feedbackLanguage } = useAppPreferences();
  const showSnackbar = useCallback((message: string, tone: SnackbarTone = 'info', action?: SnackbarAction) => {
    // An error/warning on a Bangla screen must be Bangla: an empty or all-English error text (a raw "Network request failed") gets a plain sentence.
    const bareError = feedbackLanguage === 'bn' && (tone === 'danger' || tone === 'warning') && !/[\u0980-\u09FF]/.test(message ?? '');
    const shown = isTechnicalMessage(message) || bareError
      ? logAppError('snackbar', new Error(message), feedbackLanguage === 'bn' ? 'কাজটি করা গেল না — আবার চেষ্টা করুন।' : 'That did not work — please try again.')
      : message;
    sequence.current += 1; setSnackbar({ id: sequence.current, message: shown, tone, action });
  }, [feedbackLanguage]);
  // M3 Snackbar guideline: 4–10s for non-technical readability; action snackbars linger longer (8s) so Undo can be tapped calmly.
  useEffect(() => { if (!snackbar) return; const timeout = setTimeout(() => setSnackbar(current => current?.id === snackbar.id ? null : current), snackbar.action ? 8000 : snackbar.tone === 'danger' ? 6000 : 4500); return () => clearTimeout(timeout); }, [snackbar]);
  const dismiss = useCallback(() => setSnackbar(null), []);
  const value = useMemo(() => ({ showSnackbar }), [showSnackbar]);
  return <FeedbackContext.Provider value={value}>{children}{snackbar ? <AppSnackbar key={snackbar.id} {...snackbar} onDismiss={dismiss} /> : null}</FeedbackContext.Provider>;
}
export function useAppFeedback() { const value = useContext(FeedbackContext); if (!value) throw new Error('useAppFeedback must be used inside AppFeedbackProvider'); return value; }
export function AppSnackbar({ message, tone, action, onDismiss }: { message: string; tone: SnackbarTone; action?: SnackbarAction; onDismiss?: () => void }) {
  const insets = useSafeAreaInsets();
  const { design, reduceMotion } = useAppPreferences();
  const icon = tone === 'success' ? 'check-circle-outline' : tone === 'warning' ? 'alert-outline' : tone === 'danger' ? 'alert-circle-outline' : 'information-outline';
  const color = tone === 'danger' ? '#FF9A9A' : tone === 'warning' ? '#F2C14E' : design.lime;
  return (
    // P1-12: the snackbar sits at the TOP, not the bottom. The chat composer footer is
    // ~200px tall (tools strip + input + two full-width buttons), so no bottom offset
    // clears it — a bottom snackbar always landed on the composer. Up here it never
    // covers the input, the mic or any footer button on any screen.
    // 2026-12-14 polish: a short drop from just above (it used to travel up the whole screen), a soft fade away, a tone stripe, and a tap closes it.
    <Animated.View pointerEvents="box-none" accessibilityLiveRegion="polite" entering={reduceMotion ? undefined : FadeInUp.duration(200)} exiting={reduceMotion ? undefined : FadeOutUp.duration(160)} style={[styles.snackbarWrap, { top: insets.top + spacing.sm }]}>
      <View style={styles.snackFull}>
        <Pressable onPress={onDismiss} accessible accessibilityRole={tone === 'danger' ? 'alert' : 'text'} accessibilityHint="চাপলে বন্ধ হবে" style={[styles.snackbar, { backgroundColor: design.deepGreen, borderColor: design.deepGreen }]}>
          <View style={[styles.snackStripe, { backgroundColor: color }]} />
          <AppIcon name={icon} size={control.iconSize} color={color} />
          <Text numberOfLines={3} style={[styles.snackbarText, { color: '#FFFFFF' }]}>{message}</Text>
          {action ? (
            <Pressable accessibilityRole="button" accessibilityLabel={action.label} onPress={() => { action.onPress(); onDismiss?.(); }} hitSlop={8} style={({ pressed }) => [styles.snackAction, pressed && styles.pressed]}>
              <Text style={[styles.snackActionText, { color: design.lime }]}>{action.label}</Text>
            </Pressable>
          ) : null}
        </Pressable>
      </View>
    </Animated.View>
  );
}
type DialogIconName = ComponentProps<typeof AppIcon>['name'];
type DialogTone = 'primary' | 'danger' | 'warning' | 'success';

export function AppConfirmDialog({ visible, title, description, confirmLabel, cancelLabel, danger = false, icon, iconTone, confirmIcon, onConfirm, onCancel }: { visible: boolean; title: string; description?: string; confirmLabel: string; cancelLabel: string; danger?: boolean; icon?: DialogIconName; iconTone?: DialogTone; confirmIcon?: DialogIconName; onConfirm: () => void; onCancel: () => void }) {
  const { colors, reduceMotion } = useAppPreferences();
  const tone = iconTone ?? (danger ? 'danger' : 'primary');
  const toneColor = tone === 'danger' ? colors.danger : tone === 'warning' ? colors.warning : tone === 'success' ? colors.success : colors.primary;
  const accent = danger ? colors.danger : colors.primary;
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      {/* Solid, opaque card — no BlurView. On several Android ROMs the blur silently
          no-ops and the sheet showed see-through. Modal's own fade carries the backdrop
          in and out; the card gets a small zoom for life. */}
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
              <Pressable accessibilityRole="button" onPress={onCancel} style={({ pressed }) => StyleSheet.flatten([styles.dialogButton, styles.dialogButtonGrow, { borderColor: colors.primary, backgroundColor: colors.surface }, pressed && styles.pressed])}>
                <Text maxFontSizeMultiplier={1.5} numberOfLines={2} style={[styles.dialogCancelText, { color: colors.primary }]}>{cancelLabel}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={onConfirm} style={({ pressed }) => StyleSheet.flatten([styles.dialogButton, styles.dialogButtonGrow, styles.dialogConfirmRow, { backgroundColor: accent, borderColor: accent }, pressed && styles.pressed])}>
                {confirmIcon ? <AppIcon name={confirmIcon} size={control.iconSize - 2} color={danger ? (colors.onPrimary === '#FFFFFF' ? '#FFFFFF' : '#3D0A0A') : colors.onPrimary} /> : null}
                <Text maxFontSizeMultiplier={1.5} numberOfLines={2} style={[styles.dialogConfirmText, { color: danger ? (colors.onPrimary === '#FFFFFF' ? '#FFFFFF' : '#3D0A0A') : colors.onPrimary }]}>{confirmLabel}</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </ScrollView>
    </Modal>
  );
}
const styles = StyleSheet.create({ snackbarWrap: { position: 'absolute', left: spacing.lg, right: spacing.lg, zIndex: layout.feedbackZIndex, alignItems: 'center' }, snackFull: { width: '100%', alignItems: 'center' }, dialogWrap: { width: '100%', maxWidth: layout.dialogMaxWidth }, snackbar: { width: '100%', maxWidth: layout.snackbarMaxWidth, minHeight: control.buttonHeight, borderWidth: border.thin, borderRadius: 22, overflow: 'hidden', paddingHorizontal: spacing.md, paddingVertical: spacing.smd, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, ...elevation.floating }, snackbarText: { ...typography.bodySmall, fontWeight: '700', flex: 1 }, snackStripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 }, snackAction: { minHeight: control.buttonHeight, justifyContent: 'center', paddingHorizontal: spacing.sm }, snackActionText: { ...typography.bodySmall, fontWeight: '800' }, backdropScroll: { flex: 1 }, backdrop: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg }, dialog: { width: '100%', maxWidth: layout.dialogMaxWidth, borderWidth: border.thin, borderRadius: 28, overflow: 'hidden', padding: spacing.lg, ...elevation.floating }, dialogIcon: { alignSelf: 'center', width: 64, height: 64, borderRadius: radius.pill, borderWidth: border.thin, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md }, dialogTitle: { ...typography.dialogTitle, fontWeight: '700' }, dialogTitleCentered: { textAlign: 'center' }, dialogDescription: { ...typography.bodySmall, marginTop: spacing.sm }, dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.lg, flexWrap: 'wrap' }, dialogButton: { minHeight: control.buttonHeight, minWidth: layout.minTouchTarget, borderWidth: border.thin, borderRadius: radius.pill, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' }, dialogButtonGrow: { flex: 1, flexBasis: 120 }, dialogConfirmRow: { flexDirection: 'row', gap: spacing.xs }, dialogCancelText: { fontWeight: '800' }, dialogConfirmText: { fontWeight: '800' }, pressed: { opacity: opacity.pressed } });
