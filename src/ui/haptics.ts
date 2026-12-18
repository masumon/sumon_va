import * as Haptics from 'expo-haptics';
import { playSound } from '../../modules/va-bridge';

let soundOn = true;
export function setSoundEnabled(on: boolean): void { soundOn = on; }
export function isSoundEnabled(): boolean { return soundOn; }
const chime = (kind: Parameters<typeof playSound>[0]) => {
  if (soundOn || kind === 'urgent') playSound(kind);
};

// One tiny, always-safe surface for tactile + subtle audio feedback. Every call is fire-and-forget,
// swallows errors, and respects the phone's silent/vibrate mode (except urgent).
//   tapLight    — button press (light haptic + subtle click)
//   tapSelect   — tab / chip / switch change (selection haptic + soft click)
//   soundType   — subtle keypress tick while typing
//   soundSend   — clean send chime when a message is sent
//   soundNormal — gentle chime for normal/low-priority alerts
//   soundUrgent — distinct alert tone for urgent notifications
//   success     — item created or completed
//   warn        — destructive confirm or warning

export function tapLight(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  chime('tap');
}

export function tapSelect(): void {
  void Haptics.selectionAsync().catch(() => {});
  chime('tap');
}

export function soundType(): void {
  chime('type');
}

export function soundSend(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  chime('send');
}

export function soundNormal(): void {
  chime('normal');
}

export function soundUrgent(): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  chime('urgent');
}

export function success(): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  chime('success');
}

export function warn(): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  chime('warn');
}
