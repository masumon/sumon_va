/**
 * "💻 আমার পিসি" — talking to the owner's computer.
 * SUMONIX (our server) knows whether the PC is online and hands out a 60-second ticket.
 * Heavy things (live screen, files, work log, the assistant) then go straight to the PC's own panel with a short
 * panel session. All AI runs on the PC: the app only sends text/voice and shows the answer — no AI keys, no AI decisions here.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { vaCall } from './api';

export type PcStatus = {
  id: string; name: string; online: boolean; last_seen_at: string | null; locked: boolean | null;
  panel: boolean; pending: number; info: { cpu?: number; ram?: number; battery?: number; uptime?: number; user?: string; version?: string };
};
export type PcCommand = { id: string; action: string; status: string; error: string | null; created_at: string | null; done_at: string | null };
export type PcTask = { id: number; title: string; detail?: string; status: string; due?: string; note?: string; created?: string };
export type PcFile = { name: string; path: string; is_dir: boolean; size: number };
export type PcAction = { id: number; time: string; source?: string; tool: string; args?: string; ok?: boolean; result?: string };
export type WorklogMatch = ({ kind: 'task' } & PcTask) | ({ kind: 'action' } & PcAction);
export type AssistantReply = { reply: string; voice_url?: string; has_screenshot?: boolean };
export type Approval = {
  id: number; time: string; tool: string; args: Record<string, unknown>; summary: string;
  status: 'pending' | 'done' | 'denied' | 'expired' | 'failed' | 'undone' | string; result?: string; can_undo?: boolean;
};
export type PendingApproval = { pending_approval: number; summary: string };
export type PcApp = { pid: number; app: string; title: string };
export type AiProvider = {
  id: string; provider: string; label: string; model: string; base_url: string; enabled: boolean; is_primary: boolean; key_hint: string;
};
export type AiCatalog = Record<string, { label: string; model: string; base?: string }>;
export type PcHealth = {
  pc?: string; cpu_pct?: number; ram_used_gb?: number; ram_total_gb?: number; c_free_gb?: number; d_free_gb?: number | null; apps?: string;
};
export type Scope = 'panel' | 'unlock';

export const pcApi = {
  status: () => vaCall<PcStatus[]>('GET', '/admin/pc/status'),
  pairCode: () => vaCall<{ code: string; minutes: number }>('POST', '/admin/pc/pair-code', {}),
  command: (action: 'lock' | 'worklog_add' | 'worklog_update' | 'notify', args: Record<string, unknown> = {}) =>
    vaCall<{ id: string; queued: boolean }>('POST', '/admin/pc/command', { action, args }),
  commands: () => vaCall<PcCommand[]>('GET', '/admin/pc/commands'),
  ticket: (scope: Scope) => vaCall<{ ticket: string; url: string; expires_in: number }>('POST', '/admin/pc/ticket', { scope }),
};

// ── the PC's own panel ──────────────────────────────────────────────────

export type PanelSession = { url: string; token: string; until: number; scope: Scope };
const sessions: Partial<Record<Scope, PanelSession>> = {};

/** The PC cannot be reached right now (its message is plain Bangla, safe to show). */
export class PcOffline extends Error {
  constructor() { super('পিসি এখন অনলাইনে নেই। পিসি চালু আছে কিনা দেখুন।'); }
}
/** A refusal with a reason already in plain Bangla (safe to show as is). */
export class PcError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

/**
 * Which cached session may serve a request (pure, tested).
 * "panel" work needs a real panel session; the login-screen "unlock" work may use either (panel sessions also see the login screen).
 * A session is reused only while it has more than a minute left.
 */
export function pickSession(cache: Partial<Record<Scope, PanelSession>>, scope: Scope, now: number): PanelSession | null {
  const ok = (s?: PanelSession) => (s && s.until - now > 60_000 ? s : null);
  if (scope === 'panel') return ok(cache.panel);
  return ok(cache.unlock) ?? ok(cache.panel);
}

const inflight: Partial<Record<Scope, Promise<PanelSession>>> = {};

/**
 * A working panel session for this scope (cached; a fresh ticket otherwise).
 * Calls that arrive together share ONE ticket/login instead of each opening its own session.
 */
export function panelSession(scope: Scope = 'panel'): Promise<PanelSession> {
  const hit = pickSession(sessions, scope, Date.now());
  if (hit) return Promise.resolve(hit);
  const running = inflight[scope];
  if (running) return running;
  const p = openSession(scope).finally(() => { delete inflight[scope]; });
  inflight[scope] = p;
  return p;
}

async function openSession(scope: Scope): Promise<PanelSession> {
  let t: { ticket: string; url: string };
  try {
    t = await pcApi.ticket(scope);
  } catch {
    throw new PcOffline();
  }
  const res = await withTimeout(15_000, (signal) => fetch(`${t.url}/api/auth/sumonix`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: t.ticket }), signal,
  }));
  if (!res.ok) throw new PcOffline();
  const j = (await res.json()) as { token: string; expires_in: number };
  const s: PanelSession = { url: t.url, token: j.token, until: Date.now() + j.expires_in * 1000, scope };
  sessions[scope] = s;
  return s;
}

/** Drop cached sessions (one scope, or all). */
export function forgetPanelSession(scope?: Scope): void {
  if (scope) delete sessions[scope];
  else { delete sessions.panel; delete sessions.unlock; }
}

async function withTimeout<R>(ms: number, run: (signal: AbortSignal) => Promise<R>): Promise<R> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await run(ctl.signal);
  } catch (e) {
    if (ctl.signal.aborted) throw new PcError('পিসি সময়মতো উত্তর দেয়নি। আবার চেষ্টা করুন।', 408);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** A technical answer → one short Bangla sentence for the owner (pure, tested). */
export function friendlyError(status: number, raw?: string): string {
  const r = (raw || '').trim();
  // The PC already answers in Bangla for most refusals: show those as they are.
  if (r && /[\u0980-\u09FF]/.test(r)) return r;
  if (status === 409) return 'এই অনুমতির মেয়াদ শেষ বা আগেই সিদ্ধান্ত হয়ে গেছে।';
  if (status === 401 || status === 403) return 'পিসির সাথে নিরাপদ সংযোগ নতুন করে লাগবে। আবার চেষ্টা করুন।';
  if (status === 404) return 'যা খুঁজছেন তা পিসিতে পাওয়া যায়নি।';
  if (status === 408) return 'পিসি সময়মতো উত্তর দেয়নি। আবার চেষ্টা করুন।';
  if (status === 413) return 'ফাইলটা খুব বড়।';
  if (status === 400) return 'এই কাজটা এভাবে করা যায় না।';
  if (status >= 500) return 'পিসিতে একটা সমস্যা হয়েছে। একটু পরে আবার চেষ্টা করুন।';
  return 'পিসির সাথে যোগাযোগ হচ্ছে না। পিসি চালু আছে কিনা দেখুন।';
}

/** Any thrown value → a Bangla sentence for the screen. */
export function errorText(e: unknown): string {
  if (e instanceof PcError) return e.message;
  if (e instanceof PcOffline) return 'পিসি এখন অনলাইনে নেই। পিসি চালু আছে কিনা দেখুন।';
  return friendlyError(0);
}

/**
 * Call the PC panel: 15 s timeout (or `timeoutMs`), and on 401 one silent retry with a fresh ticket.
 * Every PC call in the app goes through here.
 */
export async function panel<T>(method: 'GET' | 'POST', path: string, body?: unknown, opts: { timeoutMs?: number; form?: FormData } = {}): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const s = await panelSession('panel');
    const headers: Record<string, string> = { 'X-Sumon-Session': s.token };
    if (body !== undefined && !opts.form) headers['Content-Type'] = 'application/json';
    const res = await withTimeout(opts.timeoutMs ?? 15_000, (signal) => fetch(`${s.url}${path}`, {
      method, headers, signal,
      body: opts.form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    }));
    if (res.status === 401 && attempt === 0) { forgetPanelSession('panel'); continue; }
    let j: (T & { error?: string }) | null = null;
    try { j = (await res.json()) as T & { error?: string }; } catch { /* not JSON */ }
    if (!res.ok) throw new PcError(friendlyError(res.status, j?.error), res.status);
    return j as T;
  }
  throw new PcError(friendlyError(401), 401);
}

export const pcPanel = {
  // work log
  worklog: (q = '') => panel<{ tasks?: PcTask[]; actions?: PcAction[]; matches?: WorklogMatch[] }>('GET', `/api/worklog${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  addTask: (title: string, detail = '') => panel<{ ok: boolean }>('POST', '/api/worklog', { add: { title, detail } }),
  updateTask: (id: number, status: string, note?: string) => panel<{ ok: boolean }>('POST', '/api/worklog', { update: { id, status, note } }),
  // clipboard
  clipboardGet: () => panel<{ text: string }>('GET', '/api/clipboard'),
  clipboardSet: (text: string, paste = false) => panel<{ ok: boolean }>('POST', '/api/clipboard', { text, paste }),
  // files
  files: (path = '') => panel<{ path: string; parent: string; items: PcFile[] }>('GET', `/api/files?path=${encodeURIComponent(path)}`),
  searchFiles: (q: string, folder = '') =>
    panel<{ matches?: string[]; count?: number }>('GET', `/api/files/search?q=${encodeURIComponent(q)}${folder ? `&folder=${encodeURIComponent(folder)}` : ''}`),
  openFile: (path: string) => panel<{ ok: boolean }>('POST', '/api/files/open', { path }),
  makeFolder: (path: string) => panel<{ ok: boolean; created?: string }>('POST', '/api/files/mkdir', { path }),
  // the assistant (AI on the PC)
  ask: (text: string) => panel<AssistantReply>('POST', '/api/command', { text, speak_on_pc: false }, { timeoutMs: 90_000 }),
  askVoice: (audio: { uri: string; mime: string }) => {
    const form = new FormData();
    form.append('audio', { uri: audio.uri, name: `voice.${audio.mime.split('/')[1] || 'm4a'}`, type: audio.mime } as unknown as Blob);
    form.append('mime', audio.mime);
    form.append('speak_on_pc', 'false');
    return panel<AssistantReply>('POST', '/api/voice_command', undefined, { timeoutMs: 90_000, form });
  },
  // approval cards
  approvals: (status: 'pending' | 'all' = 'pending') => panel<{ items: Approval[] }>('GET', `/api/approvals?status=${status}`),
  decide: (id: number, decision: 'approve' | 'deny' | 'undo') =>
    panel<{ ok: boolean; status: string; result?: string }>('POST', '/api/approvals', { id, decision }, { timeoutMs: 60_000 }),
  // programs and power
  apps: () => panel<{ apps: PcApp[] }>('GET', '/api/apps'),
  openApp: (target: string) => panel<{ ok?: boolean; opened?: string }>('POST', '/api/apps', { action: 'open', target }),
  closeApp: (app: { name?: string; pid?: number }) => panel<PendingApproval>('POST', '/api/apps', { action: 'close', ...app }),
  power: (action: 'restart' | 'shutdown' | 'sleep' | 'cancel') => panel<PendingApproval>('POST', '/api/pc_power', { action }),
  // health and AI manager (keys go straight to the PC and are never kept in the app)
  health: () => panel<{ health?: PcHealth; bot_alive?: boolean }>('GET', '/api/status'),
  ai: () => panel<{ providers: AiProvider[]; catalog: AiCatalog }>('GET', '/api/ai'),
  aiAction: (action: 'test' | 'make_primary' | 'toggle' | 'delete', id: string) =>
    panel<{ ok?: boolean; reply?: string; ms?: number }>('POST', '/api/ai', { action, id }, { timeoutMs: action === 'test' ? 45_000 : 15_000 }),
  aiAdd: (p: { provider: string; label?: string; model?: string; key: string }) => panel<{ ok?: boolean }>('POST', '/api/ai', { action: 'add', ...p }),
};

/** Full URL of a PC voice answer (`voice_url` is a path on the panel). */
export async function voiceAnswerUrl(voicePath: string): Promise<{ uri: string; headers: Record<string, string> }> {
  const s = await panelSession('panel');
  return { uri: `${s.url}${voicePath}`, headers: { 'X-Sumon-Session': s.token } };
}

/** Download a PC file into the app (session in a header, never in a URL), then offer "save / open / share". */
export async function downloadToPhone(path: string, name: string): Promise<boolean> {
  const s = await panelSession('panel');
  const safe = name.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) || 'file';
  const dest = `${FileSystem.cacheDirectory}${safe}`;
  const r = await FileSystem.downloadAsync(`${s.url}/api/download?path=${encodeURIComponent(path)}`, dest, { headers: { 'X-Sumon-Session': s.token } });
  if (r.status !== 200) return false;
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(r.uri, { dialogTitle: name });
  return true;
}

export async function uploadToPc(dir: string, file: { uri: string; name: string; mimeType?: string }): Promise<boolean> {
  const form = new FormData();
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType || 'application/octet-stream' } as unknown as Blob);
  await panel<unknown>('POST', `/api/upload?path=${encodeURIComponent(dir)}`, undefined, { form, timeoutMs: 120_000 });
  return true;
}

export async function desktopSocketUrl(scope: Scope): Promise<string> {
  const s = await panelSession(scope);
  return `${s.url.replace(/^https:/, 'wss:')}/ws/desktop?token=${encodeURIComponent(s.token)}`;
}

/** Wait before the n-th reconnect try (1, 2, 4, 8 … seconds, at most 15). */
export function retryDelay(tries: number): number {
  return Math.min(1000 * 2 ** Math.max(0, tries - 1), 15_000);
}

/**
 * Touchpad: finger movement (phone points) → PC mouse movement (pixels), faster finger = bigger jump,
 * like a laptop touchpad. Slow moves stay precise (gain ≈ 1.5), quick flicks cross the screen (gain up to ≈ 5).
 */
export function padMove(dx: number, dy: number, dtMs: number): { dx: number; dy: number } {
  const speed = Math.hypot(dx, dy) / Math.max(8, dtMs);  // points per millisecond
  const gain = 1.5 + Math.min(3.5, speed * 3);
  return { dx: Math.round(dx * gain), dy: Math.round(dy * gain) };
}

/** Sticky modifier keys (Shift/Ctrl/Alt/Win) are pressed together with the next key, then let go. */
export type Mod = 'shift' | 'ctrl' | 'alt' | 'win';
export function keyEvent(key: string, mods: readonly Mod[]): { type: 'key'; key: string; mods?: Mod[] } {
  return mods.length ? { type: 'key', key, mods: [...mods] } : { type: 'key', key };
}

/** ArrayBuffer → base64 (Hermes has btoa), in chunks so big frames do not blow the stack. */
export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(bin);
}
