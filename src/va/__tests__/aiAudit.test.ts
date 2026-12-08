import { describe, expect, test } from '@jest/globals';
import { auditRowBn, summarizeAudit, tierBn, type AiAuditEntry } from '../aiAudit';

const entries: AiAuditEntry[] = [
  { at: '2026-12-08T07:00:00Z', provider: 'Gemini', model: 'gemini-2.0-flash', kind: 'chat', chars: 120, pseudonymized: true, tier: 'tier1-masked' },
  { at: '2026-12-08T07:05:00Z', provider: 'Gemini', model: 'gemini-2.0-flash', kind: 'vision', chars: 0, pseudonymized: true, tier: 'tier1-masked' },
  { at: '2026-12-08T07:10:00Z', provider: 'Groq', model: 'whisper-large-v3', kind: 'voice', chars: 40, pseudonymized: false, tier: 'tier0-local' },
];

describe('aiAudit (Phase 0 — "AI কী দেখল")', () => {
  test('হিসাব: সেবা অনুযায়ী গোনা, ছদ্মনাম আলাদা', () => {
    const s = summarizeAudit(entries);
    expect(s.total).toBe(3);
    expect(s.byProvider[0]).toEqual({ provider: 'Gemini', count: 2, chars: 120 });
    expect(s.masked).toBe(2);
    expect(s.localOnly).toBe(1);
    expect(s.unmasked).toBe(0);
  });

  test('সারিতে আসল লেখা থাকে না — শুধু মেটাডেটা', () => {
    const row = auditRowBn(entries[0]!);
    expect(row).toContain('Gemini');
    expect(row).toContain('উত্তর লেখা');
    expect(row).toContain('নাম-নম্বর লুকানো');
    expect(row).not.toContain('secret');
  });

  test('স্তরের বাংলা ব্যাখ্যা', () => {
    expect(tierBn('tier0-local')).toContain('ফোনেই');
    expect(tierBn('tier1-masked')).toContain('লুকিয়ে');
    expect(tierBn('tier2-pass')).toContain('সরাসরি');
  });
});
