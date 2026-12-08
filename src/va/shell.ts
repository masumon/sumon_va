import { create } from 'zustand';
import { setCustomModules, type CustomApp } from './modules';

/** Whether the side drawer is open. One tiny store so the header, the drawer and the layout agree. */
export const useShell = create<{ drawer: boolean; tick: number; customApps: CustomApp[]; setCustomApps: (apps: CustomApp[]) => void; open: () => void; close: () => void; refresh: () => void }>((set) => {
  // R4: refresh() is fired from several places at once (header sync, AutoSync on foreground, navigation) and every open
  // screen reloads on each tick — a burst of reloads that can swallow a tap landing in the middle of it. Coalesce a burst
  // into a single tick bump 250 ms later; a call while one is already pending is covered by that bump.
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  return {
  drawer: false,
  tick: 0,
  /** Apps the owner added himself. Setting them also makes them real modules (see modules.ts), so every screen can find them. */
  customApps: [],
  setCustomApps: (apps) => { setCustomModules(apps); set({ customApps: apps }); },
  /** Bumped by the header's refresh button: every open screen reloads. */
  refresh: () => {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      set((s) => ({ tick: s.tick + 1 }));
    }, 250);
  },
  open: () => set({ drawer: true }),
  close: () => set({ drawer: false }),
  };
});
