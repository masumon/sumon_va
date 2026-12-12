/**
 * চ্যাটের মিডিয়া (ভয়েস/ছবি/ভিডিও/নথি/লিংক) — খাঁটি হিসাব, unit-tested।
 *
 * সৎ অবস্থার নিয়ম: যা সত্যিই আছে শুধু তাই চালানো/দেখানো যাবে।
 * মিডিয়া না থাকলে, মেয়াদ শেষ হলে বা আনা না গেলে ভুয়া play বোতাম নয় —
 * সহজ বাংলায় কারণ দেখাতে হবে। কোনো কিছু বানিয়ে বলা হয় না:
 * লিংকের শিরোনাম আসে লিংকের নিজের লেখা থেকে, বাইরে থেকে কিছু আনা হয় না।
 */

import { num } from './bd';

export type ChatMediaKind = 'audio' | 'image' | 'video' | 'doc' | 'other';

export function chatMediaKind(kind: string | null | undefined): ChatMediaKind {
  const k = (kind ?? '').trim().toLowerCase();
  if (k === 'audio' || k === 'voice') return 'audio';
  if (k === 'image' || k === 'photo' || k === 'sticker') return 'image';
  if (k === 'video') return 'video';
  if (k === 'doc' || k === 'document' || k === 'file') return 'doc';
  return 'other';
}

export type MediaAvailability =
  | { state: 'ready' }
  | { state: 'missing' }
  | { state: 'expired' }
  | { state: 'failed'; reason: string };

/**
 * এই বার্তার মিডিয়া এখন সত্যিই আনা যাবে কি না।
 * - media_id নেই → missing (মূলটি শুধু WhatsApp-এ আছে)
 * - মেয়াদের তারিখ পেরিয়ে গেছে → expired (আনার চেষ্টা করে ভুয়া আশা নয়)
 * - আগের চেষ্টা ব্যর্থ হয়েছে → failed (কারণসহ, আবার চেষ্টার সুযোগ থাকবে)
 */
export function mediaAvailability(input: {
  mediaId?: string | null;
  mediaExpiresAt?: string | null;
  loadError?: string | null;
  now?: Date;
}): MediaAvailability {
  if (!input.mediaId?.trim()) return { state: 'missing' };
  const exp = input.mediaExpiresAt ? new Date(input.mediaExpiresAt) : null;
  const now = input.now ?? new Date();
  if (exp && !Number.isNaN(exp.getTime()) && exp.getTime() <= now.getTime()) {
    return { state: 'expired' };
  }
  if (input.loadError?.trim()) return { state: 'failed', reason: input.loadError.trim() };
  return { state: 'ready' };
}

/** মিডিয়া না পাওয়ার সহজ বাংলা কথা — কী হয়েছে আর এখন কী করা যায়। */
export function mediaUnavailableText(
  kind: ChatMediaKind,
  avail: Exclude<MediaAvailability, { state: 'ready' }>,
  bn: boolean,
): string {
  const name = kind === 'audio'
    ? (bn ? 'ভয়েস বার্তাটি' : 'This voice message')
    : kind === 'image'
      ? (bn ? 'ছবিটি' : 'This photo')
      : kind === 'video'
        ? (bn ? 'ভিডিওটি' : 'This video')
        : kind === 'doc'
          ? (bn ? 'নথিটি' : 'This document')
          : (bn ? 'এটি' : 'This');
  if (!bn) {
    if (avail.state === 'expired') return `${name} is no longer available here — its time ran out. Please open WhatsApp to see it.`;
    if (avail.state === 'failed') return `${name} could not be brought here. You can try again.`;
    return `${name} is not available here — please open WhatsApp to see it.`;
  }
  if (avail.state === 'expired') return `${name} এখানে আর পাওয়া যাচ্ছে না — মেয়াদ শেষ হয়ে গেছে। WhatsApp খুলে দেখুন।`;
  if (avail.state === 'failed') return `${name} এখানে আনা যায়নি। আবার চেষ্টা করে দেখতে পারেন।`;
  return `${name} এখানে পাওয়া যায়নি — WhatsApp খুলে দেখুন।`;
}

/** সাধারণ placeholder লেখা কি না (এগুলো সারাংশ নয়, তাই আলাদা করে দেখানো হয় না)। */
const GENERIC_MEDIA_TEXT = /^(?:\[?(?:voice message|audio|photo|image|video|document|sticker|ভয়েস বার্তা|ছবি|ভিডিও|নথি|স্টিকার)\]?|sent (?:a )?(?:voice message|audio|photo|video|document|sticker)|\d+ (?:photos?|videos?))$/i;

export function isGenericMediaText(text: string | null | undefined): boolean {
  const t = (text ?? '').trim();
  return !t || GENERIC_MEDIA_TEXT.test(t);
}

/**
 * ভয়েসের নিচে দেখানোর লেখা: পুরো কথাটা (transcript) আর, আলাদা করে থাকলে,
 * সহজ কথায় সারাংশ (body)। দুটো একই হলে বা placeholder হলে সারাংশ দেখানো হয় না —
 * একই কথা দুইবার নয়, বানানো সারাংশও নয়।
 */
export function voiceTextParts(input: {
  transcript?: string | null;
  body?: string | null;
}): { transcript: string; summary: string } {
  const transcript = (input.transcript ?? '').trim();
  const body = (input.body ?? '').trim();
  const summary = body && body !== transcript && !isGenericMediaText(body) ? body : '';
  return { transcript, summary };
}

export type LinkPreview = { url: string; host: string; title: string };

const URL_REGEX = /((?:https?:\/\/|www\.)[^\s<>"{}|\\^`[\]]+)/gi;

export function extractUrls(text: string): string[] {
  if (!text) return [];
  const unique: string[] = [];
  for (const raw of text.match(URL_REGEX) ?? []) {
    const clean = raw.replace(/[),.!?;:।]+$/, '');
    const normalized = clean.startsWith('http') ? clean : `https://${clean}`;
    if (!unique.includes(normalized)) unique.push(normalized);
  }
  return unique.slice(0, 3);
}

/**
 * লিংকের preview: কোন ওয়েবসাইট (host) আর লিংকের নিজের পথ থেকে পড়া যায় এমন শিরোনাম।
 * বাইরের ওয়েবসাইটে গিয়ে শিরোনাম আনা হয় না — যা লিংকেই আছে, শুধু তাই সুন্দর করে দেখানো হয়।
 * পথে পড়ার মতো কিছু না থাকলে শিরোনাম হবে ওয়েবসাইটের নামটাই।
 */
export function linkPreview(url: string): LinkPreview {
  let host = url.slice(0, 32);
  let title = '';
  try {
    const u = new URL(url);
    host = u.hostname.replace(/^www\./, '');
    const segments = u.pathname.split('/').map((s) => {
      try { return decodeURIComponent(s); } catch { return s; }
    }).filter(Boolean);
    // শেষের অর্থবহ অংশটাই সাধারণত পাতার নাম; ফাইলের শেষাংশ (.html ইত্যাদি) বাদ।
    const last = [...segments].reverse().find((s) => /[a-zA-Z\u0980-\u09FF]/.test(s) && !/^\d+$/.test(s));
    if (last) {
      title = last
        .replace(/\.(html?|php|aspx?|jsp)$/i, '')
        .replace(/[-_+]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
    }
    if (!title) {
      const site = host.split('.')[0] ?? host;
      title = site.charAt(0).toUpperCase() + site.slice(1);
    }
  } catch {
    title = host;
  }
  return { url, host, title: title.slice(0, 80) };
}

/** ফাইলের আকার সহজ ভাষায় (জানা থাকলেই; না জানলে খালি — অনুমান নয়)। */
export function mediaSizeText(bytes: number | null | undefined, bn: boolean): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return bn ? 'খুব ছোট ফাইল' : 'Very small file';
  if (bytes < 1024 * 1024) {
    const kb = Math.max(1, Math.round(bytes / 1024));
    return bn ? `আকার প্রায় ${num(kb, true)} কিলোবাইট` : `About ${kb} KB`;
  }
  const mb = bytes / (1024 * 1024);
  const shown = mb >= 10 ? String(Math.round(mb)) : mb.toFixed(1);
  return bn ? `আকার প্রায় ${num(shown, true)} মেগাবাইট` : `About ${shown} MB`;
}
