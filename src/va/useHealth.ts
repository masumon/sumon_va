import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getStatus } from '../../modules/va-bridge';
import { clearApiCache, va } from './api';
import { computeIssues } from './health';
import { sameValue, useLoad } from './hooks';

/** Live health of the whole app. Re-checks every 30–60 s, the moment the phone service reports a change, and when the header's refresh is pressed. */
export function useHealth() {
  const overview = useLoad(() => va.overview(), 'overview', 30000, { always: true }); // shared key with Home (audit F3): one cache, one fetch; 30s matches the other overview readers (the API cache already coalesces faster polls, they only cost wake-ups)
  const channels = useLoad(() => va.channels(), 'health-channels', 60000, { always: true });
  const hub = useLoad(() => va.aiHub(), 'health-hub', 60000, { always: true });
  const [bridge, setBridge] = useState(getStatus());
  const [now, setNow] = useState(() => Date.now());
  const ticks = useRef(0);
  // When the app was opened / came back to the screen: state (not a ref) so the render reads it purely.
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  useEffect(() => {
    // Only touches state when something really changed; `now` moves every ~15 s (the thresholds are 90 s and 5 min). Paused in the background.
    const check = () => {
      if (AppState.currentState !== 'active') return;
      ticks.current += 1;
      const next = getStatus();
      setBridge((prev) => (sameValue(prev, next) ? prev : next));
      if (ticks.current % 5 === 0) setNow(Date.now());
    };
    const id = setInterval(check, 3000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      const back = Date.now();
      setOpenedAt(back);
      const next = getStatus();
      setBridge((prev) => (sameValue(prev, next) ? prev : next));
      setNow(Date.now());
    });
    return () => { clearInterval(id); sub.remove(); };
  }, []);
  // after two failed checks in a row, old data no longer hides a server outage
  const issues = useMemo(() => computeIssues({ bridge, overview: overview.data, overviewError: !overview.data || overview.fails >= 2 ? overview.error : null, channels: channels.data, hub: hub.data, now, sinceOpenMs: now - openedAt }),
    [bridge, overview.data, overview.error, overview.fails, channels.data, hub.data, now, openedAt]);
  const reload = () => { clearApiCache(); void overview.reload(); void channels.reload(); void hub.reload(); setBridge(getStatus()); };
  return { issues, reload, bridge, loading: overview.loading && !overview.data };
}
