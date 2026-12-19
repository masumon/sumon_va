import { describe, expect, jest, test } from '@jest/globals';

jest.mock('../api', () => ({ vaCall: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', downloadAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));

// eslint-disable-next-line import/first
import { friendlyError, keyEvent, padMove, pickSession, retryDelay, toBase64, type PanelSession } from '../pc';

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

describe('আমার পিসি — sessions, errors, reconnect', () => {
  const now = 1_000_000;
  const mk = (scope: 'panel' | 'unlock', left: number): PanelSession => ({ url: 'https://pc', token: scope, until: now + left, scope });

  test('panel work never borrows the login-only unlock session', () => {
    expect(pickSession({ unlock: mk('unlock', 600_000) }, 'panel', now)).toBeNull();
    expect(pickSession({ panel: mk('panel', 600_000) }, 'panel', now)?.scope).toBe('panel');
  });

  test('login-screen work may use the unlock session or, failing that, a panel session', () => {
    expect(pickSession({ unlock: mk('unlock', 600_000), panel: mk('panel', 600_000) }, 'unlock', now)?.scope).toBe('unlock');
    expect(pickSession({ panel: mk('panel', 600_000) }, 'unlock', now)?.scope).toBe('panel');
  });

  test('a session with a minute or less left is not reused', () => {
    expect(pickSession({ panel: mk('panel', 60_000) }, 'panel', now)).toBeNull();
    expect(pickSession({ panel: mk('panel', 61_000) }, 'panel', now)).not.toBeNull();
  });

  test('errors become plain Bangla; the PC\'s own Bangla reason is kept', () => {
    expect(friendlyError(409)).toContain('মেয়াদ');
    expect(friendlyError(400, 'ফোল্ডার পাওয়া যায়নি')).toBe('ফোল্ডার পাওয়া যায়নি');
    expect(friendlyError(500, 'Traceback: KeyError')).not.toContain('Traceback');
    expect(friendlyError(0)).toMatch(/[\u0980-\u09FF]/);
  });

  test('reconnect waits 1, 2, 4, 8 s and never more than 15 s', () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });
});

describe('আমার পিসি — touchpad and keyboard', () => {
  test('a slow finger moves the PC mouse a little more than the finger, keeping direction', () => {
    const m = padMove(10, -4, 100);
    expect(m.dx).toBeGreaterThan(10);
    expect(m.dy).toBeLessThan(-4);
    expect(m.dx).toBeLessThan(25);
  });

  test('a quick flick jumps much further than a slow move of the same length', () => {
    expect(padMove(40, 0, 10).dx).toBeGreaterThan(padMove(40, 0, 200).dx * 2);
  });

  test('held Ctrl/Shift go with the next key; no mods means a plain key', () => {
    expect(keyEvent('s', ['ctrl'])).toEqual({ type: 'key', key: 's', mods: ['ctrl'] });
    expect(keyEvent('f5', [])).toEqual({ type: 'key', key: 'f5' });
  });
});

describe('আমার পিসি — one login for calls that come together', () => {
  test('three calls at once ask for a single ticket', async () => {
    const api = jest.requireMock('../api') as { vaCall: jest.Mock };
    api.vaCall.mockImplementation(async () => ({ ticket: 't', url: 'https://pc', expires_in: 60 }) as never);
    const g = globalThis as unknown as { fetch: unknown };
    g.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ token: 'tok', expires_in: 7200 }) }));
    const { panelSession, forgetPanelSession } = jest.requireActual('../pc') as typeof import('../pc');
    forgetPanelSession();
    const [a, b, c] = await Promise.all([panelSession('panel'), panelSession('panel'), panelSession('panel')]);
    expect(api.vaCall).toHaveBeenCalledTimes(1);
    expect(a.token).toBe('tok');
    expect(b).toBe(a);
    expect(c).toBe(a);
  });
});
