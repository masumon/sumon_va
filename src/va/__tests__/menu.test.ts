/**
 * Audit F5: menu integrity. The bottom bar, drawer and More page all read the ONE menu
 * (src/va/menu.ts), and every module gets a screen from the ONE module list — these tests
 * fail if a menu entry points at a route file that does not exist, or a module is malformed.
 */
import { describe, expect, it } from '@jest/globals';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';

import { ALL_ITEMS, MENU, titleFor } from '../menu';
import { MODULES, moduleByKey, settingsKeyOf } from '../modules';

const ROUTES = join(__dirname, '..', '..', '..', 'routes');

function routeExists(href: string): boolean {
  if (href === '/') return existsSync(join(ROUTES, 'index.tsx'));
  const parts = href.split('/').filter(Boolean);
  const dir = join(ROUTES, ...parts.slice(0, -1));
  const last = parts[parts.length - 1];
  if (existsSync(join(dir, `${last}.tsx`))) return true;
  // a dynamic segment ([key].tsx) serves any last part, e.g. /m/whatsapp
  try {
    return readdirSync(dir).some((f: string) => /^\[.+\]\.tsx$/.test(f));
  } catch {
    return false;
  }
}

describe('menu integrity', () => {
  it('every menu href resolves to a real route file', () => {
    const missing = ALL_ITEMS.filter((i) => !routeExists(i.href)).map((i) => i.href);
    expect(missing).toEqual([]);
  });

  it('hrefs are unique and every item is labelled in both languages', () => {
    const hrefs = ALL_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const i of ALL_ITEMS) {
      expect(i.bn).toBeTruthy();
      expect(i.en).toBeTruthy();
      expect(i.icon).toBeTruthy();
    }
    expect(MENU.length).toBeGreaterThan(0);
  });

  it('every module is well-formed and has a menu entry', () => {
    const keys = MODULES.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const m of MODULES) {
      expect(m.sources.length).toBeGreaterThan(0);
      expect(m.bn).toBeTruthy();
      expect(m.en).toBeTruthy();
      expect(ALL_ITEMS.some((i) => i.href === `/m/${m.key}`)).toBe(true);
    }
  });
});

describe('the two WhatsApps are separate entries with separate settings', () => {
  const business = MODULES.find((m) => m.key === 'whatsapp-business')!;
  const personal = MODULES.find((m) => m.key === 'whatsapp-personal')!;

  it('both appear in the menu, business first, each to its own page', () => {
    const hrefs = ALL_ITEMS.map((i) => i.href);
    expect(hrefs).toContain('/m/whatsapp-business');
    expect(hrefs).toContain('/m/whatsapp-personal');
    expect(hrefs.indexOf('/m/whatsapp-business')).toBeLessThan(hrefs.indexOf('/m/whatsapp-personal'));
    expect(ALL_ITEMS.find((i) => i.href === '/m/whatsapp-business')?.bn).toBe('WhatsApp Business (Co Existence)');
    expect(ALL_ITEMS.find((i) => i.href === '/m/whatsapp-personal')?.bn).toBe('WhatsApp Personal');
  });

  it('their conversations never mix, and together they cover the old single WhatsApp', () => {
    expect(business.sources).toEqual(['whatsapp', 'notif:com.whatsapp.w4b']);
    expect(personal.sources).toEqual(['notif:com.whatsapp']);
    const all = [...business.sources, ...personal.sources];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(['notif:com.whatsapp', 'notif:com.whatsapp.w4b', 'whatsapp']);
  });

  it('each has its own settings key; business keeps the long-standing one', () => {
    expect(settingsKeyOf(business)).toBe('whatsapp');
    expect(settingsKeyOf(personal)).toBe('whatsapp_personal');
    expect(business.whatsapp).toBe('business');
    expect(personal.whatsapp).toBe('personal');
  });

  it('the old single WhatsApp route and title land on the business page', () => {
    expect(moduleByKey('whatsapp')?.key).toBe('whatsapp-business');
    expect(titleFor('/m/whatsapp', true)).toBe('WhatsApp Business (Co Existence)');
    expect(titleFor('/m/whatsapp-personal', true)).toBe('WhatsApp Personal');
  });
});
