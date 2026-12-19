/**
 * "💻 আমার পিসি" — talking to the owner's computer.
 * SUMONIX (our server) knows whether the PC is online and hands out a 60-second ticket.
 * Heavy things (live screen, files, work log) then go straight to the PC's own panel with a short panel session.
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

export const pcApi = {
  status: () => vaCall<PcStatus[]>('GET', '/admin/pc/status'),
  pairCode: () => vaCall<{ code: string; minutes: number }>('POST', '/admin/pc/pair-code', {}),
  command: (action: 'lock' | 'worklog_add' | 'worklog_update' | 'notify', args: Record<string, unknown> = {}) =>
    vaCall<{ id: string; queued: boolean }>('POST', '/admin/pc/command', { action, args }),
  commands: () => vaCall<PcCommand[]>('GET', '/admin/pc/commands'),
  ticket: (scope: 'panel' | 'unlock') => vaCall<{ ticket: string; url: string; expires_in: number }>('POST', '/admin/pc/ticket', { scope }),
};

// ── the PC's own panel ──────────────────────────────────────────────────

type PanelSession = { url: string; token: string; until: number; scope: 'panel' | 'unlock' };
let session: PanelSession | null = null;

export class PcOffline extends Error {}

/** A working panel session (reuses the last one while it has more than a minute left). */
export async function panelSession(scope: 'panel' | 'unlock' = 'panel'): Promise<PanelSession> {
  if (session && session.until - Date.now() > 60_000 && (scope === 'panel' || session.scope === 'unlock')) return session;
  let t: { ticket: string; url: string };
  try {
    t = await pcApi.ticket(scope);
  } catch (e) {
    throw new PcOffline(e instanceof Error ? e.message : 'offline');
  }
  const res = await fetch(`${t.url}/api/auth/sumonix`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: t.ticket }),
  });
  if (!res.ok) throw new PcOffline(`panel ${res.status}`);
  const j = (await res.json()) as { token: string; expires_in: number };
  session = { url: t.url, token: j.token, until: Date.now() + j.expires_in * 1000, scope };
  return session;
}

export function forgetPanelSession(): void { session = null; }

export async function panel<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const s = await panelSession();
  const res = await fetch(`${s.url}${path}`, {
    method,
    headers: { 'X-Sumon-Session': s.token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { session = null; throw new PcOffline('session'); }
  const j = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}

export const pcPanel = {
  worklog: (q = '') => panel<{ tasks?: PcTask[]; actions?: { tool: string; at?: string; ts?: string; args?: string }[]; matches?: unknown[] }>('GET', `/api/worklog${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  addTask: (title: string, detail = '') => panel<{ ok: boolean }>('POST', '/api/worklog', { add: { title, detail } }),
  updateTask: (id: number, status: string, note?: string) => panel<{ ok: boolean }>('POST', '/api/worklog', { update: { id, status, note } }),
  clipboardGet: () => panel<{ text: string }>('GET', '/api/clipboard'),
  clipboardSet: (text: string, paste = false) => panel<{ ok: boolean }>('POST', '/api/clipboard', { text, paste }),
  files: (path = '') => panel<{ path: string; parent: string; items: PcFile[] }>('GET', `/api/files?path=${encodeURIComponent(path)}`),
};

/** Download a PC file into the app (session in a header, never in a URL), then offer "save / open / share". */
export async function downloadToPhone(path: string, name: string): Promise<boolean> {
  const s = await panelSession();
  const safe = name.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) || 'file';
  const dest = `${FileSystem.cacheDirectory}${safe}`;
  const r = await FileSystem.downloadAsync(`${s.url}/api/download?path=${encodeURIComponent(path)}`, dest, { headers: { 'X-Sumon-Session': s.token } });
  if (r.status !== 200) return false;
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(r.uri, { dialogTitle: name });
  return true;
}

export async function uploadToPc(dir: string, file: { uri: string; name: string; mimeType?: string }): Promise<boolean> {
  const s = await panelSession();
  const form = new FormData();
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType || 'application/octet-stream' } as unknown as Blob);
  const res = await fetch(`${s.url}/api/upload?path=${encodeURIComponent(dir)}`, { method: 'POST', headers: { 'X-Sumon-Session': s.token }, body: form });
  return res.ok;
}

export async function desktopSocketUrl(scope: 'panel' | 'unlock'): Promise<string> {
  const s = await panelSession(scope);
  return `${s.url.replace(/^https:/, 'wss:')}/ws/desktop?token=${encodeURIComponent(s.token)}`;
}

/** ArrayBuffer → base64 (Hermes has btoa), in chunks so big frames do not blow the stack. */
export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(bin);
}
