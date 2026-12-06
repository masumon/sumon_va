/** Audit F1/F5: the owner must never see the server framework's raw English error text. */
import { describe, expect, it } from '@jest/globals';
import { plainHttpError, resolveHttpErrorMessage } from '../errors';

describe('resolveHttpErrorMessage', () => {
  it('maps the framework default "Not Found" to the Bangla explanation', () => {
    expect(resolveHttpErrorMessage(404, 'Not Found')).toBe(plainHttpError(404));
    expect(resolveHttpErrorMessage(404, 'Not Found')).not.toContain('Not Found');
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
