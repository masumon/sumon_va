/**
 * নতুন নকশা (২০২৬-১২-১৬): হোমের "আপনার সিদ্ধান্ত লাগবে" তালিকা আর সব পাতায় একই
 * "সহকারী চালু/বন্ধ/থামানো" — এমুলেটরে ধরা পড়া গরমিল যেন আর না ফেরে।
 */
import { describe, expect, test } from '@jest/globals';
import { brandFromLabel } from '../brandLabel';
import { decisionList } from '../homeDecisions';
import { assistantPower, identLine } from '../labels';
import type { Contact } from '../api';

const person = (id: string, extra: Partial<Contact> = {}): Contact => ({
  id, channel: 'whatsapp', category: null, tags: [], phone: id, name: id, relation: null, mode: 'inherit', engine: 'combined',
  is_vip: false, is_family: false, is_blocked: false, state: 'assistant', priority: 3,
  need: null, summary: null, unread: 0, last_message_at: null, preview: '', ...extra,
} as Contact);

describe('আপনার সিদ্ধান্ত লাগবে', () => {
  test('পরিবার (না-পড়া) আগে, তারপর জরুরি, তারপর তৈরি উত্তর', () => {
    const out = decisionList(
      [person('ma', { is_family: true, unread: 2 })],
      [person('rahim', { priority: 1, unread: 1 })],
      [person('karim', { draft_id: 'd1', draft_body: 'জি' })],
    );
    expect(out.map((x) => x.id)).toEqual(['ma', 'rahim', 'karim']);
  });

  test('একজন মানুষ দুই তালিকায় থাকলেও কার্ড একটাই', () => {
    const rahim = person('rahim', { priority: 1, unread: 1, draft_id: 'd1', draft_body: 'জি' });
    const out = decisionList([], [rahim], [rahim, person('karim', { draft_id: 'd2' })]);
    expect(out.map((x) => x.id)).toEqual(['rahim', 'karim']);
  });

  test('পরিবারের কেউ সব পড়ে ফেললে তার কার্ড আসে না; পরিবার জরুরি তালিকায় দ্বিতীয়বার আসে না', () => {
    const ma = person('ma', { is_family: true, unread: 0, priority: 1 });
    expect(decisionList([ma], [ma], [])).toEqual([]);
  });

  test('কিছু না থাকলে খালি তালিকা', () => {
    expect(decisionList([], [], [])).toEqual([]);
  });
});

describe('সহকারী চালু/বন্ধ — সব পাতায় একই উত্তর', () => {
  test('জরুরি থামানো চালু থাকলে মূল সুইচ চালু থাকলেও "থামানো"', () => {
    expect(assistantPower({ enabled: true, emergency_stop: true, mode: 'auto' })).toBe('stopped');
  });
  test('মূল সুইচ বন্ধ = বন্ধ', () => {
    expect(assistantPower({ enabled: false, mode: 'auto' })).toBe('off');
  });
  test('চালু + নিজে উত্তর = auto; চালু + শুধু খসড়া = drafts', () => {
    expect(assistantPower({ enabled: true, emergency_stop: false, mode: 'auto' })).toBe('auto');
    expect(assistantPower({ enabled: true, mode: 'shadow' })).toBe('drafts');
  });
  test('হিসাব আসার আগে = loading (চালু বা বন্ধ কিছুই দাবি করে না)', () => {
    expect(assistantPower(null)).toBe('loading');
    expect(assistantPower(undefined)).toBe('loading');
  });
});


describe('brandFromLabel (logo instead of app name in a bubble)', () => {
  test('knows the common apps', () => {
    expect(brandFromLabel('WhatsApp')).toBe('whatsapp');
    expect(brandFromLabel('WhatsApp Business')).toBe('whatsapp-business');
    expect(brandFromLabel('SMS')).toBe('sms');
    expect(brandFromLabel(' Facebook ')).toBe('facebook');
    expect(brandFromLabel('imo')).toBe('imo');
  });
  test('keeps words for unknown or mixed sources', () => {
    expect(brandFromLabel('WhatsApp · SMS')).toBeNull();
    expect(brandFromLabel('ফোন অ্যাপ')).toBeNull();
    expect(brandFromLabel('')).toBeNull();
    expect(brandFromLabel(null)).toBeNull();
  });
});


describe('identLine (no name repeated as a "number")', () => {
  test('a real number or e-mail is shown, the name again is not', () => {
    expect(identLine({ name: 'S AHMED', phone: 'notif:com.whatsapp:8801619882773' })).toBe('8801619882773');
    expect(identLine({ name: 'Replit', phone: 'email:noreply@replit.com' })).toBe('noreply@replit.com');
    expect(identLine({ name: 'MUMAIN AHMED', phone: 'notif:com.google.android.gm:MUMAIN AHMED' })).toBe('');
    expect(identLine({ name: 'Karim', phone: 'notif:com.facebook.orca:Karim' })).toBe('');
  });
});
