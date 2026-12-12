import { describe, expect, test } from '@jest/globals';
import { consumeVoiceAutoListen, createVoiceAutoListenGuard, voiceListenHint, voiceListenPill, voicePanelState } from '../voiceSession';

describe('voiceSession (one-tap auto-listen)', () => {
  test('খুললেই একবার নিজে শোনে — দ্বিতীয় মাইক-ট্যাপ লাগে না', () => {
    const g = createVoiceAutoListenGuard();
    expect(consumeVoiceAutoListen(g, false, 'idle')).toBe(false);
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(true);
  });

  test('একই খোলা অবস্থায় আবার শোনে না (re-render / effect re-run / উত্তর শেষ)', () => {
    const g = createVoiceAutoListenGuard();
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(true);
    expect(consumeVoiceAutoListen(g, true, 'listening')).toBe(false);
    expect(consumeVoiceAutoListen(g, true, 'thinking')).toBe(false);
    expect(consumeVoiceAutoListen(g, true, 'speaking')).toBe(false);
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(false);
  });

  test('বন্ধ করে আবার খুললে আবার একবার শোনে', () => {
    const g = createVoiceAutoListenGuard();
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(true);
    expect(consumeVoiceAutoListen(g, false, 'idle')).toBe(false);
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(true);
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(false);
  });

  test('খোলার সময় ব্যস্ত থাকলে পরে হঠাৎ নিজে শোনে না (সুযোগটা বাতিল)', () => {
    const g = createVoiceAutoListenGuard();
    expect(consumeVoiceAutoListen(g, true, 'speaking')).toBe(false);
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(false);
    expect(consumeVoiceAutoListen(g, false, 'idle')).toBe(false);
    expect(consumeVoiceAutoListen(g, true, 'idle')).toBe(true);
  });

  test('লেখা সত্যি কথা বলে: একবার নিজে, তারপর মাইকে চাপ দিলে', () => {
    expect(voiceListenHint(true)).toContain('একবার নিজে শুনতে শুরু করবে');
    expect(voiceListenHint(true)).toContain('মাইকে চাপ দিলে শুনবে');
    expect(voiceListenHint(false)).toContain('once');
    expect(voiceListenPill(true)).toContain('খুললেই শুনবে');
  });
});

describe('voicePanelState (শুনছি/ভাবছি/বলছি পরিষ্কার অবস্থা)', () => {
  test('প্রতিটি অবস্থার সহজ বাংলা শিরোনাম ও নির্দেশ', () => {
    expect(voicePanelState('listening', true)).toEqual({ title: 'শুনছি…', hint: 'এবার বলুন' });
    expect(voicePanelState('thinking', true).title).toBe('ভাবছি…');
    expect(voicePanelState('speaking', true).title).toBe('বলছি…');
    expect(voicePanelState('speaking', true).hint).toContain('থামান');
    expect(voicePanelState('idle', true).title).toBe('তৈরি আছি');
    expect(voicePanelState('listening', false).title).toContain('Listening');
  });
});
