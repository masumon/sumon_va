/** The fingerprint box must never get stuck (2026-12-26: asked in the background → no box until the app restarted). */
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { AppState } from 'react-native';
import * as LA from 'expo-local-authentication';
import { askFingerprint, dropFingerprint } from '../fingerprint';

// A small copy of the Android module: in the background it never answers, and stays "busy" until cancelled.
let mockBusy: ((r: unknown) => void) | null = null;
let mockShown = true;
let mockEnrolled = true;
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => true,
  isEnrolledAsync: async () => mockEnrolled,
  cancelAuthenticate: async () => { const b = mockBusy; mockBusy = null; b?.({ success: false, error: 'user_cancel' }); },
  authenticateAsync: () => new Promise((resolve) => {
    if (mockBusy) { resolve({ success: false, error: 'app_cancel' }); return; }
    if (mockShown) resolve({ success: true }); else mockBusy = resolve;
  }),
}));
const screen = (s: string) => { (AppState as unknown as { currentState: string }).currentState = s; };

describe('fingerprint box', () => {
  beforeEach(() => { mockBusy = null; mockShown = true; mockEnrolled = true; screen('active'); });
  test('opens the app when the finger matches', async () => { expect(await askFingerprint('a', 'b')).toBe('ok'); });
  test('never asks while the app is in the background', async () => { screen('background'); expect(await askFingerprint('a', 'b')).toBe('not_now'); });
  test('clears a request that was stuck before', async () => {
    void LA.authenticateAsync(); mockShown = false; void LA.authenticateAsync(); expect(mockBusy).not.toBeNull();
    mockShown = true;
    expect(await askFingerprint('a', 'b')).toBe('ok');
  });
  test('leaving the app frees an unanswered box, and the next one works', async () => {
    mockShown = false;
    const first = askFingerprint('a', 'b');
    await new Promise((r) => setTimeout(r, 10));
    expect(await askFingerprint('a', 'b')).toBe('not_now');
    dropFingerprint();
    expect(await first).toBe('no');
    mockShown = true;
    expect(await askFingerprint('a', 'b')).toBe('ok');
  });
  test('no finger saved on the phone → PIN only', async () => { mockEnrolled = false; expect(await askFingerprint('a', 'b')).toBe('unavailable'); });
});
