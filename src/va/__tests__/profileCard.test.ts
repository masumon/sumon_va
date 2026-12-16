import { describe, expect, test } from '@jest/globals';
import {
  PROFILE_DEFAULTS, SENSITIVE_TOPIC_OPTIONS, containsPolitics, editedDraftTeachingNote,
  profileFromContact, profilePatchBody, teachPayload,
} from '../profileCard';

describe('profileCard (Phase 1/3 — প্রোফাইল কার্ড + শেখাও)', () => {
  test('প্রোফাইল পড়া: চেনা মান নেওয়া হয়, অচেনা মান ডিফল্টে ফেরে', () => {
    const p = profileFromContact({
      profile: { lang: 'sylheti', tone: 'warm', reply_length: 'short', reply_timing: 'later', sensitive_topics: ['money'] },
      lang: 'bn',
      calls_him: 'ভাই',
    });
    expect(p.lang).toBe('sylheti');
    expect(p.tone).toBe('warm');
    expect(p.replyLength).toBe('short');
    expect(p.replyTiming).toBe('later');
    expect(p.address).toBe('ভাই');
    expect(p.sensitiveTopics).toEqual(['money']);
    const bad = profileFromContact({ profile: { lang: 'xx', tone: 'nope' } });
    expect(bad.lang).toBe('auto');  // not chosen → learned from the chats
    expect(bad.tone).toBe('auto');
    expect(profileFromContact({})).toEqual(PROFILE_DEFAULTS);
  });

  test('ভাষা: বেছে না নিলে "নিজে বুঝে নেবে" — আগের বাছাই মুছে যায়, শেষ বার্তার আন্দাজ বাছাই নয়', () => {
    expect(profileFromContact({ lang: 'en' }).lang).toBe('auto');
    const r = profilePatchBody({ ...PROFILE_DEFAULTS, lang: 'auto' });
    expect(r.ok && r.body.lang).toBeNull();
    const s = profilePatchBody({ ...PROFILE_DEFAULTS, lang: 'sylheti' });
    expect(s.ok && s.body.lang).toBe('sylheti');
  });

  test('রাজনীতি কোথাও নয় — প্রোফাইলেও না, শেখানোতেও না', () => {
    expect(containsPolitics('রাজনীতি নিয়ে কথা বলবে না')).toBe(true);
    expect(containsPolitics('দাম নিয়ে কথা বলবে না')).toBe(false);
    expect(profilePatchBody({ ...PROFILE_DEFAULTS, sensitiveTopics: ['রাজনীতি'] }).ok).toBe(false);
    expect(profilePatchBody({ ...PROFILE_DEFAULTS, address: 'ভাই' }).ok).toBe(true);
    expect(teachPayload({ personName: 'কয়েস', text: 'রাজনীতি নিয়ে কথা বলবে না', category: 'family', scope: 'BOTH' }).ok).toBe(false);
    expect(SENSITIVE_TOPIC_OPTIONS.some((o) => containsPolitics(o.bn))).toBe(false);
  });

  test('শেখাও: আগের teach এন্ডপয়েন্টের আকৃতি, নামসহ নিয়ম', () => {
    const r = teachPayload({ personName: 'কয়েস ভাই', text: 'ছোট বাংলা উত্তর দেবে', category: 'family', scope: 'PERSONAL' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.body.category).toBe('person_note');
      expect(r.body.rule_text).toContain('কয়েস ভাই');
      expect(r.body.context_scope).toBe('PERSONAL');
    }
    expect(teachPayload({ personName: 'কয়েস', text: '  ', category: 'family', scope: 'BOTH' }).ok).toBe(false);
  });

  test('বদলানো খসড়া শেখার সংকেত হিসেবে চিহ্নিত', () => {
    expect(editedDraftTeachingNote(true)).toContain('শিখছে');
  });
});
