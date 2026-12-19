import { describe, expect, jest, test } from '@jest/globals';

jest.mock('../api', () => ({ vaCall: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', downloadAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));

// eslint-disable-next-line import/first
import { toBase64 } from '../pc';

describe('আমার পিসি — live screen helpers', () => {
  test('JPEG bytes become the same base64 the browser would make', () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    expect(toBase64(bytes.buffer)).toBe(Buffer.from(bytes).toString('base64'));
  });

  test('a big frame (larger than one chunk) does not overflow and stays exact', () => {
    const big = new Uint8Array(200_000).map((_, i) => i % 251);
    expect(toBase64(big.buffer)).toBe(Buffer.from(big).toString('base64'));
  });
});
