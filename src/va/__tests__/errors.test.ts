/** Audit F1/F5: the owner must never see the server framework's raw English error text. */
import { describe, expect, it, test } from '@jest/globals';
import { ownerErrorText, plainHttpError, resolveHttpErrorMessage } from '../errors';

describe('resolveHttpErrorMessage', () => {
  it('maps the framework default "Not Found" to the Bangla explanation', () => {
    expect(resolveHttpErrorMessage(404, 'Not Found')).toBe(plainHttpError(404));
    expect(resolveHttpErrorMessage(404, 'Not Found')).not.toContain('Not Found');
  });

  it('P0-2: never shows a raw upstream/API error detail (Graph "400 Unsupported…" toast)', () => {
    const graph = "400 Unsupported get request. Object with ID '2263488757534006' does not exist, cannot be loaded due to missing permissions";
    expect(resolveHttpErrorMessage(400, graph)).toBe(plainHttpError(400));
    expect(resolveHttpErrorMessage(400, graph)).not.toContain('Object with ID');
    expect(resolveHttpErrorMessage(400, graph)).not.toContain('400');
    expect(resolveHttpErrorMessage(400, "Object with ID '123' does not exist")).toBe(plainHttpError(400));
    expect(resolveHttpErrorMessage(400, 'Unsupported get request')).toBe(plainHttpError(400));
    expect(resolveHttpErrorMessage(400, '(#100) Tried accessing a non-existing field')).toBe(plainHttpError(400));
    expect(resolveHttpErrorMessage(401, 'Invalid OAuth access token')).toBe(plainHttpError(401));
  });

  it('maps "Method Not Allowed" and a missing/structured detail the same way', () => {
    expect(resolveHttpErrorMessage(405, 'Method Not Allowed')).toBe(plainHttpError(405));
    expect(resolveHttpErrorMessage(404, null)).toBe(plainHttpError(404));
    expect(resolveHttpErrorMessage(404, undefined)).toBe(plainHttpError(404));
    // FastAPI validation errors arrive as a list, not a string:
    expect(resolveHttpErrorMessage(422, [{ loc: ['body'], msg: 'field required' }])).toBe(plainHttpError(422));
    expect(resolveHttpErrorMessage(404, '   ')).toBe(plainHttpError(404));
  });

  it("passes the server's own (Bangla) detail through unchanged", () => {
    const own = 'এই ফোনের অনুমতি বাতিল হয়েছে বা মেয়াদ শেষ। আবার জোড়া লাগান';
    expect(resolveHttpErrorMessage(401, own)).toBe(own);
    expect(resolveHttpErrorMessage(400, 'নম্বরটি ঠিক নয়')).toBe('নম্বরটি ঠিক নয়');
  });

  it('plainHttpError covers the statuses the app can hit', () => {
    for (const s of [400, 403, 404, 409, 413, 422, 429, 500, 503]) {
      expect(plainHttpError(s)).toBeTruthy();
    }
    expect(plainHttpError(500)).toBe(plainHttpError(503)); // both are the "server is having trouble" wording
  });
});

describe('owner never sees a bare English error', () => {
  test('known English server phrases become plain Bangla', () => {
    expect(resolveHttpErrorMessage(400, 'Wrong app code')).toBe('অ্যাপের কোডটি ভুল হয়েছে, আবার দেখে লিখুন।');
    expect(resolveHttpErrorMessage(403, 'forbidden')).toBe('এই কাজের অনুমতি এই ফোনের নেই।');
  });
  test('an unknown English phrase falls back to the plain status text', () => {
    expect(resolveHttpErrorMessage(500, 'psycopg OperationalError')).toBe(plainHttpError(500));
  });
  test('ownerErrorText keeps Bangla and hides unknown English', () => {
    expect(ownerErrorText('পাসওয়ার্ড ভুল')).toBe('পাসওয়ার্ড ভুল');
    expect(ownerErrorText('java.net.SocketTimeoutException')).toBe('কাজটি হয়নি, একটু পরে আবার চেষ্টা করুন।');
    expect(ownerErrorText('', '')).toBe('');
  });
});
