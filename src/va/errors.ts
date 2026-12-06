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
  if (status >= 500) return 'সার্ভারে এখন সমস্যা হচ্ছে বা সার্ভার জেগে উঠছে, এক মিনিট পর আবার চেষ্টা করুন।';
  return 'কাজটি হয়নি, একটু পরে আবার চেষ্টা করুন।';
}

/** FastAPI/Starlette's built-in detail phrases — never written by our own code, never shown raw. */
const FRAMEWORK_DETAILS = new Set(['Not Found', 'Method Not Allowed', 'Internal Server Error']);

/** The message to show for an HTTP error: the server's own words when it explained itself, otherwise the plain mapping. */
export function resolveHttpErrorMessage(status: number, detail: unknown): string {
  if (typeof detail === 'string' && detail.trim() !== '' && !FRAMEWORK_DETAILS.has(detail.trim())) return detail;
  return plainHttpError(status);
}
