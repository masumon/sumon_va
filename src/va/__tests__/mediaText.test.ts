import { describe, expect, it } from '@jest/globals';
import { localizeMediaText } from '../mediaText';

describe('localizeMediaText', () => {
  it('turns phone-app English labels into Bangla', () => {
    expect(localizeMediaText('Missed Audio Call')).toBe('মিসড কল');
    expect(localizeMediaText('Missed video call')).toBe('মিসড ভিডিও কল');
    expect(localizeMediaText('Sent a photo')).toBe('📷 ছবি পাঠানো হয়েছে');
    expect(localizeMediaText('posted a photo.')).toBe('📷 একটি ছবি পোস্ট করেছেন');
  });
  it('leaves a real sentence alone', () => {
    expect(localizeMediaText('ভাই কল দেন')).toBe('ভাই কল দেন');
  });
  it('explains a WhatsApp blocked attachment in Bangla', () => {
    expect(localizeMediaText('📄 Attachment blocked by Strict account settings')).toContain('কড়া নিরাপত্তা');
  });
});
