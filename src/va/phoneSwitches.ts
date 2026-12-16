/**
 * ফোনের দুটি জরুরি সুইচের আসল অবস্থা — এক জায়গা থেকে পড়া হয় (PhoneSwitchesCard),
 * যাতে অনুমতি পাতা আর "সব ঠিক আছে কি না" পাতা দুটোতেই একই সত্য দেখায়।
 * accessibilityOn পুরোনো native বিল্ডে নাও থাকতে পারে (undefined) — তখন
 * isAccessibilityEnabled()-এর উত্তরটাই সত্য, অনুমান নয়।
 */
export type PhoneSwitchKey = 'accessibility' | 'battery';

export type PhoneSwitchState = {
  accessibilityOn: boolean;
  batteryOn: boolean;
  bothOn: boolean;
  missing: PhoneSwitchKey[];
};

export function phoneSwitchState(
  status: { accessibilityOn?: boolean; batteryExempt: boolean },
  accessibilityFallback?: boolean,
): PhoneSwitchState {
  const accessibilityOn = status.accessibilityOn ?? accessibilityFallback ?? false;
  const batteryOn = status.batteryExempt;
  const missing: PhoneSwitchKey[] = [];
  if (!accessibilityOn) missing.push('accessibility');
  if (!batteryOn) missing.push('battery');
  return { accessibilityOn, batteryOn, bothOn: missing.length === 0, missing };
}
