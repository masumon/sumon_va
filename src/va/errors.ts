/**
 * Plain-language (Bangla) explanations for HTTP failures — pure functions, no native imports,
 * so they can be unit-tested (see src/va/__tests__/errors.test.ts).
 *
 * Audit F1 (2026-12-06): the app used to show the server's raw `detail` string verbatim, so
 * FastAPI's own English defaults ("Not Found", "Method Not Allowed") reached the owner as-is —
 * the famous English "Not Found" on the emulator's home screen. Rule now: a detail that is one
 * of the framework's default phrases (or not a string at all, e.g. a validation-error list) is
 * explained by `plainHttpError`; a detail the server wrote itself (our Bangla messages) passes
 * through unchanged.
 */

/** A failure the server did not explain, in plain words with what to do (no bare numbers for the owner). */
export function plainHttpError(status: number): string {
  if (status === 403) return 'এই কাজের অনুমতি এই ফোনের নেই।';
  if (status === 404) return 'জিনিসটা আর নেই (হয়তো আগেই মুছে গেছে বা পাঠানো হয়ে গেছে)। পাতাটা টেনে নতুন করে দেখুন।';
  if (status === 409) return 'একই কাজ এখন অন্য কোথাও চলছে, একটু পরে আবার চেষ্টা করুন।';
  if (status === 413) return 'লেখা বা ফাইলটা অনেক বড়, ছোট করে আবার দিন।';
  if (status === 422 || status === 400) return 'যা লেখা হয়েছে তা বোঝা যায়নি, ঠিক করে আবার দিন।';
  if (status === 429) return 'অনেকবার চাপা হয়েছে, এক মিনিট পর আবার চেষ্টা করুন।';
  if (status >= 500) return 'সহকারীর সিস্টেমে এখন সমস্যা হচ্ছে বা সহকারীর সিস্টেম জেগে উঠছে, এক মিনিট পর আবার চেষ্টা করুন।';
  return 'কাজটি হয়নি, একটু পরে আবার চেষ্টা করুন।';
}

/** FastAPI/Starlette's built-in detail phrases — never written by our own code, never shown raw. */
const FRAMEWORK_DETAILS = new Set(['Not Found', 'Method Not Allowed', 'Internal Server Error']);

/**
 * P0-2: patterns that mark a detail as a raw upstream/API error (Meta Graph, OAuth, …) rather
 * than the server's own words — e.g. "400 Unsupported get request. Object with ID '…' …".
 * Our server explains itself in Bangla; anything matching these is an upstream error leaking
 * through, so it is never shown to the owner.
 */
const API_ERROR_PATTERNS: RegExp[] = [
  /^\d{3}\s/, // "400 Unsupported get request…", "404 Not Found…"
  /Object with ID/i,
  /Unsupported/i,
  /Not Found/i,
  /does not exist/i,
  /GraphMethodException|OAuthException|Graph API/i,
  /\(#\d+\)/, // "(#100) Object with ID …"
  /Invalid OAuth/i,
  /Error validating/i,
];

/** True when a detail string looks like a raw upstream/API error instead of the server's own words. */
export function looksLikeApiError(detail: string): boolean {
  return API_ERROR_PATTERNS.some((p) => p.test(detail));
}

/** English details the shared server still writes (sign-in, device pairing) — said in plain Bangla on the owner's screen. */
const KNOWN_EN: [RegExp, string][] = [
  [/wrong app code/i, 'অ্যাপের কোডটি ভুল হয়েছে, আবার দেখে লিখুন।'],
  [/two-step sign-in is already on/i, 'দুই ধাপের সুরক্ষা আগে থেকেই চালু আছে।'],
  [/two-step sign-in is not on|set up two-step sign-in first/i, 'দুই ধাপের সুরক্ষা এখনো চালু করা হয়নি।'],
  [/only the main owner/i, 'এই কাজটি শুধু মূল মালিক করতে পারেন।'],
  [/device not recognised|device owner missing/i, 'এই ফোনটি চেনা যায়নি, আবার জোড়া লাগান।'],
  [/admin account not active/i, 'এই অ্যাকাউন্ট এখন বন্ধ আছে।'],
  [/user not found|admin not found/i, 'এই অ্যাকাউন্টটি পাওয়া যায়নি।'],
  [/too large/i, 'লেখা বা ফাইলটা অনেক বড়, ছোট করে আবার দিন।'],
  [/not configured|not set up/i, 'এই সংযোগটি এখনো চালু করা হয়নি।'],
  [/forbidden|bad secret|bad token|bad signature/i, 'এই কাজের অনুমতি এই ফোনের নেই।'],
  [/totp_required/i, 'অথেনটিকেটর অ্যাপের ৬ অঙ্কের কোড লাগবে।'],
];

const HAS_BANGLA = /[\u0980-\u09FF]/;

/** The message to show for an HTTP error: the server's own words when it explained itself (in Bangla), otherwise plain Bangla. */
export function resolveHttpErrorMessage(status: number, detail: unknown): string {
  if (typeof detail === 'string' && detail.trim() !== '' && !FRAMEWORK_DETAILS.has(detail.trim()) && !looksLikeApiError(detail)) {
    if (HAS_BANGLA.test(detail)) return detail;
    const known = KNOWN_EN.find(([re]) => re.test(detail));
    return known ? known[1] : plainHttpError(status);  // a bare English/technical phrase never reaches the owner
  }
  return plainHttpError(status);
}

/** Any error text for the owner's screen: Bangla passes through, a known English phrase is translated, anything else becomes a plain "did not work". */
export function ownerErrorText(msg: string | null | undefined, fallback = 'কাজটি হয়নি, একটু পরে আবার চেষ্টা করুন।'): string {
  const t = (msg ?? '').trim();
  if (!t) return fallback;
  if (HAS_BANGLA.test(t)) return t;
  const known = KNOWN_EN.find(([re]) => re.test(t));
  return known ? known[1] : fallback;
}
