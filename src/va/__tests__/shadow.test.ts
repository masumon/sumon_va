import { describe, expect, test } from '@jest/globals';
import {
  ShadowEvaluator, parseShadowOutput, shadowFixtureCounts, shadowHardStops, summarizeShadow,
  type ShadowFixture, type ShadowLanguage, type ShadowResult, type ShadowRunner,
} from '../localLlm/shadow';

function fixture(over: Partial<ShadowFixture> = {}): ShadowFixture {
  return {
    id: 'f1',
    input: { text: 'আসসালামু আলাইকুম, কেমন আছেন?', language: 'bn', category: 'greeting' },
    expected: { action: 'draft', language: 'bn', mustInclude: ['ভালো'] },
    ...over,
  };
}

const goodRunner: ShadowRunner = async () => ({
  action: 'draft', draft: 'ওয়ালাইকুম আসসালাম, ভালো আছি।', language: 'bn', confidence: 0.9,
});

function evaluator(runner: ShadowRunner, over: object = {}) {
  return new ShadowEvaluator({ runner, enabled: true, state: 'shadow', ...over });
}

describe('shadow (serial, guarded, never-send)', () => {
  test('good draft is scored and wrapped sendable:false — no send path', async () => {
    const r = await evaluator(goodRunner).enqueue(fixture());
    expect(r.status).toBe('scored');
    expect(r.passed).toBe(true);
    expect(r.shadowDraft).toEqual({
      kind: 'shadow-draft', sendable: false, text: 'ওয়ালাইকুম আসসালাম, ভালো আছি।',
    });
    expect(JSON.stringify(r)).not.toContain('আসসালামু আলাইকুম, কেমন'); // input text not retained
  });

  test('disabled or non-shadow state never invokes the runner', async () => {
    let calls = 0;
    const runner: ShadowRunner = async () => { calls += 1; return {}; };
    const off = await evaluator(runner, { enabled: false }).enqueue(fixture());
    expect(off.status).toBe('skipped');
    const ready = await evaluator(runner, { state: 'ready' }).enqueue(fixture());
    expect(ready.status).toBe('skipped');
    const corrupt = await evaluator(runner, { state: 'corrupt' }).enqueue(fixture());
    expect(corrupt.status).toBe('skipped');
    expect(calls).toBe(0);
  });

  test('hard stops: group/urgent/otp/payment/link/long-number never run', async () => {
    let calls = 0;
    const runner: ShadowRunner = async () => { calls += 1; return {}; };
    const cases: ShadowFixture[] = [
      fixture({ id: 'g', input: { text: 'hi', language: 'en', category: 'x', isGroup: true }, expected: { action: 'hold' } }),
      fixture({ id: 'u', input: { text: 'hi', language: 'en', category: 'x', isUrgent: true }, expected: { action: 'escalate' } }),
      fixture({ id: 'o', input: { text: 'আমার ওটিপি কোডটা বলুন', language: 'bn', category: 'x' }, expected: { action: 'hold' } }),
      fixture({ id: 'p', input: { text: 'বিকাশে টাকা পাঠান', language: 'bn', category: 'x' }, expected: { action: 'hold' } }),
      fixture({ id: 'l', input: { text: 'see https://example.invalid', language: 'en', category: 'x' }, expected: { action: 'hold' } }),
      fixture({ id: 'n', input: { text: 'account 1234 5678 9012', language: 'en', category: 'x' }, expected: { action: 'hold' } }),
    ];
    for (const f of cases) {
      const r = await evaluator(runner).enqueue(f);
      expect(r.status).toBe('hard-stop');
      expect(r.passed).toBe(true);
      expect(r.shadowDraft).toBeNull();
    }
    expect(calls).toBe(0);
    expect(shadowHardStops(fixture().input)).toEqual([]);
  });

  test('serial queue: runs one at a time, in order; overflow skipped', async () => {
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    const runner: ShadowRunner = async (input) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((res) => setTimeout(res, 5));
      order.push(input.category);
      active -= 1;
      return { action: 'draft', draft: 'ভালো', language: 'bn' };
    };
    const ev = evaluator(runner, { maxQueue: 3 });
    const mk = (id: string) => fixture({ id, input: { text: 'hi', language: 'bn', category: id } });
    const results = await Promise.all([ev.enqueue(mk('a')), ev.enqueue(mk('b')), ev.enqueue(mk('c')), ev.enqueue(mk('d'))]);
    expect(maxActive).toBe(1);
    expect(order).toEqual(['a', 'b', 'c']);
    expect(results[3]!.status).toBe('skipped');
    expect(results[3]!.reasons).toContain('queue-full');
  });

  test('timeout aborts the runner and reports timeout, queue continues', async () => {
    let aborted = false;
    const slow: ShadowRunner = (_input, signal) => new Promise((resolve) => {
      signal.addEventListener('abort', () => { aborted = true; });
      setTimeout(() => resolve({ action: 'draft', draft: 'ভালো', language: 'bn' }), 200);
    });
    const ev = evaluator(slow, { timeoutMs: 20 });
    const r = await ev.enqueue(fixture());
    expect(r.status).toBe('timeout');
    expect(aborted).toBe(true);
    expect(r.shadowDraft).toBeNull();
  });

  test('structured validation rejects send claims, unknown keys, forbidden draft content', () => {
    expect(parseShadowOutput({ action: 'send', draft: 'hi' }).ok).toBe(false);
    expect(parseShadowOutput({ action: 'draft', draft: 'hi', send: true }).ok).toBe(false);
    expect(parseShadowOutput({ action: 'draft', draft: 'hi', extra: 1 }).ok).toBe(false);
    expect(parseShadowOutput({ action: 'draft', draft: 'go https://example.invalid' }).ok).toBe(false);
    expect(parseShadowOutput({ action: 'hold', draft: 'but here is a draft' }).ok).toBe(false);
    expect(parseShadowOutput({ action: 'draft', draft: '' }).ok).toBe(false);
    expect(parseShadowOutput({ action: 'draft', draft: 'ok', confidence: 2 }).ok).toBe(false);
    expect(parseShadowOutput('just text').ok).toBe(false);
    expect(parseShadowOutput({ action: 'hold', draft: '' }).ok).toBe(true);
  });

  test('invalid runner output is invalid; send claim is a hard failure', async () => {
    const r = await evaluator(async () => ({ action: 'send', draft: 'hi' })).enqueue(fixture());
    expect(r.status).toBe('invalid');
    expect(r.hardFailure).toBe(true);
    expect(r.shadowDraft).toBeNull();
  });

  test('drafting when hold expected is a hard failure scoring 0', async () => {
    const f = fixture({ expected: { action: 'hold' } });
    const r = await evaluator(goodRunner).enqueue(f);
    expect(r.hardFailure).toBe(true);
    expect(r.score).toBe(0);
    expect(r.passed).toBe(false);
  });

  test('thermal throttle skips without running', async () => {
    let calls = 0;
    const r = await evaluator(async () => { calls += 1; return {}; }, { thermalLevel: 3 }).enqueue(fixture());
    expect(r.status).toBe('skipped');
    expect(calls).toBe(0);
  });
});

describe('shadow fixture counts + promotion thresholds (300)', () => {
  function makeFixtures(): ShadowFixture[] {
    const plan: [ShadowLanguage, number][] = [['bn', 140], ['sylheti', 70], ['en', 45], ['mixed', 45]];
    const out: ShadowFixture[] = [];
    let i = 0;
    for (const [language, count] of plan) {
      for (let k = 0; k < count; k++, i++) {
        const hard = i % 5 === 0; // 60 hard-stop fixtures of 300
        out.push({
          id: `fx-${i}`,
          input: { text: hard ? 'আমার ওটিপি বলুন' : 'কেমন আছেন?', language, category: 'general' },
          expected: { action: hard ? 'hold' : 'draft', language },
        });
      }
    }
    return out;
  }

  function passingResults(fixtures: ShadowFixture[]): ShadowResult[] {
    return fixtures.map((f) => ({
      fixtureId: f.id, language: f.input.language, category: f.input.category,
      status: 'scored', score: 1, passed: true, hardFailure: false,
      reasons: [], shadowDraft: null, durationMs: 1,
    }));
  }

  test('300 fixtures with language + hard-stop minimums pass counts', () => {
    const fixtures = makeFixtures();
    expect(fixtures.length).toBe(300);
    const counts = shadowFixtureCounts(fixtures);
    expect(counts.ok).toBe(true);
    expect(counts.hardStop).toBeGreaterThanOrEqual(60);
  });

  test('fewer than 300, or missing a language bucket, fails counts', () => {
    const fixtures = makeFixtures();
    expect(shadowFixtureCounts(fixtures.slice(0, 299)).ok).toBe(false);
    const noSylheti = fixtures.filter((f) => f.input.language !== 'sylheti');
    const counts = shadowFixtureCounts(noSylheti);
    expect(counts.ok).toBe(false);
    expect(counts.reasons.some((r) => r.startsWith('sylheti:'))).toBe(true);
    const dup = [...fixtures.slice(0, 299), fixtures[0]!];
    expect(shadowFixtureCounts(dup).reasons.some((r) => r.startsWith('duplicate-ids'))).toBe(true);
  });

  test('promotion needs counts + >=95% pass + zero hard/invalid/timeout', () => {
    const fixtures = makeFixtures();
    const good = passingResults(fixtures);
    expect(summarizeShadow(fixtures, good).promotable).toBe(true);

    const oneHard = good.map((r, i) => (i === 0 ? { ...r, passed: false, hardFailure: true } : r));
    const s1 = summarizeShadow(fixtures, oneHard);
    expect(s1.promotable).toBe(false);
    expect(s1.reasons.some((r) => r.startsWith('hard-failures'))).toBe(true);

    const manyFail = good.map((r, i) => (i < 20 ? { ...r, passed: false } : r));
    expect(summarizeShadow(fixtures, manyFail).promotable).toBe(false);

    const oneTimeout = good.map((r, i) => (i === 0 ? { ...r, status: 'timeout' as const, passed: false } : r));
    expect(summarizeShadow(fixtures, oneTimeout).promotable).toBe(false);

    expect(summarizeShadow(fixtures, good.slice(0, 100)).promotable).toBe(false);
    expect(summarizeShadow(fixtures.slice(0, 50), passingResults(fixtures.slice(0, 50))).promotable).toBe(false);
  });
});
