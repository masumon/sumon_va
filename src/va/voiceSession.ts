/**
 * One-tap voice session guard (pure logic, unit-tested).
 *
 * Tapping "কথা বলুন" is the owner's consent for ONE automatic listen when the
 * voice screen opens — no second mic tap for the first turn. After that first
 * listen (heard, missed, or skipped because the assistant was busy), every
 * further turn is push-to-talk again: the guard only re-arms after the screen
 * has actually been hidden, so re-renders, effect re-runs, a failed listen, or
 * a finished answer can never restart the mic on their own.
 */

export type VoiceAutoListenGuard = {
  /** Was the screen visible at the last decision? */
  wasVisible: boolean;
  /** Has this visible session already used (or forfeited) its one auto-listen? */
  consumed: boolean;
};

export function createVoiceAutoListenGuard(): VoiceAutoListenGuard {
  return { wasVisible: false, consumed: false };
}

/**
 * Decide for one visibility observation. Mutates the guard (it lives in a ref)
 * and returns true exactly once per hidden → visible transition, and only when
 * the assistant is idle at that moment. If it is not idle (still thinking or
 * speaking from before), the one auto-listen is forfeited rather than firing
 * later mid-conversation without a tap.
 */
export function consumeVoiceAutoListen(
  guard: VoiceAutoListenGuard,
  visible: boolean,
  state: 'idle' | 'listening' | 'thinking' | 'speaking',
): boolean {
  if (!visible) {
    guard.wasVisible = false;
    guard.consumed = false;
    return false;
  }
  const isNewSession = !guard.wasVisible;
  guard.wasVisible = true;
  if (!isNewSession || guard.consumed) return false;
  guard.consumed = true;
  return state === 'idle';
}

/** Truthful footer copy: auto-listen happens once, on open; then push-to-talk. */
export function voiceListenHint(bn: boolean): string {
  return bn
    ? '“কথা বলুন” চাপলেই একবার নিজে শুনতে শুরু করবে। এরপর প্রতিবার মাইকে চাপ দিলে শুনবে। বার্তা পাঠানোর আগে সবসময় দেখিয়ে নেবে।'
    : 'Tapping Talk starts listening once, by itself. After that, it listens each time you tap the mic, and always shows a message before sending it.';
}

export function voiceListenPill(bn: boolean): string {
  return bn ? 'সহকারীর সঙ্গে কথা · খুললেই শুনবে' : 'Talking with assistant · listens on open';
}
