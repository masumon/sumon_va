/**
 * চ্যাট-থ্রেডের সতেজতা (Phase 10) — যুক্তিগুলো এক জায়গায়, যাতে পরীক্ষা করা যায়।
 *
 * ১) থ্রেড dedupe (আগে contact.tsx-এ ইনলাইন ছিল): একই kind + media_id + created_at
 *    হলে শুধু প্রথমটা দেখানো হয় — দেখতে একরকম লাগলেই লুকানো হয় না।
 * ২) ব্যাকগ্রাউন্ড-ফেরা সতেজতা: useLoad ইতিমধ্যে ফোকাসে + AppState 'active'-এ +
 *    inbox-changed-এ রিফ্রেশ করে (hooks.ts)। এই হেল্পার সেই নিয়মের সীমা বলে:
 *    শেষ লোডের পর ১৫ সেকেন্ডের বেশি পেরিয়ে গেলে ফিরে এসে আবার আনা উচিত।
 */

export type ThreadRow = { id: string; kind: string; media_id?: string | null; created_at?: string | null };

/** একই ছবি/ভয়েস দুইবার দেখালে একটা লুকাও — শুধু হুবহু মিললেই। */
export function dedupeThreadMessages<T extends ThreadRow>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((m) => {
    if (!m.media_id || !m.created_at) return true;
    const key = `${m.kind}|${m.media_id}|${m.created_at}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const CHAT_STALE_AFTER_MS = 15_000;

/** ব্যাকগ্রাউন্ড থেকে ফিরে থ্রেড আবার আনা উচিত কি না। */
export function needsRefreshOnReturn(args: { lastLoadedAtMs: number | null; nowMs: number; awayMs: number }): boolean {
  if (args.lastLoadedAtMs == null) return true;
  if (args.awayMs > 30_000) return true;
  return args.nowMs - args.lastLoadedAtMs > CHAT_STALE_AFTER_MS;
}
