import { NocturneTabs } from '../ui/nocturne/NocturnePrimitives';

export type TabItem<T extends string> = { key: T; label: string };

/** Shared tab bar — SUMONIX Nocturne underline tabs (same props every older screen already passes). */
export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  return <NocturneTabs items={[...items]} value={value} onChange={(k) => { if (k !== value) onChange(k); }} />;
}
