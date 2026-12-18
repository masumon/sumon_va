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

/** Truthful footer copy (owner 2026-12-17: a real conversation, like with any voice assistant). */
export function voiceListenHint(bn: boolean): string {
  return bn
    ? 'খুললেই শুনতে শুরু করবে। উত্তর বলা শেষ হলে আবার নিজে শুনবে — মানুষের সঙ্গে কথার মতো; কিছু না বললে থেমে যাবে, তখন মাইকে চাপ দিলে শুনবে। বার্তা পাঠানোর আগে সবসময় দেখিয়ে নেবে।'
    : 'It starts listening on open and listens again after each answer, like a real conversation; if you say nothing it stops — then tap the mic. It always shows a message before sending it.';
}

export function voiceListenPill(bn: boolean): string {
  return bn ? 'সহকারীর সঙ্গে সরাসরি কথা · খুললেই শুনবে' : 'Talking with assistant · listens on open';
}

/**
 * Filler sounds ("আ…", "উ…", "হুম", "umm") are thinking aloud, not words: they never end a turn (the native listener waits
 * out the pause) and are taken out of what is sent, so the assistant reads only what he meant.
 */
const FILLER = /(^|\s)(?:আ+|আঁ+|উ+|উঁ+|উম+|এ+|এহ+|অ্যা+|হুম+|হুঁ+|ইয়ে|u+m+|u+h+|u+h+m+|h+m+|e+r+|a+h+|e+h+)[.…,!?।]*(?=\s|$)/giu;

export function cleanSpokenText(raw: string): string {
  let t = ` ${(raw || '').replace(/[.…]{2,}/g, ' ')} `;
  for (let i = 0; i < 4; i += 1) {
    const next = t.replace(FILLER, '$1');
    if (next === t) break;
    t = next;
  }
  return t.replace(/\s+/g, ' ').trim();
}

/** Turns with no real words: keep quiet instead of answering "আ". */
export function onlyFiller(raw: string): boolean {
  return cleanSpokenText(raw).replace(/[\s.,!?।…-]/g, '') === '';
}

/** The voice the assistant talks with: a Bangladeshi woman (Nabanita) or man (Pradeep), the owner's choice. */
export type AssistantVoice = 'female' | 'male';
export const PREF_TALK_VOICE = 'pref:talk_voice';
export function voiceLabel(v: AssistantVoice, bn: boolean): string {
  if (!bn) return v === 'female' ? 'Female voice' : 'Male voice';
  return v === 'female' ? 'নারী কণ্ঠ' : 'পুরুষ কণ্ঠ';
}

export type VoicePanelState = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * Keep voice synthesis snappy (under ~2s): trim long replies cleanly at a sentence
 * boundary so the owner hears the core answer immediately while reading the full
 * bullet list on screen.
 */
export function compactSpokenLead(raw: string, maxChars = 260): string {
  const clean = (raw || '').replace(/[✓✅📴🙂🌙•·]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const cut = Math.max(slice.lastIndexOf('।'), slice.lastIndexOf('.'), slice.lastIndexOf('?'), slice.lastIndexOf('!'));
  if (cut >= Math.floor(maxChars * 0.45)) return slice.slice(0, cut + 1).trim();
  const sp = slice.lastIndexOf(' ');
  return (sp > 40 ? slice.slice(0, sp) : slice).trim();
}

/**
 * ভয়েস প্যানেলের অবস্থা — এক নজরে বোঝা যায় এমন সহজ বাংলা:
 * বড় করে কী হচ্ছে (শুনছি/ভাবছি/বলছি), নিচে ছোট করে এখন কী করতে হবে।
 */
export function voicePanelState(state: VoicePanelState, bn: boolean): { title: string; hint: string } {
  if (!bn) {
    switch (state) {
      case 'listening': return { title: 'Listening…', hint: 'Please speak now' };
      case 'thinking': return { title: 'Working…', hint: 'Understanding you and checking the app' };
      case 'speaking': return { title: 'Speaking…', hint: 'Tap Stop to interrupt' };
      default: return { title: 'Ready', hint: 'Tap the mic to speak' };
    }
  }
  switch (state) {
    case 'listening': return { title: 'শুনছি…', hint: 'বলুন — থেমে ভাবলেও অপেক্ষা করব' };
    case 'thinking': return { title: 'কাজ করছি…', hint: 'আপনার কথা বুঝে অ্যাপের তথ্য দেখছি' };
    case 'speaking': return { title: 'বলছি…', hint: 'উত্তর বলছি — মাঝপথে বাধা দিতে “থামান” চাপুন' };
    default: return { title: 'তৈরি আছি', hint: 'মাইকে চাপ দিয়ে কথা বলুন' };
  }
}
