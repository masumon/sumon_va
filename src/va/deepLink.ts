/**
 * Where a notification tap lands — the app side of one small vocabulary,
 * shared with the server (alerts.OPEN_PAGES) and the phone (NotifUi.kt):
 * a bare page name from this allowlist, "inbox?view=…" with a known view,
 * or "contact?id=<uuid>" for that chat. Anything else is invalid and the
 * caller safely opens home instead — never a crash, never an arbitrary
 * route from a stray payload. (Expo-router itself resolves sumonva://…
 * links to these same routes; this validator guards the in-app taps, e.g.
 * the notification centre's history list.)
 */
export const OPEN_PAGES = new Set([
  'inbox', 'alerts', 'tasks', 'digest', 'health', 'ai', 'call-log',
  'followup', 'pending', 'tracking', 'settings', 'setup', 'report',
  'login', 'channels', 'communication', 'coex', 'memory', 'routine',
  'rules', 'more', 'profile', 'about', 'master-plan', 'pc', 'pc-approvals',
]);

export const OPEN_INBOX_VIEWS = new Set([
  'waiting', 'urgent', 'held', 'drafts', 'vip', 'family', 'business',
  'personal', 'social', 'failed', 'spam', 'done', 'all',
]);

const CONTACT_OPEN = /^contact\?id=([0-9a-fA-F-]{32,36})$/;

export type OpenTarget = { pathname: string; params?: Record<string, string> };

/** Parse a stamped open path into a router target, or null when unknown. */
export function parseOpenPath(openPath: string | null | undefined): OpenTarget | null {
  const p = (openPath ?? '').trim().replace(/^\//, '');
  if (!p) return null;
  if (OPEN_PAGES.has(p)) return { pathname: `/${p}` };
  const contact = p.match(CONTACT_OPEN);
  if (contact) return { pathname: '/contact', params: { id: contact[1] as string } };
  if (p.startsWith('inbox?view=')) {
    const view = p.slice('inbox?view='.length);
    if (OPEN_INBOX_VIEWS.has(view)) return { pathname: '/inbox', params: { view } };
  }
  return null;
}
