/**
 * জরুরির মাত্রা ১–৫-এর সহজ বাংলা ব্যাখ্যা — মালিকের নির্দেশে ঠিক এই লেখাগুলোই
 * ব্যাজের পাশে দেখানো হয় (শুধু লেবেল/ব্যাখ্যা, priority logic বদলায় না)।
 */
import { describe, expect, test } from '@jest/globals';
import { PRIORITY, priorityExplain } from '../labels';

describe('PRIORITY ব্যাখ্যা (P1–P5)', () => {
  test('প্রতিটি মাত্রার ব্যাখ্যা ঠিক নির্দেশের লেখা', () => {
    expect(PRIORITY[1]?.explainBn).toBe('সবচেয়ে জরুরি, এখনই জানাবে');
    expect(PRIORITY[2]?.explainBn).toBe('জরুরি, এখনই জানাবে');
    expect(PRIORITY[3]?.explainBn).toBe('সাধারণ জরুরি');
    expect(PRIORITY[4]?.explainBn).toBe('কম জরুরি — এখন alarm নয়, সকালে একসঙ্গে জানাবে');
    expect(PRIORITY[5]?.explainBn).toBe('সবচেয়ে কম জরুরি — এখন alarm নয়, সকালে একসঙ্গে জানাবে');
  });

  test('priorityExplain বাংলা/ইংরেজি, অজানা মাত্রায় সবচেয়ে কম জরুরি', () => {
    expect(priorityExplain(4, true)).toContain('এখন alarm নয়');
    expect(priorityExplain(1, false)).toContain('Most urgent');
    expect(priorityExplain(99, true)).toBe(PRIORITY[5]?.explainBn);
  });
});
