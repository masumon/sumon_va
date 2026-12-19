import { describe, expect, it, jest } from '@jest/globals';
import { judgeAnswers } from '../localLlm/selfTest';
import { frameTryText, ownerSystemWithDate } from '../localLlm/prompts';

jest.mock('../../../modules/va-bridge', () => ({ deviceMemory: () => null, thermalStatus: () => 0 }));

const MEANT = 'মনির ভাই, কাল দুপুর ২টায় দেখা হবে, ইনশাআল্লাহ।';

describe('local brain self-test', () => {
  it('passes only when the facts AND the meaning are right', () => {
    expect(judgeAnswers(['৫', 'ঢাকা', MEANT])).toBe(true);
    expect(judgeAnswers(['উত্তর 5', 'Dhaka', 'Monir ভাই, কাল দুপুর 2টায় দেখা হবে।'])).toBe(true);
    expect(judgeAnswers(['৬', 'ঢাকা', MEANT])).toBe(false);
    expect(judgeAnswers(['৫', '', MEANT])).toBe(false);
    expect(judgeAnswers(['15', 'ঢাকা', MEANT])).toBe(false);
    expect(judgeAnswers(['৫', 'ঢাকা'])).toBe(false);
  });
  it('fails a model that changes the meaning or answers in English', () => {
    expect(judgeAnswers(['৫', 'ঢাকা', 'Monir Bhai-এর পছন্দের খাবার নিয়ে কিছু কথা বলবো।'])).toBe(false);
    expect(judgeAnswers(['৫', 'ঢাকা', 'Monir bhai, see you tomorrow at 2 pm.'])).toBe(false);
  });
  it('frames the try box like the real draft', () => {
    expect(frameTryText('Karim bhai ke bolo kal mal ashbe')).toMatch(/^সুমন ভাই চান:/);
    expect(frameTryText('kal dokan khola thakbe?')).toMatch(/^একজন লিখেছেন:/);
  });
  it('injects today and tomorrow Bangla date anchors for offline date questions', () => {
    const sys = ownerSystemWithDate(new Date(2026, 11, 20, 10, 0, 0));
    expect(sys).toContain('২০ ডিসেম্বর ২০২৬');
    expect(sys).toContain('২১ ডিসেম্বর ২০২৬');
  });
});
