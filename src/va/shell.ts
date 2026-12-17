import { create } from 'zustand';
import { setCustomModules, type CustomApp } from './modules';
import type { NocturneContext } from '../theme/nocturne';

export type HeadsUpConfig = {
  tone: NocturneContext;
  channel: string;
  title: string;
  body: string;
  act1: string;
  act2?: string;
  priority?: string;
  priv?: boolean;
  targetHref?: string;
};

type ShellStore = {
  drawer: boolean;
  tick: number;
  customApps: CustomApp[];
  searchOpen: boolean;
  guideOpen: boolean;
  controlOpen: boolean;
  logoutPromptOpen: boolean;
  loggingOut: boolean;
  forceOnboarding: boolean;
  headsUp: HeadsUpConfig | null;
  setCustomApps: (apps: CustomApp[]) => void;
  open: () => void;
  close: () => void;
  refresh: () => void;
  openSearch: () => void;
  openGuide: () => void;
  openControl: () => void;
  promptLogout: () => void;
  setLoggingOut: (v: boolean) => void;
  setForceOnboarding: (v: boolean) => void;
  closeOverlays: () => void;
  showHeadsUp: (cfg: HeadsUpConfig) => void;
  hideHeadsUp: () => void;
};

/** Central UI shell state: drawer, Nocturne bottom sheets, heads-up preview, 4-step setup & refresh tick. */
export const useShell = create<ShellStore>((set) => {
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let huTimer: ReturnType<typeof setTimeout> | null = null;
  return {
    drawer: false,
    tick: 0,
    customApps: [],
    searchOpen: false,
    guideOpen: false,
    controlOpen: false,
    logoutPromptOpen: false,
    loggingOut: false,
    forceOnboarding: false,
    headsUp: null,
    setCustomApps: (apps) => {
      setCustomModules(apps);
      set({ customApps: apps });
    },
    refresh: () => {
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        set((s) => ({ tick: s.tick + 1 }));
      }, 250);
    },
    open: () => set({ drawer: true }),
    close: () => set({ drawer: false }),
    openSearch: () => set({ searchOpen: true, guideOpen: false, controlOpen: false, drawer: false }),
    openGuide: () => set({ guideOpen: true, searchOpen: false, controlOpen: false, drawer: false }),
    openControl: () => set({ controlOpen: true, searchOpen: false, guideOpen: false, drawer: false }),
    promptLogout: () => set({ logoutPromptOpen: true, controlOpen: false, drawer: false }),
    setLoggingOut: (v) => set({ loggingOut: v, logoutPromptOpen: false }),
    setForceOnboarding: (v) => set({ forceOnboarding: v, drawer: false, controlOpen: false }),
    closeOverlays: () => set({ searchOpen: false, guideOpen: false, controlOpen: false, logoutPromptOpen: false }),
    showHeadsUp: (cfg) => {
      if (huTimer) clearTimeout(huTimer);
      set({ headsUp: cfg });
      huTimer = setTimeout(() => {
        huTimer = null;
        set({ headsUp: null });
      }, 5500);
    },
    hideHeadsUp: () => {
      if (huTimer) {
        clearTimeout(huTimer);
        huTimer = null;
      }
      set({ headsUp: null });
    },
  };
});
