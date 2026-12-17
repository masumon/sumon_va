import { describe, expect, test } from '@jest/globals';
import {
  ON_DEVICE_MODEL, describeOnDeviceState, isNarrowTask, isVerifiedReady, mediaRoute, mediaRouteBn,
  narrowTaskGate, onDeviceState, shouldThrottle,
} from '../onDevice';

describe('onDevice (Phase 5 — ফোনের ছোট মডেল)', () => {
  test('manifest pinned-type, official মান unset বলে blocked — অনুমান করা hash/bytes নেই', () => {
    expect(ON_DEVICE_MODEL.status).toBe('blocked');
    expect(ON_DEVICE_MODEL.exactBytes).toBeNull();
    expect(ON_DEVICE_MODEL.sha256).toBeNull();
    expect(ON_DEVICE_MODEL.revision).toBeNull();
    expect(ON_DEVICE_MODEL.url).toBeNull();
    expect(ON_DEVICE_MODEL.fileName.endsWith('.gguf')).toBe(true);
  });

  test('চূড়ান্ত উত্তর লেখা সংকীর্ণ কাজ নয়', () => {
    expect(isNarrowTask('classify')).toBe(true);
    expect(isNarrowTask('extract')).toBe(true);
    expect(isNarrowTask('summarize')).toBe(true);
    expect(isNarrowTask('reply')).toBe(false);
    expect(isNarrowTask('chat')).toBe(false);
  });

  test('অবস্থা: ফাইল থাকলেই ready নয় — verifying/shadow পেরিয়ে তবেই ready', () => {
    const base = { llamaAvailable: true, enabled: true, fileExists: true, downloading: false, hot: false, error: false, manifestPinned: true };
    expect(onDeviceState({ ...base, llamaAvailable: false })).toBe('unavailable');
    expect(onDeviceState({ ...base, enabled: false })).toBe('off');
    expect(onDeviceState({ ...base, manifestPinned: false })).toBe('blocked');
    // shipped manifest blocked: manifestPinned না দিলেও blocked
    expect(onDeviceState({ llamaAvailable: true, enabled: true, fileExists: true, downloading: false, hot: false, error: false })).toBe('blocked');
    expect(onDeviceState({ ...base, fileExists: false })).toBe('not-downloaded');
    expect(onDeviceState({ ...base, fileExists: false, downloading: true })).toBe('downloading');
    expect(onDeviceState(base)).toBe('verifying'); // ফাইল আছে, যাচাইয়ের প্রমাণ নেই
    expect(onDeviceState({ ...base, verifying: true, verified: true })).toBe('verifying');
    expect(onDeviceState({ ...base, corrupt: true, verified: true, shadowPassed: true })).toBe('corrupt');
    expect(onDeviceState({ ...base, verified: true })).toBe('shadow'); // যাচাই পাস, shadow বাকি
    expect(onDeviceState({ ...base, verified: true, shadowPassed: true })).toBe('ready');
    expect(onDeviceState({ ...base, hot: true, verified: true, shadowPassed: true })).toBe('hot');
    expect(isVerifiedReady('ready')).toBe(true);
    expect(isVerifiedReady('shadow')).toBe(false);
    expect(isVerifiedReady('verifying')).toBe(false);
    expect(describeOnDeviceState('shadow', false)).toContain('quiet testing');
    expect(describeOnDeviceState('corrupt', true)).toContain('ঠিক নেই');
    expect(describeOnDeviceState('verifying', false)).toContain('Checking');
  });

  test('গরম হলে থামে — তাপমাত্রা ৩+ হলেই বন্ধ', () => {
    expect(shouldThrottle({ runStartedAt: [], thermalLevel: 3, nowMs: 1000 }).throttled).toBe(true);
    expect(shouldThrottle({ runStartedAt: [], thermalLevel: 2, nowMs: 1000 }).throttled).toBe(false);
    const runs = Array.from({ length: 10 }, (_, i) => i * 1000);
    expect(shouldThrottle({ runStartedAt: runs, thermalLevel: 0, nowMs: 10000 }).throttled).toBe(true);
    expect(shouldThrottle({ runStartedAt: runs.slice(0, 9), thermalLevel: 0, nowMs: 10000 }).throttled).toBe(false);
  });

  test('গেট: রানটাইম না থাকলে, বন্ধ থাকলে, গরম থাকলে — কাজ হয় না', () => {
    const base = { task: 'classify', state: 'ready' as const, runtime: { runNarrow: async () => ({ ok: true }) }, runStartedAt: [] as number[], thermalLevel: 0, nowMs: 1000 };
    expect(narrowTaskGate(base).ok).toBe(true);
    expect(narrowTaskGate({ ...base, task: 'reply' }).ok).toBe(false);
    expect(narrowTaskGate({ ...base, runtime: null }).ok).toBe(false);
    expect(narrowTaskGate({ ...base, state: 'off' }).ok).toBe(false);
    expect(narrowTaskGate({ ...base, state: 'shadow' }).ok).toBe(false);
    expect(narrowTaskGate({ ...base, state: 'verifying' }).ok).toBe(false);
    expect(narrowTaskGate({ ...base, state: 'corrupt' }).ok).toBe(false);
    expect(narrowTaskGate({ ...base, state: 'blocked' }).ok).toBe(false);
    expect(narrowTaskGate({ ...base, thermalLevel: 4 }).ok).toBe(false);
  });

  test('ভয়েস/ছবির গন্তব্য: ব্যক্তিগত চ্যাট family_ai ছাড়া ক্লাউডে যায় না, আর privateVoiceOn থাকলে মাস্ক হয়ে বোঝা হয়', () => {
    expect(mediaRoute({ kind: 'voice', onDeviceReady: true, isPrivate: true, familyAiOn: false })).toBe('cloud-private-blocked');
    expect(mediaRoute({ kind: 'voice', onDeviceReady: false, isPrivate: true, familyAiOn: false, privateVoiceOn: false })).toBe('cloud-private-blocked');
    expect(mediaRoute({ kind: 'voice', onDeviceReady: false, isPrivate: true, familyAiOn: false, privateVoiceOn: true })).toBe('cloud-private-masked');
    expect(mediaRoute({ kind: 'voice', onDeviceReady: true, isPrivate: true, familyAiOn: false, privateVoiceOn: true })).toBe('on-phone');
    expect(mediaRoute({ kind: 'voice', onDeviceReady: true, isPrivate: false, familyAiOn: false })).toBe('on-phone');
    expect(mediaRoute({ kind: 'photo', onDeviceReady: false, isPrivate: false, familyAiOn: false })).toBe('cloud');
    expect(mediaRouteBn('on-phone', 'voice')).toContain('ফোনেই');
    expect(mediaRouteBn('cloud-private-masked', 'voice')).toContain('লক');
    expect(describeOnDeviceState('ready', true)).toContain('তৈরি');
  });
});
