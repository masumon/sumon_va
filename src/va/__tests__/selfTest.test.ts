import { expect, jest, test } from '@jest/globals';
import { judgeAnswers } from '../localLlm/selfTest';

jest.mock('../../../modules/va-bridge', () => ({ deviceMemory: () => null, thermalStatus: () => 0 }));

test('the phone brain passes only when both fixed answers are right', () => {
  expect(judgeAnswers(['৫', 'ঢাকা'])).toBe(true);
  expect(judgeAnswers(['উত্তর 5', 'Dhaka'])).toBe(true);
  expect(judgeAnswers(['৬', 'ঢাকা'])).toBe(false);
  expect(judgeAnswers(['৫', ''])).toBe(false);
  expect(judgeAnswers(['15', 'ঢাকা'])).toBe(false);
});
