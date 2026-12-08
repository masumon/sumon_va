/**
 * চ্যাটের নিচে যাওয়ার তীর (WhatsApp-স্টাইল) + ⋮ মেনুর ডান-উপরের অবস্থান।
 *
 * তীর: ব্যবহারকারী নিচে না থাকলেই দেখায়; চাপলে থ্রেডের একদম নিচে যায়।
 * "নিচে" মানে তল থেকে ১২০px-এর ভেতরে — নতুন বার্তা এলে তখনই নিজে নিচে যাওয়া উচিত,
 * নইলে পুরনো বার্তা পড়ার সময় স্ক্রিন লাফিয়ে যাবে।
 *
 * ⋮ মেনু: নিচ থেকে ওঠা শিট নয় — ডান-উপরে ছোট ড্রপডাউন (WhatsApp-এর মতো),
 * ⋮ বোতামের ঠিক নিচে বসে।
 */

export const SCROLL_DOWN_THRESHOLD_PX = 120;

/** তীর দেখাবে কি না — তল থেকে threshold-এর বেশি উপরে থাকলেই। */
export function shouldShowScrollDown(args: { offsetY: number; contentHeight: number; layoutHeight: number }): boolean {
  const distanceFromBottom = args.contentHeight - args.layoutHeight - args.offsetY;
  return distanceFromBottom > SCROLL_DOWN_THRESHOLD_PX;
}

/** নতুন বার্তা এলে নিজে নিচে যাওয়া উচিত কি না — শুধু আগে থেকেই নিচে থাকলে। */
export function shouldAutoScrollToBottom(args: { offsetY: number; contentHeight: number; layoutHeight: number }): boolean {
  const distanceFromBottom = args.contentHeight - args.layoutHeight - args.offsetY;
  return distanceFromBottom <= SCROLL_DOWN_THRESHOLD_PX;
}

/** ⋮ ড্রপডাউনের অবস্থান — safe-area-র নিচে, ডানদিকে, কমপ্যাক্ট চওড়া। */
export function menuAnchor(args: { insetsTop: number; screenWidth: number; screenHeight?: number }): {
  top: number;
  right: number;
  width: number;
  maxHeight: number;
} {
  const width = Math.min(300, Math.floor(args.screenWidth * 0.86));
  const top = args.insetsTop + 56;
  const rawMax = Math.floor(args.screenWidth * 1.15);
  const maxHeight = args.screenHeight && args.screenHeight > top + 160
    ? Math.min(rawMax, Math.floor(args.screenHeight - top - 16))
    : rawMax;
  return {
    top,
    right: 8,
    width,
    maxHeight,
  };
}
