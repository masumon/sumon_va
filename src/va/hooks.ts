import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useShell } from './shell';
import { clearApiCache, type Overview } from './api';
import { overviewCountsSnapshot, parseOverviewCountsSnapshot, type OverviewCountsSnapshot } from './staleness';
import { useFocusEffect } from 'expo-router';
import { flush, onInboxChanged } from '../../modules/va-bridge';

const CACHE_PREFIX = 'cache:';
/** Counts-only overview snapshot key (no PII — see staleness.ts); cleared with the rest of cache:%. */
const OVERVIEW_SNAPSHOT_KEY = `${CACHE_PREFIX}overview-counts`;
/** In-memory instant cache so switching tabs or pages renders immediately (0ms) with zero blank flash.
 *  Each entry carries when it was confirmed, so a screen can say how old what it shows is. */
const memCache = new Map<string, { value: unknown; at: number }>();

/** Fast 0ms in-memory tab-switching cache across views (cleared automatically when the process exits or unpairs). */
const isMemCacheable = (key: string): boolean =>
  key === 'overview' || key === 'assistant-config' || key === 'channels' ||
  key === 'family' || key === 'urgent' || key === 'drafts-home' || key === 'business' ||
  key === 'tasks-open' || key === 'ai-hub' || key === 'module-counts' ||
  key === 'brain-status' || key === 'master-plan-status' ||
  key.startsWith('comm:') || key.startsWith('comm-calls:') ||
  key.startsWith('report-') || key.startsWith('tasks:') || key.startsWith('contacts:');

/** Non-PII operational summaries/configs only: private/family contact names and message previews are never persisted to plaintext SQLite. */
const isDiskCacheable = (key: string): boolean =>
  key === 'assistant-config' || key === 'channels' || key === 'ai-hub' ||
  key === 'module-counts' || key === 'brain-status' || key === 'master-plan-status' ||
  key === 'tasks-open' || key.startsWith('tasks:') || key.startsWith('report-');

export async function clearOfflineCache(db: SQLiteDatabase): Promise<void> {
  memCache.clear();
  await db.runAsync('DELETE FROM app_preferences WHERE key LIKE ?', [`${CACHE_PREFIX}%`]).catch(() => {});
}

/** True while the app is in the foreground. Every timer and endless animation checks this so nothing runs in the background. */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

/** Cheap structural compare (objects and arrays) so a repeated, unchanged bridge status does not re-render anything. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

/**
 * Loads once when a screen comes into view, then (optionally) keeps it fresh while it stays in view. One place for every screen.
 * `queryKey` says "this is a different question" (e.g. another filter or person): a new key reloads.
 */
export function useLoad<T>(load: () => Promise<T>, queryKey: string, everyMs?: number, opts?: { always?: boolean; enabled?: boolean }) {
  const db = useSQLiteContext();
  const always = !!opts?.always; // true for things that live outside a screen (the header, the problem banner)
  // enabled=false: the data is not on screen right now (a hidden home tab, the shut side
  // menu), so nothing is fetched or polled until it is shown. Cached data still renders
  // instantly when it appears, and a manual reload() still works either way.
  const enabled = opts?.enabled !== false;
  const syncEntry = isMemCacheable(queryKey) ? memCache.get(queryKey) : undefined;
  const syncInitial = (syncEntry?.value as T | undefined) ?? null;
  const [data, setData] = useState<T | null>(syncInitial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(syncInitial === null);
  const [fails, setFails] = useState(0); // consecutive failed loads: a screen that HAD data can still be honest when the server goes away
  // When the shown data was last confirmed by a successful fetch (null = unknown age, e.g. disk-hydrated).
  const [updatedAt, setUpdatedAt] = useState<number | null>(syncEntry?.at || null);
  const updatedAtRef = useRef<number | null>(syncEntry?.at || null);
  // Overview only: last known counts (no PII), for honest "last known, X ago" when the server is unreachable.
  const [countsSnapshot, setCountsSnapshot] = useState<OverviewCountsSnapshot | null>(null);
  const countsSnapshotRef = useRef<OverviewCountsSnapshot | null>(null);
  const hasDataRef = useRef(syncInitial !== null);
  // What THIS screen shows now. "Unchanged" must be judged against it, not against the shared memCache:
  // another reader of the same key (the header) may have stored the new value first, and the screen then
  // kept showing the old one forever (2026-12-22: Home still said "assistant off" after it was switched on).
  const shownRef = useRef<T | null>(syncInitial);
  useEffect(() => { shownRef.current = data; }, [data]);
  const runIdRef = useRef(0);
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });

  // Sync in-memory update when queryKey changes
  useEffect(() => {
    if (!isMemCacheable(queryKey)) return undefined;
    const hit = memCache.get(queryKey);
    if (hit === undefined) return undefined;
    const t = setTimeout(() => {
      hasDataRef.current = true;
      setData(hit.value as T);
      updatedAtRef.current = hit.at || null;
      setUpdatedAt(hit.at || null);
      setLoading(false);
    }, 0);
    return () => clearTimeout(t);
  }, [queryKey]);

  // Offline read-cache: only non-PII config/task/report snapshots are hydrated from disk.
  // Overview is never disk-cached whole (held-alert items carry names); only its counts
  // snapshot is, and it is exposed separately — never dressed up as a live overview.
  useEffect(() => {
    if (queryKey === 'overview') {
      let active = true;
      void db.getFirstAsync<{ value: string }>('SELECT value FROM app_preferences WHERE key = ?', [OVERVIEW_SNAPSHOT_KEY]).then((row) => {
        if (!active) return;
        const snap = parseOverviewCountsSnapshot(row?.value);
        if (snap && !countsSnapshotRef.current) { countsSnapshotRef.current = snap; setCountsSnapshot(snap); }
      }).catch(() => {});
      return () => { active = false; };
    }
    if (!isDiskCacheable(queryKey)) return undefined;
    let active = true;
    void db.getFirstAsync<{ value: string }>('SELECT value FROM app_preferences WHERE key = ?', [`${CACHE_PREFIX}${queryKey}`]).then((row) => {
      if (!active || !row?.value) return;
      try {
        const parsed = JSON.parse(row.value) as T;
        if (!memCache.has(queryKey)) memCache.set(queryKey, { value: parsed, at: 0 });
        hasDataRef.current = true;
        setData((cur) => (cur === null ? parsed : cur));
        setLoading(false);
      } catch { /* ignore corrupt cache */ }
    }).catch(() => {});
    return () => { active = false; };
  }, [db, queryKey]);

  const run = useCallback(async (quiet = false, bust = false) => {
    const seq = ++runIdRef.current;
    if (bust) clearApiCache();
    if (!quiet) setLoading(true);
    try {
      const fresh = await loadRef.current();
      if (runIdRef.current !== seq) return;
      // R5: a poll that changed nothing must not rewrite SQLite or re-render the screen.
      // Compare against the last payload we kept; only store/set/write when it really changed.
      const prev = isMemCacheable(queryKey) ? memCache.get(queryKey)?.value : undefined;
      const unchanged = prev !== undefined && sameValue(prev, fresh);
      const now = Date.now();
      if (isMemCacheable(queryKey)) memCache.set(queryKey, { value: unchanged ? prev : fresh, at: now });
      // Re-render only when what THIS screen shows differs (R5 stays: an unchanged poll sets nothing).
      const shownSame = hasDataRef.current && shownRef.current !== null && sameValue(shownRef.current, fresh);
      if (!shownSame) {
        hasDataRef.current = true;
        const next = unchanged ? (prev as T) : fresh;
        shownRef.current = next;
        setData(next);
      }
      // A successful fetch confirms the shown data is current even when nothing
      // changed — but only re-render for the timestamp when the minute bucket
      // moves (or it was unknown), so unchanged polls stay render-free (R5).
      if (updatedAtRef.current === null || Math.floor(now / 60000) !== Math.floor(updatedAtRef.current / 60000)) {
        setUpdatedAt(now);
      }
      updatedAtRef.current = now;
      if (queryKey === 'overview') {
        const snap = overviewCountsSnapshot(fresh as unknown as Overview, now);
        const prevSnap = countsSnapshotRef.current;
        // Persist counts only, and only when they changed or the snapshot is
        // getting old — no SQLite write on every 30 s poll.
        if (snap && (!prevSnap || !sameValue(prevSnap.counts, snap.counts) || now - prevSnap.savedAt > 5 * 60000)) {
          countsSnapshotRef.current = snap;
          setCountsSnapshot(snap);
          void db.runAsync('INSERT OR REPLACE INTO app_preferences (key, value) VALUES (?, ?)', [OVERVIEW_SNAPSHOT_KEY, JSON.stringify(snap)]).catch(() => {});
        }
      }
      setError(null);
      setFails(0);
      if (isDiskCacheable(queryKey) && !unchanged) {
        void db.runAsync('INSERT OR REPLACE INTO app_preferences (key, value) VALUES (?, ?)', [`${CACHE_PREFIX}${queryKey}`, JSON.stringify(fresh)]).catch(() => {});
      }
    } catch (e) {
      if (runIdRef.current !== seq) return;
      setError(e instanceof Error ? e.message : 'কিছু একটা সমস্যা হয়েছে');
      setFails((n) => n + 1);
    } finally {
      if (runIdRef.current === seq) setLoading(false);
    }
  }, [db, queryKey]);
  const tick = useShell((st) => st.tick);
  useEffect(() => {
    if (tick === 0 || !enabled) return undefined;
    const t = setTimeout(() => { void run(true); }, 0);
    return () => clearTimeout(t);
  }, [tick, run, enabled]);
  const live = useCallback(() => {
    const first = setTimeout(() => { void run(hasDataRef.current); }, 0); // instant tab switches: quiet refresh when data is already on screen
    const cleanups: (() => void)[] = [() => clearTimeout(first)];
    if (everyMs) {
      // No timed refresh while the app is in the background; one quiet refresh when it comes back.
      const id = setInterval(() => { if (AppState.currentState === 'active') void run(true); }, everyMs);
      cleanups.push(() => clearInterval(id));
    }
    const appSub = AppState.addEventListener('change', (s) => { if (s === 'active') { void flush(); void run(true, true); } });
    cleanups.push(() => appSub.remove());
    // Real time: the phone service tells us the instant something changed, so the screen updates without waiting for the timer.
    // This stays subscribed even when a list has no timer (e.g. Home's hidden tabs): an inbox change still refreshes it.
    let pending: ReturnType<typeof setTimeout> | null = null;
    const off = onInboxChanged(() => { if (pending) clearTimeout(pending); pending = setTimeout(() => { void run(true, true); }, 250); });
    cleanups.push(() => { off(); if (pending) clearTimeout(pending); });
    return () => { cleanups.forEach((fn) => fn()); };
  }, [run, everyMs]);
  useEffect(() => (always && enabled ? live() : undefined), [always, enabled, live]);
  // P1-15/R5: timed polling only runs while this screen is focused — useFocusEffect's
  // cleanup clears the interval (and the inbox-changed listener) the moment it loses focus.
  // `always` loads (header, banner) are the only ones that keep polling in the background.
  useFocusEffect(useCallback(() => (always || !enabled ? undefined : live()), [always, enabled, live]));
  // Stable identity, so memoised rows that receive reload as a callback are not
  // re-rendered by every poll of the screen above them.
  const reload = useCallback(() => run(false, true), [run]);
  return { data, error, loading, fails, updatedAt, countsSnapshot, reload, setData };
}
