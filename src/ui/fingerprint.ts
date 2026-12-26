import { AppState } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

/**
 * The phone's fingerprint/face box, asked safely.
 * Android silently ignores the request when the app is not on the screen and never answers it; the module then keeps
 * thinking "a box is open" and refuses every later request until the app is restarted (owner 2026-12-26: no box came
 * at all). So: ask only while the app is on the screen, and clear a stuck request first.
 */
export type FingerResult = 'ok' | 'no' | 'unavailable' | 'not_now';

let open = false;

export async function askFingerprint(promptMessage: string, cancelLabel: string): Promise<FingerResult> {
  if (open || AppState.currentState !== 'active') return 'not_now';
  open = true;
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return 'unavailable';
    await LocalAuthentication.cancelAuthenticate().catch(() => {});
    if (AppState.currentState !== 'active') return 'not_now';
    // `disableDeviceFallback: true` is load-bearing: without it, Android offers the phone's own screen-lock code inside
    // the box, which would open this app with a code that has nothing to do with the PIN the owner set for it.
    const res = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel, disableDeviceFallback: true });
    return res.success ? 'ok' : 'no';
  } catch {
    return 'no';
  } finally {
    open = false;
  }
}

/** Frees a box Android never answered (the app was left while it was opening), so the next request works. */
export function dropFingerprint(): void {
  if (open) void LocalAuthentication.cancelAuthenticate().catch(() => {});
}
