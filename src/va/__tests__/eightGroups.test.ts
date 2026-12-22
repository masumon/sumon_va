/**
 * Owner 2026-12-17/18: the whole app is EIGHT clear groups, every page lives under one of them,
 * nothing is lost, and only WhatsApp Business (+ the Telegram bot) is ever offered as an app.
 * These tests read the real route files and the real source, so they fail if a page drops out of
 * the menu, a button points at a page that does not exist, or a removed app sneaks back in.
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

import { MENU, ALL_ITEMS } from '../menu';
import { KEPT_MODULES, KEPT_MODULE_KEYS } from '../modules';

const ROOT = join(__dirname, '..', '..', '..');
const ROUTES = join(ROOT, 'routes');

/** Pages that are opened from inside other pages, never from the menu (on purpose). */
const NOT_IN_MENU = new Set(['/contact', '/login', '/pair', '/more', '/+not-found', '/lock-setup', '/pc-screen', '/pc-assistant', '/pc-approvals', '/pc-apps', '/pc-files', '/pc-worklog', '/pc-ai',
  // 2026-12-22 owner: no duplicate menu rows. Opened from inside (inbox/home, about/onboarding) or a retired twin of /tasks + /pending.
  '/communication', '/tour', '/followup', '/tracking']);

function pageFiles(): string[] {
  return readdirSync(ROUTES)
    .filter((f) => f.endsWith('.tsx') && !f.startsWith('_'))
    .map((f) => (f === 'index.tsx' ? '/' : `/${f.replace(/\.tsx$/, '')}`));
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return d.name === 'node_modules' || d.name === '__tests__' ? [] : walk(p);
    return /\.(tsx?|ts)$/.test(d.name) ? [p] : [];
  });
}

describe('eight groups (owner 2026-12-17)', () => {
  it('the menu is exactly the eight groups, in order', () => {
    expect(MENU.map((g) => g.key)).toEqual(['home', 'inbox', 'talk', 'people', 'tasks', 'shop', 'alerts', 'settings']);
  });

  it('every page of the app is in one group (nothing lost), except the ones opened from inside', () => {
    const inMenu = new Set(ALL_ITEMS.map((i) => i.href));
    const lost = pageFiles().filter((p) => !inMenu.has(p) && !NOT_IN_MENU.has(p));
    expect(lost).toEqual([]);
  });

  it('no page is listed twice', () => {
    const hrefs = ALL_ITEMS.map((i) => i.href);
    expect(hrefs.length).toBe(new Set(hrefs).size);
  });

  it('every button that opens a page points at a page that exists', () => {
    const pages = new Set([...pageFiles(), '/m']);
    const broken: string[] = [];
    for (const file of [...walk(ROUTES), ...walk(join(ROOT, 'src'))]) {
      const src = readFileSync(file, 'utf8');
      const re = /(?:push|replace|navigate)\(\s*['"`](\/[a-z0-9-]*)|pathname:\s*'(\/[a-z0-9-]*)|href:\s*'(\/[a-z0-9-]*)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const target = m[1] ?? m[2] ?? m[3] ?? '';
        if (target && !pages.has(target)) broken.push(`${file.replace(ROOT, '')} → ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});

describe('only WhatsApp Business + Telegram bot (owner 2026-12-17)', () => {
  it('the kept app list is exactly these two', () => {
    expect([...KEPT_MODULE_KEYS]).toEqual(['whatsapp-business', 'telegram']);
    expect(KEPT_MODULES.map((m) => m.key)).toEqual(['whatsapp-business', 'telegram']);
  });

  it('home and the connection page show only the kept apps', () => {
    const home = readFileSync(join(ROUTES, 'index.tsx'), 'utf8');
    const channels = readFileSync(join(ROUTES, 'channels.tsx'), 'utf8');
    expect(home).toContain("KEPT_MODULES.filter((m) => m.key !== 'telegram').map("); // #48: Telegram not on Home
    expect(home).not.toMatch(/MODULES\.slice\(/);
    expect(channels).toContain('KEPT_MODULES');
  });

  it('"all conversations" offers no removed app', () => {
    const comm = readFileSync(join(ROUTES, 'communication.tsx'), 'utf8');
    for (const gone of ['whatsapp-personal', 'messenger', 'facebook', "'sms'", "'email'"]) expect(comm).not.toContain(gone);
  });
});

describe('chat + inbox speak plain words (owner 2026-12-18)', () => {
  it('no English mode words on the chat screen', () => {
    const chat = readFileSync(join(ROUTES, 'contact.tsx'), 'utf8');
    for (const w of ["label: 'Auto Reply'", "label: 'Pause'", "label: 'Owner Taking Over'", "label: 'Draft Approval'", "label: 'Notify Only'"]) expect(chat).not.toContain(w);
  });

  it('the inbox connection line opens the connection page, not the history page', () => {
    const inbox = readFileSync(join(ROUTES, 'inbox.tsx'), 'utf8');
    expect(inbox).toContain("router.push('/channels' as never)");
    expect(inbox).not.toContain("'/ai-audit'");
  });
  it('each main page opens its helper pages with icon tiles', () => {
    for (const [file, group] of [['index.tsx', 'home'], ['profile.tsx', 'people'], ['tasks.tsx', 'tasks'], ['shop.tsx', 'shop'], ['alerts.tsx', 'alerts']] as const) {
      const src = readFileSync(join(ROUTES, file), 'utf8');
      expect(src).toContain(`<HelperLinks group="${group}"`);
      expect(MENU.some((sec) => sec.key === group)).toBe(true);
    }
  });
});
