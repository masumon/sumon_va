import { describe, expect, it } from '@jest/globals';
import { callDuration, localizeMediaText } from '../mediaText';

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
  it('#59: a call record shows without brackets and 63 seconds as 1 minute 3 seconds', () => {
    expect(localizeMediaText('[আপনি WhatsApp কল করেছেন · কথা: প্রায় ৬৩ সেকেন্ড]')).toBe('📞 আপনি WhatsApp কল করেছেন · কথা: প্রায় ১ মিনিট ৩ সেকেন্ড');
    expect(callDuration('কথা: ২ মিনিট ৫ সেকেন্ড')).toBe('কথা: ২ মিনিট ৫ সেকেন্ড');
    expect(callDuration('কথা: ১২০ সেকেন্ড')).toBe('কথা: ২ মিনিট');
    expect(localizeMediaText('[image]')).toBe('📷 ছবি');
  });
});
