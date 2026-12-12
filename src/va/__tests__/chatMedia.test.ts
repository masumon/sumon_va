import { describe, expect, test } from '@jest/globals';
import {
  chatMediaKind,
  extractUrls,
  isGenericMediaText,
  linkPreview,
  mediaAvailability,
  mediaSizeText,
  mediaUnavailableText,
  voiceTextParts,
} from '../chatMedia';

describe('chatMedia — সৎ মিডিয়া অবস্থা', () => {
  test('kind চেনা', () => {
    expect(chatMediaKind('audio')).toBe('audio');
    expect(chatMediaKind('voice')).toBe('audio');
    expect(chatMediaKind('image')).toBe('image');
    expect(chatMediaKind('video')).toBe('video');
    expect(chatMediaKind('document')).toBe('doc');
    expect(chatMediaKind('text')).toBe('other');
    expect(chatMediaKind(null)).toBe('other');
  });

  test('media_id না থাকলে missing — ভুয়া play নয়', () => {
    expect(mediaAvailability({ mediaId: null })).toEqual({ state: 'missing' });
    expect(mediaAvailability({ mediaId: '  ' })).toEqual({ state: 'missing' });
    expect(mediaUnavailableText('audio', { state: 'missing' }, true)).toContain('পাওয়া যায়নি');
    expect(mediaUnavailableText('image', { state: 'missing' }, true)).toContain('ছবিটি');
  });

  test('মেয়াদ পেরোলে expired, আগেই সৎ কথা', () => {
    const now = new Date('2026-12-12T00:00:00Z');
    expect(mediaAvailability({ mediaId: 'm1', mediaExpiresAt: '2026-12-11T00:00:00Z', now }))
      .toEqual({ state: 'expired' });
    expect(mediaAvailability({ mediaId: 'm1', mediaExpiresAt: '2026-12-20T00:00:00Z', now }))
      .toEqual({ state: 'ready' });
    expect(mediaUnavailableText('video', { state: 'expired' }, true)).toContain('মেয়াদ শেষ');
  });

  test('আনা ব্যর্থ হলে failed + আবার চেষ্টার কথা', () => {
    const a = mediaAvailability({ mediaId: 'm1', loadError: 'আনা যায়নি' });
    expect(a).toEqual({ state: 'failed', reason: 'আনা যায়নি' });
    if (a.state === 'failed') {
      expect(mediaUnavailableText('audio', a, true)).toContain('আবার চেষ্টা');
    }
  });

  test('ভয়েসের লেখা: পুরো কথা + আলাদা সারাংশ, একই হলে দুইবার নয়', () => {
    expect(voiceTextParts({ transcript: 'আমি কাল আসমু', body: 'কাল আসবেন বলেছেন' }))
      .toEqual({ transcript: 'আমি কাল আসমু', summary: 'কাল আসবেন বলেছেন' });
    expect(voiceTextParts({ transcript: 'একই কথা', body: 'একই কথা' }).summary).toBe('');
    expect(voiceTextParts({ transcript: 'কথা', body: 'Voice message' }).summary).toBe('');
    expect(voiceTextParts({ transcript: null, body: '[ভয়েস বার্তা]' }))
      .toEqual({ transcript: '', summary: '' });
    expect(isGenericMediaText('Sent a photo')).toBe(true);
    expect(isGenericMediaText('দোকানের ছবি পাঠিয়েছেন')).toBe(false);
  });

  test('লিংক preview: ওয়েবসাইট + লিংকের নিজের শিরোনাম', () => {
    const p = linkPreview('https://www.example.com/news/today-price-list.html');
    expect(p.host).toBe('example.com');
    expect(p.title).toBe('Today price list');
    expect(linkPreview('https://youtube.com/watch?v=abc').title).toBe('Watch');
    expect(linkPreview('https://example.com/').title).toBe('Example');
    expect(extractUrls('দেখুন https://a.com/x, আর www.b.com/y।'))
      .toEqual(['https://a.com/x', 'https://www.b.com/y']);
  });

  test('আকার জানা থাকলেই, বাংলায়', () => {
    expect(mediaSizeText(null, true)).toBe('');
    expect(mediaSizeText(2048, true)).toContain('২ কিলোবাইট');
    expect(mediaSizeText(3 * 1024 * 1024, true)).toContain('৩');
    expect(mediaSizeText(3 * 1024 * 1024, false)).toContain('MB');
  });
});
