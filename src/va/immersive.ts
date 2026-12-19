/** Full-screen ("immersive") flag: a screen (e.g. the PC live screen) asks the app shell to hide its header. */
import { useSyncExternalStore } from 'react';

let on = false;
const listeners = new Set<() => void>();

export function setImmersive(v: boolean): void {
  if (on === v) return;
  on = v;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useImmersive = (): boolean => useSyncExternalStore(subscribe, () => on, () => false);
