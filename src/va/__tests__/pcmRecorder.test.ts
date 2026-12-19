import { describe, expect, jest, test } from '@jest/globals';

jest.mock('../../../modules/va-bridge', () => ({ onPcmChunk: jest.fn(), startPcmDuplex: jest.fn(), stopPcmDuplex: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', writeAsStringAsync: jest.fn(), EncodingType: { Base64: 'base64' } }));
jest.mock('expo-sharing', () => ({}));
jest.mock('../api', () => ({ vaCall: jest.fn() }));

// eslint-disable-next-line import/first
import { wavHeader } from '../pcmRecorder';

describe('voice note WAV header', () => {
  test('a mono 16 kHz 16-bit WAV header the PC AI can read', () => {
    const h = wavHeader(32000);
    const v = new DataView(h.buffer);
    const s = (o: number, n: number) => String.fromCharCode(...h.slice(o, o + n));
    expect(h.length).toBe(44);
    expect(s(0, 4)).toBe('RIFF');
    expect(s(8, 4)).toBe('WAVE');
    expect(v.getUint32(4, true)).toBe(36 + 32000);
    expect(v.getUint16(22, true)).toBe(1);       // mono
    expect(v.getUint32(24, true)).toBe(16000);   // sample rate
    expect(v.getUint16(34, true)).toBe(16);      // bits
    expect(v.getUint32(40, true)).toBe(32000);   // data bytes = one second
  });
});
