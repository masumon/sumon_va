/**
 * Audit F5: menu integrity. The bottom bar, drawer and More page all read the ONE menu
 * (src/va/menu.ts), and every module gets a screen from the ONE module list — these tests
 * fail if a menu entry points at a route file that does not exist, or a module is malformed.
 */
import { describe, expect, it } from '@jest/globals';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';

import { ALL_ITEMS, MENU } from '../menu';
import { MODULES } from '../modules';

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
