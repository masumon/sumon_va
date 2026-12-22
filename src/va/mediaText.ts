import { num } from './bd';

/**
 * WhatsApp/phone notifications arrive in the phone's language ("📷 Sent a photo",
 * "🎤 Sent a voice message (0:04)"). The owner's screens are Bangla only, so each line of a
 * message/preview is translated here. Anything not recognised is returned unchanged.
 */
const n = (v: string | number) => num(Number(v), true);

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const toAscii = (v: string) => v.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

/** "৬৩ সেকেন্ড" → "১ মিনিট ৩ সেকেন্ড" (only a bare seconds count of 60 or more is changed). */
export function callDuration(text: string): string {
  return text.replace(/(?<![০-৯0-9]\s*মিনিট\s*)([০-৯0-9]+)\s*সেকেন্ড/gu, (all, raw: string) => {
    const sec = Number(toAscii(raw));
    if (!Number.isFinite(sec) || sec < 60) return all;
    const m = Math.floor(sec / 60);
    const r = sec % 60;
    return r ? `${n(m)} মিনিট ${n(r)} সেকেন্ড` : `${n(m)} মিনিট`;
  });
}

function oneLine(line: string): string {
  const clean = line.trim();
  if (!clean) return line;
  // The server's own placeholders for Cloud-API media ("[image]", "[audio]" …) — owner 2026-12-22.
  const br = clean.match(/^\[(image|photo|audio|voice|video|document|sticker|location|contacts?|reaction|unsupported)\]$/i);
  if (br) {
    const k = br[1]!.toLowerCase();
    return k === 'image' || k === 'photo' ? '📷 ছবি' : k === 'audio' || k === 'voice' ? '🎤 ভয়েস বার্তা' : k === 'video' ? '🎥 ভিডিও'
      : k === 'document' ? '📄 ফাইল' : k === 'sticker' ? 'স্টিকার' : k === 'location' ? '📍 অবস্থান' : k === 'reaction' ? 'রিঅ্যাকশন'
        : k.startsWith('contact') ? '👤 পরিচিতি' : 'এমন বার্তা যা এখানে দেখানো যায় না';
  }
  // #59: the phone's call record ("[আপনি WhatsApp কল করেছেন · কথা: প্রায় ৬৩ সেকেন্ড]") — no brackets, minutes for 60+ seconds.
  const call = clean.match(/^\[([^\[\]]*(?:কল|call)[^\[\]]*)\]$/iu);
  if (call) return '📞 ' + callDuration(call[1]!.trim());
  const voice = clean.match(/^(?:🎤\s*)?(?:Sent a )?(?:voice message|audio)\s*(?:\((\d+):(\d{1,2})\))?$/i);
  if (voice) return voice[1] ? `🎤 ভয়েস বার্তা (${n(voice[1])}:${n(voice[2]!.padStart(2, '0')).padStart(2, '০')})` : '🎤 ভয়েস বার্তা';
  const pv = clean.match(/^(?:📷\s*)?Sent\s+(\d+)\s+photos?,\s*(\d+)\s+videos?$/i);
  if (pv) return `📷 ${n(pv[1]!)}টি ছবি ও ${n(pv[2]!)}টি ভিডিও পাঠানো হয়েছে`;
  const sp = clean.match(/^(?:📷\s*)?Sent\s+(\d+)\s+photos?$/i);
  if (sp) return `📷 ${n(sp[1]!)}টি ছবি পাঠানো হয়েছে`;
  const sv = clean.match(/^(?:🎥\s*)?Sent\s+(\d+)\s+videos?$/i);
  if (sv) return `🎥 ${n(sv[1]!)}টি ভিডিও পাঠানো হয়েছে`;
  if (/^(?:📷\s*)?(?:Sent a )?photo$/i.test(clean)) return '📷 ছবি পাঠানো হয়েছে';
  if (/^(?:🎥\s*)?(?:Sent a )?video$/i.test(clean)) return '🎥 ভিডিও পাঠানো হয়েছে';
  if (/^(?:Sent a )?sticker$/i.test(clean)) return 'স্টিকার পাঠানো হয়েছে';
  if (/^(?:📄\s*)?(?:Sent a )?document$/i.test(clean)) return '📄 নথি পাঠানো হয়েছে';
  if (/^(?:Sent a )?GIF$/i.test(clean)) return 'GIF পাঠানো হয়েছে';
  if (/^(?:📍\s*)?(?:Sent a )?location$/i.test(clean)) return '📍 অবস্থান পাঠানো হয়েছে';
  if (/^(?:👤\s*)?(?:Sent a )?contact$/i.test(clean)) return '👤 পরিচিতি পাঠানো হয়েছে';
  if (/^(?:\S.*\s)?posted a photo\.?$/i.test(clean)) return '📷 একটি ছবি পোস্ট করেছেন';
  if (/^(?:\S.*\s)?posted a video\.?$/i.test(clean)) return '🎥 একটি ভিডিও পোস্ট করেছেন';
  if (/^(?:📎\s*)?Sent an attachment\.?$/i.test(clean)) return '📎 একটি ফাইল পাঠানো হয়েছে';
  // WhatsApp-এর "Strict account settings" চালু থাকলে অচেনা লোকের ফাইল আটকে যায়।
  if (/^(?:📄\s*)?Attachment blocked by strict account settings\.?$/i.test(clean)) return '📄 একটি ফাইল এসেছিল — WhatsApp-এর কড়া নিরাপত্তা সেটিং সেটি আটকে দিয়েছে';
  const mc = clean.match(/^(?:(\d+)\s+)?missed\s+(voice\s+|video\s+|audio\s+|group\s+)?calls?$/i);
  if (mc) return `${mc[1] ? `${n(mc[1])}টি ` : ''}${/video/i.test(mc[2] ?? '') ? 'মিসড ভিডিও কল' : 'মিসড কল'}`;
  if (/^(?:This message was deleted|You deleted this message)$/i.test(clean)) return 'বার্তাটি মুছে ফেলা হয়েছে';
  const mp = clean.match(/^(?:📷\s*)?(\d+)\s+photos?$/i);
  if (mp) return `📷 ${n(mp[1]!)}টি ছবি`;
  const mv = clean.match(/^(?:🎥\s*)?(\d+)\s+videos?$/i);
  if (mv) return `🎥 ${n(mv[1]!)}টি ভিডিও`;
  return line;
}

export function localizeMediaText(txt: string | null | undefined, bn = true): string {
  if (!txt || !bn) return txt ?? '';
  return txt.split('\n').map(oneLine).join('\n');
}
