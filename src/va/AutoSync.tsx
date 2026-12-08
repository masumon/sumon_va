import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { getStatus, startService } from '../../modules/va-bridge';
import { useShell } from './shell';

/**
 * Opening the app (or coming back to it) syncs by itself: the background service is started if the phone had stopped it,
 * and every open screen reloads. It says nothing: the header's sync light (green / red / spinning) shows how it went. Renders nothing.
 */
export function AutoSync() {
  const last = useRef(0);

  useEffect(() => {
    const sync = () => {
      const now = Date.now();
      if (now - last.current < 15_000) return; // opening and closing quickly must not spam the server
      const before = getStatus();
      if (!before.paired) return;
      if (!before.serviceAlive) startService();
      // R5: never reload behind the open menu — the user is about to tap, and a reload storm at that exact moment is
      // what drops taps. The throttle is NOT consumed here, so the refresh still happens on the next foreground after
      // the menu closes (screens also reload on focus when navigated to). No cheap "nothing changed" signal exists in
      // the current code — the bridge status does not cover server-side changes — so the drawer check is the guard.
      if (useShell.getState().drawer) return;
      last.current = now;
      useShell.getState().refresh();
      // Silent on purpose: the header light shows how sync is doing; a toast on every opening only annoyed.
    };
    sync();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') sync(); });
    return () => sub.remove();
  }, []);

  return null;
}
