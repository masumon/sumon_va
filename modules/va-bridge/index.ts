import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

export type BridgeStatus = {
  paired: boolean;
  notificationAccess: boolean;
  allFilesAccess?: boolean;
  smsReceive: boolean;
  smsSend: boolean;
  phoneState: boolean;
  callLog: boolean;
  postNotifications: boolean;
  batteryExempt: boolean;
  /** Accessibility auto-send service (VaAutoSendService) on? Optional: older native builds do not report it (undefined = ask isAccessibilityEnabled()). */
  accessibilityOn?: boolean;
  /** Android 13+: sideloaded app, "restricted settings" not yet allowed (switches greyed out). */
  restrictedBlocked?: boolean;
  dndAccess: boolean;
  serviceAlive: boolean;
  queued: number;
  lastOk: number;
  lastError: string | null;
  pollSeconds: number;
  packages: string[];
  accountName: string | null;
  accountEmail: string | null;
  activity: boolean;
  alertUrgent: number;
  alertImportant: number;
  alertNormal: number;
  alertVolume: number;
  location: boolean;
  contacts: boolean;
  /** Legacy, optional: native no longer reports it (surgical audit 2026-12-11) — no storage
   *  permission is declared by design, shared media arrives via granted content:// URIs, so
   *  the old required key could only ever be false. Readers must treat missing as "not needed". */
  storage?: boolean;
  exactAlarm: boolean;
  fullScreen: boolean;
  /** READ_SMS granted (old SMS can be brought in). */
  smsRead?: boolean;
  /** CALL_PHONE granted (direct SIM call allowed). */
  callPhone?: boolean;
  /** BLUETOOTH_CONNECT granted (earbud/headset briefing allowed). */
  bluetooth?: boolean;
  /** The device-admin guard is on. */
  deviceAdmin?: boolean;
  biometricStrong?: boolean;
  strongBox?: boolean;
  /**
   * Notification listener health. Optional because an older native build does not report them
   * (undefined = unknown, not "disconnected"). `listenerConnected` is live truth for the current
   * process; the timestamps/kind are persisted natively and survive restarts (0/null = never).
   * `listenerLastEventAt` is throttled natively to about one write a minute for posted/removed,
   * so it proves recent activity, not the exact last notification.
   */
  listenerConnected?: boolean;
  /** Epoch ms the listener last connected. */
  listenerConnectedAt?: number;
  /** Epoch ms the listener last disconnected. */
  listenerDisconnectedAt?: number;
  /** Epoch ms of the last recorded listener event. */
  listenerLastEventAt?: number;
  listenerLastEvent?: 'connected' | 'disconnected' | 'posted' | 'removed' | null;
  /**
   * Honest call/SMS capture truth. Optional: older native builds do not report
   * them (undefined = unknown). Outgoing SMS needs READ_SMS, outgoing SIM calls
   * need READ_CALL_LOG, WhatsApp answered/outgoing calls need notification
   * access. `captureOwnWhatsAppSent` is always false: the owner's own sent
   * WhatsApp messages produce no notification, so they are only seen when a
   * chat notification happens to show them.
   */
  captureOutgoingSms?: boolean;
  captureOutgoingCall?: boolean;
  captureWhatsAppCall?: boolean;
  captureOwnWhatsAppSent?: boolean;
};

/** Result of the native streaming file hash. On failure `error` is a stable code
 *  ('empty-path' | 'unsupported-path' | 'file-not-found' | 'open-failed' | 'read-failed:<class>'). */
export type FileHashResult = { ok: boolean; sha256?: string; bytes?: number; error?: string };

type Native = {
  getStatus(): BridgeStatus;
  pair(base: string, code: string, name: string): Promise<{ ok: boolean; error?: string }>;
  unpair(): boolean;
  setSecure(on: boolean): boolean;
  loginPassword(base: string, email: string, password: string, totp: string | null, name: string): Promise<LoginResult>;
  loginRequest(base: string, email: string): Promise<{ ok: boolean; error?: string }>;
  installedApps(): { pkg: string; label: string }[];
  openChat(pkg: string, name: string, text: string): { how: 'chat' | 'share' | 'app' | 'none'; hasNumber: boolean };
  hasReplyBox(key: string): boolean;
  phoneNumberFor(name: string): string;
  sendDirectSms(phoneOrName: string, text: string): { ok: boolean; number?: string; error?: string };
  callDirect(phoneOrName: string): { ok: boolean; number?: string; error?: string };
  isAccessibilityEnabled(): boolean;
  openAccessibilitySettings(): boolean;
  autoSendInApp(pkg: string, name: string, text: string): { armed: boolean; how: 'chat' | 'share' | 'app' | 'none'; hasNumber?: boolean; reason?: string };
  loginTelegramRequest(base: string, name: string): Promise<{ ok: boolean; requestId?: string; code?: string; expiresIn?: number; error?: string }>;
  loginTelegramPoll(base: string, requestId: string): Promise<{ ok: boolean; status: 'pending' | 'approved' | 'denied' | 'expired' | 'used' | 'error'; name?: string }>;
  loginVerify(base: string, email: string, code: string, totp: string | null, name: string): Promise<{ ok: boolean; needTotp?: boolean; name?: string; error?: string }>;
  addListener(event: 'inboxChanged', listener: (ev: { at: number }) => void): { remove(): void };
  addListener(event: 'audioState', listener: (ev: { playing?: boolean; at?: number }) => void): { remove(): void };
  addListener(event: 'voiceLive', listener: (ev: VoiceLiveEvent) => void): { remove(): void };
  addListener(event: 'pcmChunk', listener: (ev: { data?: string }) => void): { remove(): void };
  startPcmDuplex?(): boolean;
  stopPcmDuplex?(): boolean;
  playPcmChunk?(b64: string): boolean;
  stopPcmPlayback?(): boolean;
  request(method: string, path: string, body: string | null): Promise<{ status: number; body: string }>;
  flush(): Promise<boolean>;
  startService(): boolean;
  stopService(): boolean;
  /** Seconds the phone has been still and untouched (nobody carrying or using it). */
  stillFor(): number;
  setPackages(list: string[]): boolean;
  setPollSeconds(seconds: number): boolean;
  testAlert(): boolean;
  isInstalled(pkg: string): boolean;
  setAlertLevels(urgent: number, important: number, normal: number, volume: number): boolean;
  testAlertLevel(level: number, volume: number): boolean;
  playSound?(kind: 'tap' | 'type' | 'send' | 'normal' | 'success' | 'warn' | 'urgent'): boolean;
  notify(target: string, body: string, id: string): boolean;
  openNotificationAccess(): boolean;
  openDndAccess(): boolean;
  openAllFilesAccess(): boolean;
  openBatterySettings(): boolean;
  /** Vivo ব্যাটারি ব্যবহারের পাতা (High background power খুঁজতে) — ছাড়ের অনুরোধ নয়। */
  openBatteryUsageSettings(): boolean;
  /** Vivo "High background power" পাতা — সঠিক Vivo পাতা খুললে true, না মিলে ব্যাটারি ব্যবহারের পাতায় পড়লে false। */
  openVivoBackgroundPowerSettings?(): boolean;
  /** Vivo অটোস্টার্ট পাতা — সঠিক পাতা খুললে true, না মিলে অ্যাপের তথ্যের পাতায় পড়লে false। */
  openAutostartSettings?(): boolean;
  /** আঙুলের ছাপ/মুখ সেট করার পাতা (API 30+), না থাকলে নিরাপত্তা সেটিংস। */
  openBiometricEnroll?(): boolean;
  /** এই অ্যাপের নিজের নোটিফিকেশন সেটিংস (API 26+)। */
  openAppNotificationSettings?(): boolean;
  openAppSettings(): boolean;
  openExactAlarmSettings(): boolean;
  openFullScreenSettings(): boolean;
  smsHistory(days: number, limit: number): Promise<string>;
  requestDeviceAdmin(): boolean;
  startVoiceInput(lang: string): Promise<{ ok: boolean; text?: string; error?: string }>;
  startLiveListen?(lang: string, pauseMs: number): Promise<{ ok: boolean; text?: string; error?: string }>;
  stopLiveListen?(): boolean;
  setSpeechVoice?(gender: string): boolean;
  cancelLiveListen?(): boolean;
  thermalStatus(): number;
  isFcmWakeAvailable(): boolean;
  isLlamaAvailable(): boolean;
  setFcmWake(on: boolean): boolean;
  // Optional: present in current native builds, absent in older ones. Wrappers below check before calling.
  passkeyLogin?(base: string, name: string): Promise<PasskeyResult>;
  passkeyRegister?(base: string): Promise<PasskeyResult>;
  alertHistory?(): AlertHistoryItem[];
  clearAlertHistory?(): boolean;
  hasSharedMedia?(): boolean;
  readSharedMedia?(): Promise<SharedMediaResult | null>;
  readMediaUri?(uri: string, mimeHint: string): Promise<SharedMediaResult>;
  readChatFile?(uri: string): Promise<{ ok: boolean; text?: string; error?: string }>;
  speakBriefing?(text: string, preferBluetooth: boolean): Promise<boolean>;
  playAudioBase64?(dataB64: string, mime: string): Promise<{ ok: boolean; durationMs?: number; error?: string }>;
  stopAudio?(): boolean;
  hashFileSha256?(path: string): Promise<FileHashResult>;
  deviceMemory?(): DeviceMemory;
};

/** Live voice talk events: the real stage, the voice level (0..1) and the words understood so far. */
export type VoiceLiveEvent = { type: 'ready' | 'speech' | 'pause' | 'level' | 'partial' | 'end'; level?: number; text?: string };

/** RAM + free space of this phone (bytes), used to pick an on-phone model that fits. */
export type DeviceMemory = { totalRam: number; availRam: number; lowRam: boolean; freeStorage: number; cores: number; abi: string; fastCores?: number; maxMhz?: number };

// Optional, like device-state: null in tests and in any build without the native side.
const native = requireOptionalNativeModule<Native>('VaBridge');

export const bridgeAvailable = native != null;

export const emptyStatus: BridgeStatus = {
  paired: false, notificationAccess: false, smsReceive: false, smsSend: false, phoneState: false, callLog: false,
  postNotifications: false, batteryExempt: false, accessibilityOn: false, dndAccess: false, serviceAlive: false, queued: 0, lastOk: 0,
  lastError: null, pollSeconds: 20, packages: [], accountName: null, accountEmail: null, activity: false, alertUrgent: 3, alertImportant: 2, alertNormal: 1, alertVolume: 3, location: false, contacts: false, exactAlarm: false, fullScreen: false,
  listenerConnected: false, listenerConnectedAt: 0, listenerDisconnectedAt: 0, listenerLastEventAt: 0, listenerLastEvent: null,
};

export const getStatus = (() => {
  return () => {
    try { return native ? native.getStatus() : emptyStatus; } catch { return emptyStatus; }
  };
})();

export const startVoiceInput = (lang = 'bn-BD'): Promise<{ ok: boolean; text?: string; error?: string }> =>
  native ? native.startVoiceInput(lang) : Promise.resolve({ ok: false, error: 'এই ফোনে ভয়েস ইনপুট নেই' });

export const pair = (base: string, code: string, name: string) =>
  native ? native.pair(base, code, name) : Promise.resolve({ ok: false, error: 'এই বিল্ডে ফোন-মডিউল নেই' });

export const loginPassword = (base: string, email: string, password: string, totp: string | null, name: string): Promise<LoginResult> =>
  native ? native.loginPassword(base, email, password, totp, name) : Promise.resolve({ ok: false, error: 'এই বিল্ডে ফোন-মডিউল নেই' });

export const loginRequest = (base: string, email: string) =>
  native ? native.loginRequest(base, email) : Promise.resolve({ ok: false, error: 'এই বিল্ডে ফোন-মডিউল নেই' });

export type LoginResult = { ok: boolean; needTotp?: boolean; name?: string; error?: string };

/** Password-free sign-in: ask, then wait for the owner's tap in his Telegram bot. */
export const loginTelegramRequest = (base: string, name: string) =>
  native ? native.loginTelegramRequest(base, name) : Promise.resolve({ ok: false, error: 'এই বিল্ডে ফোন-মডিউল নেই' } as { ok: boolean; requestId?: string; code?: string; expiresIn?: number; error?: string });

export const loginTelegramPoll = (base: string, requestId: string) =>
  native ? native.loginTelegramPoll(base, requestId) : Promise.resolve({ ok: false, status: 'error' as const });

export const loginVerify = (base: string, email: string, code: string, totp: string | null, name: string): Promise<LoginResult> =>
  native ? native.loginVerify(base, email, code, totp, name) : Promise.resolve({ ok: false, error: 'এই বিল্ডে ফোন-মডিউল নেই' });

/** Called the moment the server says something changed (a new message, a draft, an alert). Returns an unsubscribe function. */
export function onInboxChanged(listener: () => void): () => void {
  try {
    const sub = native?.addListener('inboxChanged', listener);
    return () => { try { sub?.remove(); } catch { /* already gone */ } };
  } catch { return () => {}; }
}

/** Live voice talk (needs the microphone permission). Resolves when he has really finished: a breath or "আ… উ…" shorter
 *  than pauseMs keeps listening. ok:false + error 'no_permission' / 'no_service' → fall back to startVoiceInput. */
export const startLiveListen = (lang = 'bn-BD', pauseMs = 2600): Promise<{ ok: boolean; text?: string; error?: string }> =>
  native?.startLiveListen ? native.startLiveListen(lang, pauseMs) : Promise.resolve({ ok: false, error: 'no_service' });
/** Which of the phone's own Bangla voices to use when the server voice is not there: 'female' or 'male'. */
export const setSpeechVoice = (gender: 'female' | 'male'): void => { try { native?.setSpeechVoice?.(gender); } catch { /* older build */ } };
/** "I have finished": hand back what was heard so far. */
export const stopLiveListen = (): void => { try { native?.stopLiveListen?.(); } catch { /* not running */ } };
/** Close the mic without using the words (screen closed). */
export const cancelLiveListen = (): void => { try { native?.cancelLiveListen?.(); } catch { /* not running */ } };

export function onVoiceLive(listener: (ev: VoiceLiveEvent) => void): () => void {
  try {
    const sub = native?.addListener('voiceLive', listener);
    return () => { try { sub?.remove(); } catch { /* already gone */ } };
  } catch { return () => {}; }
}

/** Called when native audio playback starts, finishes, errors, or is stopped. */
export function onAudioState(listener: (playing: boolean) => void): () => void {
  try {
    const sub = native?.addListener('audioState', (ev) => listener(Boolean(ev?.playing)));
    return () => { try { sub?.remove(); } catch { /* already gone */ } };
  } catch { return () => {}; }
}

/** Shown before signing out: messages still waiting on this phone are lost when it is unpaired. Empty when nothing waits. */
export function unsentWarning(bn: boolean): string {
  const n = getStatus().queued;
  if (!n) return '';
  const d = bn ? String(n).replace(/[0-9]/g, (x) => '০১২৩৪৫৬৭৮৯'[Number(x)] ?? x) : String(n);
  return bn ? ` সাবধান: এই ফোনে এখনো ${d}টি বার্তা সার্ভারে যায়নি; এখন বিচ্ছিন্ন করলে সেগুলো হারাবে। আগে ইন্টারনেট চালু রেখে একটু অপেক্ষা করুন।`
    : ` Careful: ${d} message(s) on this phone have not reached the server yet; unpairing now loses them. Stay online for a moment first.`;
}
export const unpair = () => { try { return native?.unpair() ?? false; } catch { return false; } };
/** Screenshot / recent-apps privacy through the app's own native code (Android FLAG_SECURE). */
export const setSecure = (on: boolean) => { try { return native?.setSecure(on) ?? false; } catch { return false; } };

/** Server call through the native side: the device token never reaches JavaScript. */
export async function request<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; data: T | null; reason?: string }> {
  if (!native) return { status: 0, data: null, reason: 'NoBridge' };
  const r = await native.request(method, path, body === undefined ? null : JSON.stringify(body));
  let data: T | null = null;
  try { data = r.body ? (JSON.parse(r.body) as T) : null; } catch { data = null; }
  // On a network failure (status 0) the native side puts the kind of failure in the body, e.g. SocketTimeoutException.
  return { status: r.status, data, reason: r.status === 0 ? r.body : undefined };
}

const call = <K extends keyof Native>(name: K) => (...args: Parameters<Extract<Native[K], (...a: never[]) => unknown>>) => {
  try { return (native?.[name] as (...a: unknown[]) => unknown)?.(...args); } catch { return undefined; }
};

export const startService = call('startService');
export const stopService = call('stopService');
export const stillFor = call('stillFor');
export const setPackages = call('setPackages');
export const setPollSeconds = call('setPollSeconds');
export const testAlert = call('testAlert');
export const isInstalled = (pkg: string): boolean => { try { return !!native?.isInstalled(pkg); } catch { return false; } };
export const setAlertLevels = call('setAlertLevels');
export const testAlertLevel = call('testAlertLevel');
export type UiSoundKind = 'tap' | 'type' | 'send' | 'normal' | 'success' | 'warn' | 'urgent';
export const playSound = (kind: UiSoundKind): boolean => {
  try { return Boolean(native?.playSound?.(kind)); } catch { return false; }
};
export const notify = call('notify');
export const openNotificationAccess = call('openNotificationAccess');
export const openDndAccess = call('openDndAccess');
export const openAllFilesAccess = call('openAllFilesAccess');
export const openBatterySettings = call('openBatterySettings');
/** Vivo "High background power": ব্যাটারি ব্যবহারের পাতা খোলে; পুরোনো বিল্ডে কিছু করে না। */
export const openBatteryUsageSettings = call('openBatteryUsageSettings');
/** Vivo-র সঠিক পাতা খুললে true, না মিলে বিকল্প পাতায় পড়লে false — পুরোনো বিল্ডে false। */
export const openVivoBackgroundPowerSettings = (): boolean => {
  try { return !!native?.openVivoBackgroundPowerSettings?.(); } catch { return false; }
};
export const openAutostartSettings = (): boolean => {
  try { return !!native?.openAutostartSettings?.(); } catch { return false; }
};
export const openBiometricEnroll = (): boolean => {
  try { return !!native?.openBiometricEnroll?.(); } catch { return false; }
};
export const openAppNotificationSettings = (): boolean => {
  try { return !!native?.openAppNotificationSettings?.(); } catch { return false; }
};
export const openAppSettings = call('openAppSettings');

/** Phase 5 — ফোনের তাপমাত্রা (0–6; -1 = এই ফোনে মাপা যায় না)। ৩+ মানে গরম — ছোট মডেল থামে। */
export const thermalStatus = (): number => {
  try { return native?.thermalStatus?.() ?? -1; } catch { return -1; }
};
/** Phase 10 — FCM জাগানো: Firebase এই বিল্ডে আছে কি না। */
export const isFcmWakeAvailable = (): boolean => {
  try { return !!native?.isFcmWakeAvailable?.(); } catch { return false; }
};
/** Phase 5 — llama.rn নেটিভ মডিউল এই বিল্ডে আছে কি না। */
export const isLlamaAvailable = (): boolean => {
  try { return !!native?.isLlamaAvailable?.(); } catch { return false; }
};
/** Phase 10 — FCM জাগানো সুইচ। Firebase না থাকলে false ফেরে, কিছু বদলায় না। */
export const setFcmWake = (on: boolean): boolean => {
  try { return !!native?.setFcmWake?.(on); } catch { return false; }
};
export const openExactAlarmSettings = call('openExactAlarmSettings');
export const openFullScreenSettings = call('openFullScreenSettings');
export const flush = () => (native ? native.flush() : Promise.resolve(false));

/** Open that person's chat in the chat app with the answer ready (and copied). The owner presses the app's own Send. */
export const openChat = (pkg: string, name: string, text: string): { how: 'chat' | 'share' | 'app' | 'none'; hasNumber: boolean } => {
  try { return native ? native.openChat(pkg, name, text) : { how: 'none', hasNumber: false }; } catch { return { how: 'none', hasNumber: false }; }
};
export const hasReplyBox = (key: string): boolean => {
  try { return !!native?.hasReplyBox?.(key); } catch { return false; }
};
export const phoneNumberFor = (name: string): string => {
  try { return native?.phoneNumberFor?.(name) ?? ''; } catch { return ''; }
};
export const sendDirectSms = (phoneOrName: string, text: string): { ok: boolean; number?: string; error?: string } => {
  try { return native?.sendDirectSms ? native.sendDirectSms(phoneOrName, text) : { ok: false, error: 'unsupported' }; }
  catch { return { ok: false, error: 'error' }; }
};
export const callDirect = (phoneOrName: string): { ok: boolean; number?: string; error?: string } => {
  try { return native?.callDirect ? native.callDirect(phoneOrName) : { ok: false, error: 'unsupported' }; }
  catch { return { ok: false, error: 'error' }; }
};
export const isAccessibilityEnabled = (): boolean => {
  try { return !!native?.isAccessibilityEnabled?.(); } catch { return false; }
};
export const openAccessibilitySettings = (): boolean => {
  try { return !!native?.openAccessibilitySettings?.(); } catch { return false; }
};
export const autoSendInApp = (pkg: string, name: string, text: string): { armed: boolean; how: 'chat' | 'share' | 'app' | 'none'; hasNumber?: boolean; reason?: string } => {
  try { return native?.autoSendInApp ? native.autoSendInApp(pkg, name, text) : { armed: false, how: 'none', reason: 'unsupported' }; }
  catch { return { armed: false, how: 'none', reason: 'error' }; }
};

/** Old SMS from the phone (needs READ_SMS): newest first. An empty list when not allowed; `error` says why. */
export type SmsRow = { a: string; b: string; t: number; k: number };
export async function smsHistory(days: number, limit = 3000): Promise<{ rows: SmsRow[]; error?: string }> {
  try {
    const raw = native?.smsHistory ? await native.smsHistory(days, limit) : 'ERR:unsupported';
    if (raw.startsWith('ERR:')) return { rows: [], error: raw.slice(4) };
    const rows = JSON.parse(raw) as SmsRow[];
    return { rows: Array.isArray(rows) ? rows : [] };
  } catch (e) { return { rows: [], error: e instanceof Error ? e.message : 'error' }; }
}
/** Opens Android's own "activate device admin" page for the app guard. */
export const requestDeviceAdmin = (): boolean => { try { return !!native?.requestDeviceAdmin?.(); } catch { return false; } };

/** Every app on the phone that has an icon, A to Z. Used by "add a new app". */
export const installedApps = (): { pkg: string; label: string }[] => {
  try { return native ? native.installedApps() : []; } catch { return []; }
};

/** One entry of the phone's alert history (what rang or buzzed, newest first). `target` is where tapping it should lead. */
export type AlertHistoryItem = { id: string; title: string; text: string; sub: string; target: string; open?: string; zone?: string; at: number };

/** The alert history kept by the phone service. An empty list when the native side does not have it. */
export const alertHistory = (): AlertHistoryItem[] => {
  try { const r = native?.alertHistory?.(); return Array.isArray(r) ? r : []; } catch { return []; }
};
/** Forget the whole alert history. False when nothing could be cleared. */
export const clearAlertHistory = (): boolean => {
  try { return !!native?.clearAlertHistory?.(); } catch { return false; }
};

/** Passkey (Google Credential Manager / fingerprint) sign-in and registration. Never throws: a failure comes back as { ok: false, error }. */
export type PasskeyResult = { ok: boolean; name?: string; error?: string; cancelled?: boolean };
const NO_PASSKEY = 'এই ফোনে পাসকির অংশ নেই / Passkey is not available in this build';

export const passkeyLogin = async (base: string, name: string): Promise<PasskeyResult> => {
  try {
    if (!native?.passkeyLogin) return { ok: false, error: NO_PASSKEY };
    const r = await native.passkeyLogin(base, name);
    return r && typeof r === 'object' ? r : { ok: false, error: NO_PASSKEY };
  } catch (e) {
    return { ok: false, error: `পাসকি দিয়ে ঢোকা যায়নি / Passkey sign-in failed${e instanceof Error && e.message ? `: ${e.message}` : ''}` };
  }
};

export const passkeyRegister = async (base: string): Promise<PasskeyResult> => {
  try {
    if (!native?.passkeyRegister) return { ok: false, error: NO_PASSKEY };
    const r = await native.passkeyRegister(base);
    return r && typeof r === 'object' ? r : { ok: false, error: NO_PASSKEY };
  } catch (e) {
    return { ok: false, error: `পাসকি বানানো যায়নি / Could not create the passkey${e instanceof Error && e.message ? `: ${e.message}` : ''}` };
  }
};

export type SharedMediaResult = { ok: boolean; mime?: string; name?: string; dataB64?: string; error?: string };
export const hasSharedMedia = (): boolean => {
  try { return Boolean(native?.hasSharedMedia?.()); } catch { return false; }
};
export const readSharedMedia = async (): Promise<SharedMediaResult | null> => {
  try { return (await native?.readSharedMedia?.()) ?? null; } catch { return null; }
};
export const readMediaUri = async (uri: string, mimeHint = ''): Promise<SharedMediaResult> => {
  try {
    if (!native?.readMediaUri) return { ok: false, error: 'এই বিল্ডে মিডিয়া পড়ার অংশ নেই' };
    return await native.readMediaUri(uri, mimeHint);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'ফাইল পড়া যায়নি' };
  }
};
export const readChatFile = async (uri: string): Promise<{ ok: boolean; text?: string; error?: string }> => {
  try {
    if (!native?.readChatFile) return { ok: false, error: 'এই বিল্ডে ZIP পড়ার অংশ নেই' };
    return await native.readChatFile(uri);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'ফাইল পড়া যায়নি' };
  }
};

/** Words the phone's Bangla voice says wrong, spelled the way they should sound (speech only — the screen text never changes).
 *  Owner 2026-12-14: "সহকারী" was heard as "সরকারী". */
const SPEECH_FIXES: [RegExp, string][] = [
  [/সহকারী/g, 'শহোকারী'],
  [/সহকারি/g, 'শহোকারি'],
  [/\bAI\b/g, 'এ-আই'],
  [/WhatsApp/gi, 'হোয়াটসঅ্যাপ'],
];
export const speakableBangla = (text: string): string =>
  SPEECH_FIXES.reduce((t, [re, rep]) => t.replace(re, rep), text)
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ');  // emojis are not read out as "smiling face"

export const speakBriefing = async (text: string, preferBluetooth = true): Promise<boolean> => {
  try {
    return native?.speakBriefing ? await native.speakBriefing(speakableBangla(text), preferBluetooth) : false;
  } catch { return false; }
};

export const playAudioBase64 = async (dataB64: string, mime = 'audio/ogg'): Promise<{ ok: boolean; durationMs?: number; error?: string }> => {
  try {
    if (!native?.playAudioBase64) return { ok: false, error: 'এই বিল্ডে অডিও প্লেয়ার নেই' };
    return await native.playAudioBase64(dataB64, mime);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'অডিও চালানো যায়নি' };
  }
};

export const stopAudio = (): boolean => {
  try {
    return native?.stopAudio ? !!native.stopAudio() : false;
  } catch { return false; }
};

/**
 * Streaming SHA-256 of a whole file, lower-case hex. The native side reads in chunks on a worker
 * thread (constant memory, safe for a several-hundred-MB model file). Accepts a content:// URI, a
 * file:// URI, or a bare absolute path inside the app's own private/cache/external-app directories;
 * anything else is refused natively. Throws on unsupported build, refusal, or read failure — it
 * never returns a digest it did not compute. Shape matches an injected `(path) => Promise<string>`
 * hasher (e.g. localLlm modelStore's ModelHasher).
 */
export const hashFileSha256 = async (path: string): Promise<string> => {
  if (!native?.hashFileSha256) throw new Error('hash-unsupported');
  const r = await native.hashFileSha256(path);
  const digest = r?.ok && typeof r.sha256 === 'string' ? r.sha256.trim().toLowerCase() : '';
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error(r?.error ?? 'hash-failed');
  return digest;
};

/** Null when the native side is missing (tests, old builds) — callers then fall back to the smallest model. */
export const deviceMemory = (): DeviceMemory | null => {
  try {
    const r = native?.deviceMemory?.();
    return r && typeof r.totalRam === 'number' ? r : null;
  } catch {
    return null;
  }
};


/** চ্যাটের ভেতরে ভিডিও চালানোর native view (VaVideoView.kt)। পুরনো সংস্করণে এই অংশ
 * না থাকলে null — পর্দা তখন সৎভাবে জানাবে, ভুয়া play দেখাবে না। */
export type VaVideoViewProps = ViewProps & {
  uri?: string | null;
  playing?: boolean;
  onVideoError?: (event: { nativeEvent: { what?: number; extra?: number } }) => void;
  onVideoEnd?: (event: { nativeEvent: { ended?: boolean } }) => void;
};

let cachedVideoView: ComponentType<VaVideoViewProps> | null | undefined;
export function getVaVideoView(): ComponentType<VaVideoViewProps> | null {
  if (cachedVideoView !== undefined) return cachedVideoView;
  try {
    cachedVideoView = requireNativeViewManager<VaVideoViewProps>('VaBridge', 'VaVideoView');
  } catch {
    cachedVideoView = null;
  }
  return cachedVideoView;
}

/** GAP-06: Optional full-duplex PCM streaming helpers for Gemini 4 Live (safe no-op on old builds). */
export const startPcmDuplex = (): boolean => {
  try { return Boolean(native?.startPcmDuplex?.()); } catch { return false; }
};
export const stopPcmDuplex = (): void => {
  try { native?.stopPcmDuplex?.(); } catch { /* ignore */ }
};
export const playPcmChunk = (b64: string): boolean => {
  try { return Boolean(native?.playPcmChunk?.(b64)); } catch { return false; }
};
export const stopPcmPlayback = (): void => {
  try { native?.stopPcmPlayback?.(); } catch { /* ignore */ }
};
export const onPcmChunk = (listener: (b64: string) => void): (() => void) => {
  try {
    const sub = native?.addListener?.('pcmChunk', (ev) => {
      if (ev?.data) listener(ev.data);
    });
    return () => { try { sub?.remove?.(); } catch { /* ignore */ } };
  } catch {
    return () => {};
  }
};
