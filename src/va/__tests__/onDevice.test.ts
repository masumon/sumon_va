import { describe, expect, test } from '@jest/globals';
import {
  ON_DEVICE_MODEL, describeOnDeviceState, isNarrowTask, mediaRoute, mediaRouteBn,
  narrowTaskGate, onDeviceState, shouldThrottle,
} from '../onDevice';

describe('onDevice (Phase 5 — ফোনের ছোট মডেল)', () => {
  test('মডেল APK-তে বান্ডল হয় না — ৪৮৪ MB আলাদা ডাউনলোড', () => {
    expect(ON_DEVICE_MODEL.bytes).toBeGreaterThan(400 * 1024 * 1024);
    expect(ON_DEVICE_MODEL.url).toMatch(/^https:\/\/huggingface\.co\//);
    expect(ON_DEVICE_MODEL.fileName.endsWith('.gguf')).toBe(true);
  });

  test('চূড়ান্ত উত্তর লেখা সংকীর্ণ কাজ নয়', () => {
    expect(isNarrowTask('classify')).toBe(true);
    expect(isNarrowTask('extract')).toBe(true);
    expect(isNarrowTask('summarize')).toBe(true);
    expect(isNarrowTask('reply')).toBe(false);
    expect(isNarrowTask('chat')).toBe(false);
  });

  test('অবস্থা: নেটিভ মডিউল না থাকলে সবসময় unavailable', () => {
    expect(onDeviceState({ llamaAvailable: false, enabled: true, fileExists: true, downloading: false, hot: false, error: false })).toBe('unavailable');
    expect(onDeviceState({ llamaAvailable: true, enabled: false, fileExists: true, downloading: false, hot: false, error: false })).toBe('off');
    expect(onDeviceState({ llamaAvailable: true, enabled: true, fileExists: false, downloading: false, hot: false, error: false })).toBe('not-downloaded');
    expect(onDeviceState({ llamaAvailable: true, enabled: true, fileExists: false, downloading: true, hot: false, error: false })).toBe('downloading');
    expect(onDeviceState({ llamaAvailable: true, enabled: true, fileExists: true, downloading: false, hot: false, error: false })).toBe('ready');
    expect(onDeviceState({ llamaAvailable: true, enabled: true, fileExists: true, downloading: false, hot: true, error: false })).toBe('hot');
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
    expect(narrowTaskGate({ ...base, thermalLevel: 4 }).ok).toBe(false);
  });

  test('ভয়েস/ছবির গন্তব্য: ব্যক্তিগত চ্যাট family_ai ছাড়া ক্লাউডে যায় না', () => {
    expect(mediaRoute({ kind: 'voice', onDeviceReady: true, isPrivate: true, familyAiOn: false })).toBe('cloud-private-blocked');
    expect(mediaRoute({ kind: 'voice', onDeviceReady: true, isPrivate: false, familyAiOn: false })).toBe('on-phone');
    expect(mediaRoute({ kind: 'photo', onDeviceReady: false, isPrivate: false, familyAiOn: false })).toBe('cloud');
    expect(mediaRouteBn('on-phone', 'voice')).toContain('ফোনেই');
    expect(describeOnDeviceState('ready', true)).toContain('তৈরি');
  });
});
