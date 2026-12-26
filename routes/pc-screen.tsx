import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Image, PanResponder, ScrollView, Pressable, StatusBar, TextInput, View, useWindowDimensions, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { Stack, router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useAppPreferences } from '../src/app/AppPreferences';
import { Page } from '../src/va/Page';
import { Pill, useKitColors } from '../src/va/ui/Kit';
import { setImmersive } from '../src/va/immersive';
import { desktopSocketUrl, forgetPanelSession, keyEvent, padMove, pcApi, pcPanel, retryDelay, toBase64, type Mod, type Scope } from '../src/va/pc';
import { PcKeyboard } from '../src/va/PcKeyboard';
import { useLiveDictation } from '../src/va/useLiveDictation';

type Quality = 'auto' | 'low' | 'medium' | 'high';
/** Full-screen picture size (owner 2026-12-22: "ফিট টু স্কিন — স্কিন ফিল করতে হবে, রিয়েল ফিল"):
 *  fill = the whole phone screen, nothing cut (default) · cover = bigger, top/bottom slide with two fingers ·
 *  fit = the exact shape with black sides. */
type Fit = 'fill' | 'cover' | 'fit';
type Geo = { ox: number; oy: number; iw: number; ih: number };
/** Where the PC picture sits inside the touch box (box-local px), before any zoom/pan. */
function geometry(bw: number, bh: number, r: number, fit: Fit, full: boolean): Geo {
  if (!full || fit === 'fill' || bw <= 0 || bh <= 0 || r <= 0) return { ox: 0, oy: 0, iw: bw, ih: bh };
  const iw = fit === 'fit' ? Math.min(bw, bh * r) : Math.max(bw, bh * r);
  const ih = iw / r;
  return { ox: (bw - iw) / 2, oy: (bh - ih) / 2, iw, ih };
}

/** Owner 2026-12-22: a player-style control — icon with a short label under it, never cut, easy to hit (48 dp tall). */
function Ctl({ icon, label, onPress, on, disabled, dark, color }: {
  icon: string; label: string; onPress: () => void; on?: boolean; disabled?: boolean; dark?: boolean; color: string;
}) {
  const fg = on || dark ? '#f8fafc' : color;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!on, disabled: !!disabled }}
      disabled={disabled} hitSlop={4} onPress={onPress}
      style={({ pressed }) => ({ flex: 1, minWidth: 46, minHeight: 50, paddingHorizontal: 2, paddingVertical: 5, borderRadius: 12,
        alignItems: 'center', justifyContent: 'center', gap: 3,
        backgroundColor: on ? '#10b981' : dark ? 'rgba(15,23,42,0.82)' : 'transparent', opacity: disabled ? 0.4 : pressed ? 0.65 : 1 })}>
      <AppIcon name={icon as never} size={21} color={fg} />
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ fontSize: 11, lineHeight: 14, color: fg }}>{label}</Text>
    </Pressable>
  );
}

/** Round button on the full-screen player's side bar. */
function Btn({ icon, label, onPress, on }: { icon: string; label: string; onPress: () => void; on?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4}
      style={({ pressed }) => ({ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center',
        backgroundColor: on ? '#10b981' : 'rgba(15,23,42,0.78)', opacity: pressed ? 0.7 : 1 })}>
      <AppIcon name={icon as never} size={20} color="#f8fafc" />
    </Pressable>
  );
}

/** A settings chip that wraps to the next line instead of being cut; same look on the dark player and the page. */
function Chip({ label, icon, on, onPress, dark, color, disabled }: {
  label: string; icon?: string; on?: boolean; onPress: () => void; dark: boolean; color: string; disabled?: boolean;
}) {
  const fg = on ? '#ffffff' : dark ? '#e2e8f0' : color;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!on, disabled: !!disabled }}
      disabled={disabled} hitSlop={3} onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 20,
        borderWidth: 1, borderColor: on ? '#10b981' : dark ? 'rgba(148,163,184,0.35)' : 'rgba(148,163,184,0.45)',
        backgroundColor: on ? '#10b981' : dark ? 'rgba(30,41,59,0.9)' : 'transparent', opacity: disabled ? 0.4 : pressed ? 0.7 : 1 })}>
      {icon ? <AppIcon name={icon as never} size={17} color={fg} /> : null}
      <Text style={{ fontSize: 13, color: fg }}>{label}</Text>
    </Pressable>
  );
}

/** One key of the tidy key panel (owner 2026-12-26): every key in a row has the same width and height. */
function KeyTile({ icon, label, a11y, onPress, on, dark, color, side }: {
  icon: string; label?: string; a11y?: string; onPress: () => void; on?: boolean; dark: boolean; color: string; side?: boolean;
}) {
  const fg = on ? '#ffffff' : dark ? '#e2e8f0' : color;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{ selected: !!on }} onPress={onPress}
      style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: label && !side ? 62 : 52, borderRadius: 12, paddingHorizontal: side ? 12 : 4, paddingVertical: 6,
        flexDirection: side ? 'row' : 'column', alignItems: 'center', justifyContent: side ? 'flex-start' : 'center', gap: side ? 10 : 4,
        borderWidth: 1, borderColor: on ? '#10b981' : 'rgba(148,163,184,0.28)',
        backgroundColor: on ? '#10b981' : dark ? 'rgba(30,41,59,0.9)' : 'rgba(148,163,184,0.10)', opacity: pressed ? 0.6 : 1 })}>
      <AppIcon name={icon as never} size={side ? 20 : 22} color={fg} />
      {label ? (
        <Text numberOfLines={side ? 2 : 1} adjustsFontSizeToFit={!side} minimumFontScale={0.75}
          style={{ flexShrink: 1, fontSize: side ? 13 : 12, lineHeight: side ? 19 : 17, color: fg, textAlign: side ? 'left' : 'center' }}>{label}</Text>
      ) : null}
    </Pressable>
  );
}
type Ev = Record<string, unknown> & { type: string };

/** Hold still this long, then move = drag (select / move a window). A quick swipe scrolls instead (owner 2026-12-22:
 *  "ক্লিক করলে সিলেক্ট হয়ে যায়" — any wobble used to start a drag and select text). */
const HOLD_DRAG_MS = 280;
const LONG_MS = 700;            // hold without moving = right click
/** Touch callbacks read the time through this (they run on touch, never during render). */
const clock = () => Date.now();
const TAP_SLOP = 12;
const SWIPE_STEP = 30;          // px of one-finger swipe per wheel notch
const DOUBLE_MS = 320;          // a second tap this soon …
const DOUBLE_PX = 28;           // … this close lands on the very same PC point, so Windows sees a double click
const PAD_FLUSH_MS = 28;
const PAGE_GUTTER = 16;         // the page's side space, given back to the picture
const OFFLINE_RETRY_MS = 15_000; // PC offline: look again this often while the page is open

/**
 * Live PC screen, laid out like a video player (owner 2026-12-22): the picture as big as it fits, a short row of
 * touch-friendly controls under it, everything else inside the player's own settings panel.
 * Touch: tap = click (at once), two quick taps = double click, hold = right click, hold-then-move = drag,
 * swipe = scroll (or move the zoomed picture), two fingers = scroll & pinch zoom.
 * Opens and connects by itself: the app's own lock (PIN) is the guard, no fingerprint here (owner 2026-12-26).
 * At the Windows lock screen the PIN is typed here.
 */
/** Wall clock for the frame watchdog (kept outside the component: only event handlers call it). */
const nowMs = () => Date.now();

export default function PcLiveScreen() {
  const { language } = useAppPreferences();
  const bn = language === 'bn';
  const t = (b: string, e: string) => (bn ? b : e);
  const { pal } = useKitColors();

  // Two picture layers: the new frame decodes in the hidden one and is shown only when ready → no black blink.
  const [layers, setLayers] = useState<[string, string]>(['', '']);
  const [front, setFront] = useState<0 | 1>(0);
  const [state, setState] = useState<'connecting' | 'live' | 'retry' | 'closed'>('connecting');
  const [mode, setMode] = useState<'desktop' | 'login'>('desktop');
  const [quality, setQuality] = useState<Quality>('auto');  // owner 2026-12-22: picks the picture size by the line's speed
  const [kbd, setKbd] = useState(false);
  const [settings, setSettings] = useState(false); // the player's own settings panel (everything rarely used)
  const [bar, setBar] = useState(true);            // full-screen player: side bar shown (hides by itself)
  const kbdPrev = useRef('');                     // what the phone's box holds now (uncontrolled)
  const kbdClearing = useRef(false);
  const [ratio, setRatio] = useState(16 / 9);
  const [view, setView] = useState({ s: 1, tx: 0, ty: 0 });
  // Owner 2026-12-22: never turn the phone by itself — the page opens upright; turning the phone sideways (or the
  // "বড় পর্দা" button) is what brings the full-screen player.
  const [fullPick, setFull] = useState(false);
  const [fit, setFit] = useState<Fit>('fill');
  const [bsz, setBsz] = useState({ w: 0, h: 0 });  // the touch box's size, for drawing the picture
  const [monitor, setMonitor] = useState(1);
  const [note, setNote] = useState('');
  const [pad, setPad] = useState(false);          // touchpad mode: the finger moves the PC mouse like a laptop pad
  const [fullKbd, setFullKbd] = useState(false);  // F-keys, Del/Home/End, arrows, shortcuts
  const [mods, setMods] = useState<Mod[]>([]);    // sticky Shift/Ctrl/Alt/Win
  const [privacy, setPrivacy] = useState(false);  // PC's own screen dark while we work
  const [typed, setTyped] = useState('');          // what already went to the PC — shown in full (owner 2026-12-22)
  const followRef = useRef(false);                 // keyboard open + no manual zoom/pan since: follow the PC's text cursor
  const lastTapRef = useRef<{ x: number; y: number } | null>(null);
  const prevTap = useRef({ at: 0, lx: 0, ly: 0, pc: { x: 0, y: 0 } });
  const [tapDot, setTapDot] = useState<{ x: number; y: number; right: boolean } | null>(null);
  const dotTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A short visible ring where the finger touched (box-local px), so every click is confirmed on the phone. */
  const showDot = (x: number, y: number, right = false) => {
    setTapDot({ x, y, right });
    if (dotTimer.current) clearTimeout(dotTimer.current);
    dotTimer.current = setTimeout(() => setTapDot(null), 450);
  };
  const focusRef = useRef<(nx: number, ny: number) => void>(() => {});
  const padRef = useRef(pad);
  const modsRef = useRef(mods);
  const modeRef = useRef(mode);
  useEffect(() => { padRef.current = pad; }, [pad]);
  useEffect(() => { modsRef.current = mods; }, [mods]);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  const { width: W, height: H } = useWindowDimensions();
  const full = fullPick || W > H;  // the phone held sideways = the full-screen player
  const monitorRef = useRef({ asked: 0, at: 0 });
  useEffect(() => { setImmersive(full); return () => setImmersive(false); }, [full]);
  // Leaving the app (home button, another app, screen off) ends the live screen at once: the PC picture stops,
  // nothing streams in the background, and the app opens again on the home screen behind its own lock.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'background') return;
      ws.current?.close(); ws.current = null;
      setImmersive(false);
      router.replace('/');
    });
    return () => sub.remove();
  }, []);

  const ws = useRef<WebSocket | null>(null);
  const box = useRef({ x: 0, y: 0, w: 1, h: 1 });
  const boxRef = useRef<View>(null);
  const viewRef = useRef(view);
  const geoRef = useRef({ ratio: 16 / 9, fit: 'fill' as Fit, full: false });
  useEffect(() => { geoRef.current = { ratio, fit, full }; }, [ratio, fit, full]);
  const geo = (): Geo => { const b = box.current; const g = geoRef.current; return geometry(b.w, b.h, g.ratio, g.fit, g.full); };
  /** The picture is bigger than the box (cover, or zoomed in): two fingers move it instead of scrolling the PC. */
  const overflowing = () => { const g = geo(); const b = box.current; const sc = viewRef.current.s; return g.iw * sc > b.w + 1 || g.ih * sc > b.h + 1; };
  const input = useRef<TextInput>(null);
  const buf = useRef({ front: 0 as 0 | 1, loading: false, next: '', since: 0, uris: ['', ''] as [string, string] });
  const relBuf = useRef({ dx: 0, dy: 0, timer: null as ReturnType<typeof setTimeout> | null });

  /** The frame is on screen (or given up): ask the PC for the next one. One frame in flight keeps a slow line current. */
  const ack = () => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send('{"type":"ack"}'); };
  /** Show a frame: if one is still decoding, keep only the newest waiting (old frames are dropped, never queued). */
  const pushFrame = (uri: string) => {
    const b = buf.current;
    // #51 (owner 2026-12-22): a decode that never reports back must not freeze the screen — after 2 s it is given up
    if (b.loading && nowMs() - b.since > 2000) b.loading = false;
    if (b.loading) { b.next = uri; return; }
    const back = (b.front ^ 1) as 0 | 1;
    if (uri === b.uris[b.front]) { ack(); return; } // the same picture is already on screen
    if (uri === b.uris[back]) {
      // #51: the server resends an unchanged frame; the back layer already holds it, so <Image> fires no onLoad and the
      // buffer used to stay "loading" forever — every later frame waited unseen until the page was opened again. Show it now.
      b.front = back;
      setFront(back);
      ack();
      return;
    }
    b.loading = true;
    b.since = nowMs();
    b.uris[back] = uri;
    setLayers((l) => (back === 0 ? [uri, l[1]] : [l[0], uri]));
  };
  const onLayerFail = (i: 0 | 1) => {
    const b = buf.current;
    if (i === b.front) return;
    b.loading = false;
    b.uris[i] = '';
    if (b.next) { const n = b.next; b.next = ''; pushFrame(n); } else ack();
  };
  const onLayerLoad = (i: 0 | 1) => {
    const b = buf.current;
    if (i === b.front) return;
    b.front = i;
    setFront(i);
    b.loading = false;
    if (b.next) { const n = b.next; b.next = ''; pushFrame(n); } else ack();
  };
  useEffect(() => { viewRef.current = view; }, [view]);

  const send = (ev: Ev) => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(ev)); };
  const flushRel = () => {
    const r = relBuf.current;
    if (r.timer) { clearTimeout(r.timer); r.timer = null; }
    if (r.dx || r.dy) { send({ type: 'move_rel', dx: r.dx, dy: r.dy }); r.dx = 0; r.dy = 0; }
  };
  const queueRel = (dx: number, dy: number) => {
    const r = relBuf.current;
    r.dx += dx; r.dy += dy;
    if (!r.timer) r.timer = setTimeout(flushRel, PAD_FLUSH_MS);
  };

  // ── open: ticket → socket; reconnects by itself when the line drops (6 quick tries, then every 15 s) ──
  const qualityRef = useRef(quality);
  useEffect(() => { qualityRef.current = quality; }, [quality]);
  useEffect(() => {
    let alive = true;
    let tries = 0;
    const rb = relBuf.current;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    // After the PC is unlocked from the login screen it says "need_panel" and closes the login-only line (4001):
    // then the next line must use a full panel session, even if the server still reports the PC as locked for a moment.
    let forcePanel = false;
    let scope: Scope = 'panel';
    const connect = async () => {
      try {
        const st = (await pcApi.status())[0];
        if (!st?.online) throw new Error('offline');
        scope = forcePanel || !st.locked ? 'panel' : 'unlock';
        const url = await desktopSocketUrl(scope);
        if (!alive) return;
        const sock = new WebSocket(url);
        sock.binaryType = 'arraybuffer';
        sock.onopen = () => {
          tries = 0; setState('live');
          sock.send('{"type":"hello","ack":true}');  // older PCs ignore it and keep streaming as before
          sock.send(JSON.stringify({ type: 'quality', quality: qualityRef.current }));
        };
        sock.onmessage = (m) => {
          if (typeof m.data === 'string') {
            try {
              const j = JSON.parse(m.data) as { type?: string; need_panel?: boolean };
              if (j.type === 'privacy') setPrivacy(!!(j as { enabled?: boolean }).enabled);
              else if (j.type === 'caret') {
                const c = j as { x?: number; y?: number };
                if (typeof c.x === 'number' && typeof c.y === 'number') focusRef.current(c.x, c.y);
              }
              else if (j.type === 'login_screen') setMode('login');
              else if (j.type === 'unlocked') {
                setMode('desktop');
                if (j.need_panel) { forcePanel = true; setNote(t('পিসি খুলেছে, পর্দা আবার আনা হচ্ছে…', 'PC unlocked, reconnecting…')); }
              }
              else if (j.type === 'locked' && monitorRef.current.asked > 1 && Date.now() - monitorRef.current.at < 5000) {
                monitorRef.current.asked = 1;
                setMonitor(1);
                sock.send(JSON.stringify({ type: 'monitor', monitor: 1 }));
              }
            } catch { /* ignore */ }
          } else if (m.data instanceof ArrayBuffer) {
            pushFrame(`data:image/jpeg;base64,${toBase64(m.data)}`);
          }
        };
        sock.onclose = (e) => {
          if (ws.current === sock) ws.current = null;
          if (e.code === 4001) {
            // login-only line ended because the PC is now unlocked: fetch a panel session and come straight back
            forcePanel = true;
            forgetPanelSession('unlock');
            if (alive) { tries = 0; setState('connecting'); retryTimer = setTimeout(connect, 300); }
            return;
          }
          if (e.code === 1008 || e.code === 4401 || e.code === 1006) forgetPanelSession(scope);
          retry();
        };
        ws.current = sock;
      } catch {
        forgetPanelSession(scope);
        retry();
      }
    };
    const retry = () => {
      if (!alive) return;
      tries += 1;
      if (tries > 6) {
        // PC off or asleep: keep looking quietly, so the picture comes back by itself once it is on (owner 2026-12-26)
        setState('closed');
        buf.current.loading = false;
        retryTimer = setTimeout(connect, OFFLINE_RETRY_MS);
        return;
      }
      setState('retry');
      buf.current.loading = false;
      retryTimer = setTimeout(connect, retryDelay(tries));
    };
    void connect();
    return () => { alive = false; if (retryTimer) clearTimeout(retryTimer); if (rb.timer) clearTimeout(rb.timer); ws.current?.close(); ws.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setQ = (q: Quality) => { setQuality(q); send({ type: 'quality', quality: q }); };

  // ── touch → PC coordinates (0..1), using box-local coords so status bar / header never shift taps ──
  const clampView = (s: number, tx: number, ty: number) => {
    const b = box.current;
    const g = geo();
    const cs = Math.max(1, Math.min(4, s) <= 1.001 ? 1 : Math.min(4, s));
    // the picture may move only as far as it is bigger than the box (never shows empty space past its edge)
    const maxX = Math.max(0, (g.iw * cs - b.w) / 2);
    const maxY = Math.max(0, (g.ih * cs - b.h) / 2);
    return { s: cs, tx: Math.max(-maxX, Math.min(maxX, tx)), ty: Math.max(-maxY, Math.min(maxY, ty)) };
  };
  /** Zoom the picture onto one PC point (0..1) so typed text is readable — only while following the cursor. */
  const focusOn = (nx: number, ny: number) => {
    if (!followRef.current) return;
    const b = box.current;
    const g = geo();
    const s = Math.max(viewRef.current.s, 2.2);
    const next = clampView(s, -s * (g.ox + nx * g.iw - b.w / 2), -s * (g.oy + ny * g.ih - b.h / 2));
    viewRef.current = next;
    setView(next);
  };
  useEffect(() => { focusRef.current = focusOn; });
  const toPc = (locX: number, locY: number) => {
    const b = box.current;
    const { s, tx, ty } = viewRef.current;
    const cx = b.w / 2;
    const cy = b.h / 2;
    const x = cx + (locX - cx - tx) / s;
    const y = cy + (locY - cy - ty) / s;
    const g = geo();
    return { x: Math.max(0, Math.min(1, (x - g.ox) / Math.max(1, g.iw))), y: Math.max(0, Math.min(1, (y - g.oy) / Math.max(1, g.ih))) };
  };

  const gRef = useRef({
    startX: 0, startY: 0, startPageX: 0, startPageY: 0, moved: false, long: false,
    timer: null as ReturnType<typeof setTimeout> | null,
    lastTap: 0, pinchDist: 0, pinchS: 1, pinchTx: 0, pinchTy: 0, pinchMidX: 0, pinchMidY: 0,
    twoY: 0, wasPinch: false, panTx: 0, panTy: 0, panStartX: 0, panStartY: 0, down: false,
    startT: 0, swipe: false, swipeY: 0,
    // touchpad
    lastX: 0, lastY: 0, lastT: 0, maxTouches: 1, lastPadTap: 0,
  });

  const pinchZoomOrScroll = (e: GestureResponderEvent, allowScrollAt?: { x: number; y: number }) => {
    const g = gRef.current;
    const [a, b] = e.nativeEvent.touches;
    if (!a || !b) return;
    const d = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
    const mxPage = (a.pageX + b.pageX) / 2;
    const myPage = (a.pageY + b.pageY) / 2;
    const bRect = box.current;
    const mx = mxPage - bRect.x;
    const my = myPage - bRect.y;
    if (!g.pinchDist) {
      g.pinchDist = Math.max(10, d);
      g.pinchS = viewRef.current.s;
      g.pinchTx = viewRef.current.tx;
      g.pinchTy = viewRef.current.ty;
      g.pinchMidX = mx;
      g.pinchMidY = my;
      g.twoY = myPage;
      g.wasPinch = true;
      return;
    }
    const distDelta = Math.abs(d - g.pinchDist);
    const ratioS = d / g.pinchDist;
    const over = overflowing();
    if (distDelta > 10 || viewRef.current.s > 1 || over) {
      followRef.current = false;
      const nextS = Math.max(1, Math.min(4, g.pinchS * ratioS));
      const cx = bRect.w / 2;
      const cy = bRect.h / 2;
      const u = (g.pinchMidX - cx - g.pinchTx) / g.pinchS;
      const v = (g.pinchMidY - cy - g.pinchTy) / g.pinchS;
      const next = clampView(nextS, mx - cx - nextS * u, my - cy - nextS * v);
      viewRef.current = next;
      setView(next);
    }
    const dy = myPage - g.twoY;
    // zoomed in: two fingers move the picture (never scroll the PC); full view: two fingers scroll the PC
    if (viewRef.current.s <= 1.001 && !over && Math.abs(dy) > 22 && distDelta < 22) {
      if (allowScrollAt) send({ type: 'scroll', ...allowScrollAt, dy: dy > 0 ? 3 : -3 });
      else send({ type: 'scroll', dy: dy > 0 ? 3 : -3 });
      g.twoY = myPage;
    }
  };

  // ── touchpad mode: smooth throttled relative mouse moves + 2-finger pinch zoom & scroll ──
  const padGrant = (pageX: number, pageY: number) => {
    const g = gRef.current;
    const now = clock();
    Object.assign(g, {
      startX: pageX, startY: pageY, lastX: pageX, lastY: pageY, lastT: now,
      moved: false, maxTouches: 1, twoY: 0, pinchDist: 0, wasPinch: false, down: false,
    });
    if (now - g.lastPadTap < 280) { g.down = true; flushRel(); send({ type: 'mousedown' }); }
  };
  const padMoveEv = (e: GestureResponderEvent) => {
    const g = gRef.current;
    const touches = e.nativeEvent.touches.length;
    if (touches >= 2) {
      g.maxTouches = 2; g.moved = true;
      pinchZoomOrScroll(e);
      return;
    }
    if (g.wasPinch) {
      // Finger lifted after 2-finger pinch/scroll: re-anchor cleanly without jumping cursor
      g.wasPinch = false; g.pinchDist = 0;
      g.lastX = e.nativeEvent.pageX; g.lastY = e.nativeEvent.pageY; g.lastT = clock();
      return;
    }
    const { pageX, pageY } = e.nativeEvent;
    if (!g.moved) {
      if (Math.hypot(pageX - g.startX, pageY - g.startY) <= TAP_SLOP) return;
      g.moved = true;
      g.lastX = pageX; g.lastY = pageY; g.lastT = clock();
      return;
    }
    const now = clock();
    const m = padMove(pageX - g.lastX, pageY - g.lastY, now - g.lastT);
    if (m.dx || m.dy) { queueRel(m.dx, m.dy); g.lastX = pageX; g.lastY = pageY; g.lastT = now; }
  };
  const padRelease = () => {
    const g = gRef.current;
    flushRel();
    if (g.down) { send({ type: 'mouseup' }); g.down = false; g.lastPadTap = 0; return; }
    if (g.moved && g.maxTouches < 2) return;
    if (g.maxTouches >= 2) { if (!g.wasPinch && (!g.moved || !g.twoY)) send({ type: 'click_current', button: 'right' }); return; }
    send({ type: 'click_current' });
    g.lastPadTap = clock();
  };

  const clearTimer = () => { if (gRef.current.timer) { clearTimeout(gRef.current.timer); gRef.current.timer = null; } };

  // The handlers below are touch callbacks (they never run during render); the compiler cannot see that through PanResponder.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,  // the page must not steal a drag from the PC screen
    onPanResponderGrant: (e) => {
      if (padRef.current) { padGrant(e.nativeEvent.pageX, e.nativeEvent.pageY); return; }
      const { locationX, locationY, pageX, pageY } = e.nativeEvent;
      // Keep window origin fresh for 2-finger midpoint math without affecting single-finger locationX/Y
      boxRef.current?.measureInWindow((x, y, w, h) => {
        if (w > 0 && h > 0) box.current = { x, y, w, h };
      });
      Object.assign(gRef.current, {
        startX: locationX, startY: locationY, startPageX: pageX, startPageY: pageY, startT: clock(),
        moved: false, long: false, pinchDist: 0, wasPinch: false, down: false, swipe: false, swipeY: pageY,
        panTx: viewRef.current.tx, panTy: viewRef.current.ty, panStartX: pageX, panStartY: pageY,
      });
      clearTimer();
      gRef.current.timer = setTimeout(() => {
        if (gRef.current.moved || e.nativeEvent.touches.length > 1) return;
        gRef.current.long = true;
        const p = toPc(gRef.current.startX, gRef.current.startY);
        send({ type: 'click', ...p, button: 'right' });  // hold = right click, as in Remote Desktop
        showDot(gRef.current.startX, gRef.current.startY, true);
      }, LONG_MS);
    },
    onPanResponderMove: (e) => {
      if (padRef.current) { padMoveEv(e); return; }
      const g = gRef.current;
      const touches = e.nativeEvent.touches.length;
      if (touches >= 2) {
        clearTimer();
        g.moved = true;
        g.swipe = false;
        pinchZoomOrScroll(e, toPc(g.startX, g.startY));
        return;
      }
      if (g.wasPinch) {
        // One finger lifted after pinch: re-anchor so the screen never jumps
        g.wasPinch = false;
        g.pinchDist = 0;
        g.panTx = viewRef.current.tx;
        g.panTy = viewRef.current.ty;
        g.panStartX = e.nativeEvent.pageX;
        g.panStartY = e.nativeEvent.pageY;
        g.swipeY = e.nativeEvent.pageY;
        return;
      }
      if (g.long) return;  // the right click already happened
      const { pageX, pageY } = e.nativeEvent;
      if (!g.moved) {
        if (Math.hypot(pageX - g.startPageX, pageY - g.startPageY) <= TAP_SLOP) return;
        g.moved = true;
        clearTimer();
        if (clock() - g.startT >= HOLD_DRAG_MS && modeRef.current === 'desktop') {
          // held still first, then moved: press the mouse down and drag (select text, move a window)
          g.down = true;
          send({ type: 'mousedown', ...toPc(g.startX, g.startY) });
          showDot(g.startX, g.startY, true);
        } else {
          g.swipe = true;  // a quick swipe: scroll the PC, or move the picture when it is zoomed in
        }
      }
      const curLocX = g.startX + (pageX - g.startPageX);
      const curLocY = g.startY + (pageY - g.startPageY);
      if (g.down) { send({ type: 'move', ...toPc(curLocX, curLocY) }); return; }
      if (!g.swipe) return;
      if (viewRef.current.s > 1.001) {
        followRef.current = false;
        const next = clampView(viewRef.current.s, g.panTx + (pageX - g.panStartX), g.panTy + (pageY - g.panStartY));
        viewRef.current = next;
        setView(next);
        return;
      }
      const dy = pageY - g.swipeY;
      if (modeRef.current === 'desktop' && Math.abs(dy) >= SWIPE_STEP) {
        const notches = Math.max(1, Math.min(4, Math.floor(Math.abs(dy) / SWIPE_STEP)));
        send({ type: 'scroll', ...toPc(g.startX, g.startY), dy: (dy > 0 ? 3 : -3) * notches });
        g.swipeY = pageY;
      }
    },
    onPanResponderRelease: (e) => {
      if (padRef.current) { padRelease(); return; }
      clearTimer();
      const g = gRef.current;
      const { pageX, pageY } = e.nativeEvent;
      const curLocX = g.startX + (pageX - g.startPageX);
      const curLocY = g.startY + (pageY - g.startPageY);
      if (g.down) { send({ type: 'mouseup', ...toPc(curLocX, curLocY) }); g.down = false; return; }
      if (g.moved || g.long) return;
      // A tap clicks at once (no waiting). A second quick tap close by lands on the same PC point → Windows double click.
      const now = clock();
      const pt = prevTap.current;
      const again = now - pt.at < DOUBLE_MS && Math.hypot(g.startX - pt.lx, g.startY - pt.ly) < DOUBLE_PX;
      const p = again ? pt.pc : toPc(g.startX, g.startY);
      prevTap.current = again ? { at: 0, lx: 0, ly: 0, pc: p } : { at: now, lx: g.startX, ly: g.startY, pc: p };
      lastTapRef.current = p;
      showDot(g.startX, g.startY);
      send({ type: 'click', ...p });
    },
    onPanResponderTerminate: () => { if (padRef.current) { flushRel(); if (gRef.current.down) { send({ type: 'mouseup' }); gRef.current.down = false; } return; } clearTimer(); if (gRef.current.down) { send({ type: 'mouseup', ...toPc(gRef.current.startX, gRef.current.startY) }); gRef.current.down = false; } },
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width: lw, height: lh } = e.nativeEvent.layout;
    if (lw > 0 && lh > 0) { box.current = { ...box.current, w: lw, h: lh }; setBsz({ w: lw, h: lh }); }
    boxRef.current?.measureInWindow((x, y, w, h) => {
      if (w > 0 && h > 0) box.current = { x, y, w, h };
    });
  };

  // ── keyboard: the box is uncontrolled; each change is diffed against what it held before, so only the
  // new letters go to the PC (Gboard autocorrect = backspaces + the new word, exactly like on the PC).
  // Owner 2026-12-22: the old one-space sentinel re-sent the whole word on every key ("hhehel…").
  const clearBox = () => { kbdClearing.current = true; kbdPrev.current = ''; input.current?.clear(); setTimeout(() => { kbdClearing.current = false; }, 120); };
  /** Send only the change from `before` to `after`: backspaces for what went away, then the new letters. */
  const sendDiff = (before: string, after: string) => {
    const prev = Array.from(before);
    const next = Array.from(after);
    let p = 0;
    while (p < prev.length && p < next.length && prev[p] === next[p]) p += 1;
    const removed = prev.length - p;
    const added = next.slice(p).join('');
    for (let k = 0; k < removed; k += 1) send({ type: 'key', key: 'backspace' });
    if (removed) setTyped((x) => Array.from(x).slice(0, -removed).join(''));
    if (added) { send({ type: 'type', text: added }); setTyped((x) => (x + added).slice(-400)); }
  };
  // Voice typing (owner 2026-12-22): speak, the words go to the PC as they are heard; a corrected
  // guess is fixed on the PC the same way (backspace + the better word).
  const [voiceText, setVoiceText] = useState('');
  const voicePrev = useRef('');
  const dictation = useLiveDictation({
    bn, text: voiceText,
    setText: (next) => { sendDiff(voicePrev.current, next); voicePrev.current = next; setVoiceText(next); },
    onNotice: () => undefined,
  });
  const onType = (v: string) => {
    if (kbdClearing.current && v === '') return;
    const prev = Array.from(kbdPrev.current);
    const next = Array.from(v);
    let p = 0;
    while (p < prev.length && p < next.length && prev[p] === next[p]) p += 1;
    const removed = prev.length - p;
    const added = next.slice(p).join('');
    kbdPrev.current = v;
    for (let k = 0; k < removed; k += 1) send({ type: 'key', key: 'backspace' });
    if (removed) setTyped((x) => Array.from(x).slice(0, -removed).join(''));
    if (added) {
      if (Array.from(added).length === 1 && modsRef.current.length) pressKey(added.toLowerCase());
      else { send({ type: 'type', text: added }); setTyped((x) => (x + added).slice(-400)); }
    }
    if (next.length > 200 && v.endsWith(' ')) clearBox();
  };
  /** A key, together with any held Shift/Ctrl/Alt/Win (which then let go). */
  const pressKey = (k: string) => { send(keyEvent(k, modsRef.current)); if (modsRef.current.length) setMods([]); };
  const key = pressKey;
  const toggleMod = (m: Mod) => setMods((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));
  const togglePrivacy = () => send({ type: 'privacy', enabled: !privacy });

  const title = mode === 'login' ? t('পিসির তালা খোলার পর্দা', 'PC sign-in screen') : t('পিসির লাইভ পর্দা', 'PC live screen');
  const msg = state === 'connecting' ? t('পিসির সাথে যুক্ত হচ্ছি…', 'Connecting to the PC…')
      : state === 'retry' ? t('সংযোগ কেটেছে — আবার যুক্ত হচ্ছি…', 'Connection dropped — reconnecting…')
        : state === 'closed' ? t('পিসি এখন পাওয়া যাচ্ছে না। চালু হলে নিজে থেকেই যুক্ত হবে।', 'The PC is not reachable. It will connect by itself when it is on.') : '';

  const hot = (keys: string[]) => send({ type: 'hotkey', keys });
  const nextMonitor = () => {
    const m = monitor >= 3 ? 1 : monitor + 1;
    monitorRef.current = { asked: m, at: Date.now() };
    setMonitor(m);
    send({ type: 'monitor', monitor: m });
  };
  const flash = (text: string) => { setNote(text); setTimeout(() => setNote(''), 2500); };
  // Owner check 2026-12-22: the phone's back key in the full-screen player left the whole PC screen.
  // Back now steps out one layer at a time: settings → keyboard → full screen; only then the page closes.
  // Held sideways the player IS the view, so the first back only says how to leave; a second back within 2 s leaves.
  const backAt = useRef(0);
  useEffect(() => {
    if (!full && !settings && !kbd) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settings) { setSettings(false); return true; }
      if (kbd) { setKbd(false); return true; }
      if (fullPick) { setFull(false); return true; }
      const now = Date.now();
      if (now - backAt.current < 2000) return false;
      backAt.current = now;
      setNote(bn ? 'ফোন সোজা করে ধরুন — বা আবার পেছনে চাপুন' : 'Hold the phone upright, or press back again');
      setTimeout(() => setNote(''), 2500);
      return true;
    });
    return () => sub.remove();
  }, [full, fullPick, settings, kbd, bn]);
  const pullClip = async () => {
    try { const r = await pcPanel.clipboardGet(); await Clipboard.setStringAsync(r.text || ''); flash(t('পিসির কপি ফোনে এসেছে', 'PC clipboard copied to phone')); } catch { flash(t('আনা গেল না', 'Could not get it')); }
  };
  const pushClip = async () => {
    try { const text = await Clipboard.getStringAsync(); if (!text) { flash(t('ফোনে কিছু কপি করা নেই', 'Phone clipboard is empty')); return; } await pcPanel.clipboardSet(text, true); flash(t('ফোনের কপি পিসিতে বসানো হয়েছে', 'Pasted on the PC')); } catch { flash(t('পাঠানো গেল না', 'Could not send it')); }
  };
  const openKbd = () => {
    setKbd(true);
    setTyped('');
    followRef.current = true;
    if (lastTapRef.current) focusOn(lastTapRef.current.x, lastTapRef.current.y);
    setTimeout(() => input.current?.focus(), 80);
  };
  const resetZoom = () => { followRef.current = false; setView({ s: 1, tx: 0, ty: 0 }); };

  // The picture box: full width in portrait; full screen = the WHOLE phone screen is the touch area and the picture
  // fills it (owner 2026-12-22: "ফিট টু স্কিন"), or the shape chosen in settings.
  const pic = geometry(bsz.w, bsz.h, ratio, fit, full);
  // Upright (owner 2026-12-26 "আরও বড়"): edge to edge, and up to 1.3× taller where the phone has room. The true shape is
  // kept while typing (the phone's keyboard needs the space) and when "পুরোটা দেখুন" is chosen in settings.
  const tall = kbd || fullKbd || fit === 'fit' ? 1 : Math.max(1, Math.min(1.3, (H * 0.34) / (W / ratio)));
  const screen = (
    <View ref={boxRef} onLayout={onLayout} {...responder.panHandlers}
      style={full ? { width: '100%', height: '100%', overflow: 'hidden', backgroundColor: '#000' }
        : { marginHorizontal: -PAGE_GUTTER, aspectRatio: ratio / tall, overflow: 'hidden', backgroundColor: '#000' }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}>
        {([0, 1] as const).map((i) => (layers[i] ? (
          <Image key={i} source={{ uri: layers[i] }} fadeDuration={0} resizeMode="stretch" onLoad={(e) => {
            onLayerLoad(i);
            const src = e.nativeEvent.source;
            if (src?.width && src?.height) { const r = src.width / src.height; if (Math.abs(r - ratio) > 0.01) setRatio(r); }
          }}
            onError={() => onLayerFail(i)}
            style={{ position: 'absolute', left: pic.ox, top: pic.oy, width: bsz.w ? pic.iw : '100%', height: bsz.h ? pic.ih : '100%', opacity: i === front ? 1 : 0,
              transform: [{ translateX: view.tx }, { translateY: view.ty }, { scale: view.s }] }} />
        ) : null))}
      </View>
      {tapDot ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: tapDot.x - 14, top: tapDot.y - 14, width: 28, height: 28, borderRadius: 14,
          borderWidth: 2, borderColor: tapDot.right ? '#f59e0b' : '#38bdf8', backgroundColor: tapDot.right ? 'rgba(245,158,11,0.25)' : 'rgba(56,189,248,0.25)' }} />
      ) : null}
      {state !== 'live' && msg ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 8, backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <Text style={{ color: '#fff', textAlign: 'center' }}>{msg}</Text>
        </View>
      ) : null}
    </View>
  );

  // Full-screen player: the side bar steps aside after a few seconds so the whole picture shows; the handle brings it back.
  useEffect(() => {
    if (!full || !bar || settings || kbd || fullKbd) return undefined;
    const tm = setTimeout(() => setBar(false), 4000);
    return () => clearTimeout(tm);
  }, [full, bar, settings, kbd, fullKbd]);

  const closeKbd = () => { if (dictation.listening) dictation.stop(); input.current?.blur(); setKbd(false); followRef.current = false; };
  const sentLine = mode === 'login'
    ? (typed ? t(`পিসিতে গেছে: ${'•'.repeat(Array.from(typed).length)}`, `Sent: ${'•'.repeat(Array.from(typed).length)}`) : t('এখনো কিছু লেখা হয়নি', 'Nothing typed yet'))
    : (typed ? typed : t('যা লিখবেন তা এখানে দেখাবে আর সাথে সাথে পিসিতে যাবে', 'What you type shows here and goes to the PC'));
  // Owner 2026-12-22: everything typed stays readable (up to 3 lines, newest at the end) and the box sits ABOVE the
  // picture, so the phone's keyboard never hides it.
  const typeBox = kbd ? (
    <View style={{ gap: 6, backgroundColor: full ? 'rgba(2,6,23,0.88)' : 'transparent', padding: full ? 8 : 0, borderRadius: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <AppIcon name={'monitor-arrow-down' as never} size={16} color={full ? '#94a3b8' : pal.textSecondary} />
        <Text numberOfLines={3} ellipsizeMode="head" style={{ flex: 1, fontSize: 14, lineHeight: 20, color: full ? '#e2e8f0' : pal.textPrimary }}>{sentLine}</Text>
        {typed && mode === 'desktop' ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('লেখার হিসাব মুছুন', 'Clear the list')} hitSlop={8} onPress={() => setTyped('')}>
            <AppIcon name={'close-circle-outline' as never} size={18} color={full ? '#94a3b8' : pal.textSecondary} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <TextInput ref={input} defaultValue="" onChangeText={onType}
          onKeyPress={(e) => { if (e.nativeEvent.key === 'Backspace' && kbdPrev.current === '') { send({ type: 'key', key: 'backspace' }); setTyped((x) => Array.from(x).slice(0, -1).join('')); } }}
          onSubmitEditing={() => { key('enter'); clearBox(); setTyped((x) => (x ? `${x}\n` : x)); }} blurOnSubmit={false}
          autoCorrect={false} autoCapitalize="none" autoComplete="off" spellCheck={false}
          placeholder={mode === 'login' ? t('পিন লিখুন — সরাসরি পিসিতে যাবে', 'Type PIN — sent directly to PC') : t('এখানে লিখুন — পিসিতে যাবে', 'Type here — it goes to the PC')} placeholderTextColor="#94a3b8"
          style={{ flex: 1, minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: full ? '#334155' : pal.glassBorder, color: full ? '#f8fafc' : pal.textPrimary, paddingHorizontal: 12, fontSize: 16 }}
          accessibilityLabel={t('পিসিতে লেখা', 'Type on the PC')} />
        {mode === 'login' ? <Btn icon="lock-open-outline" label={t('পর্দা জাগান', 'Wake')} onPress={() => key('space')} /> : (
          <Btn icon={dictation.listening ? 'stop' : 'microphone-outline'} on={dictation.listening}
            label={dictation.listening ? t('শোনা বন্ধ', 'Stop listening') : t('বলুন — পিসিতে লেখা হবে', 'Speak — it types on the PC')}
            onPress={() => (dictation.listening ? dictation.stop() : dictation.start())} />
        )}
        <Btn icon="keyboard-return" label="Enter" onPress={() => { key('enter'); clearBox(); setTyped((x) => (x ? `${x}\n` : x)); }} />
        <Btn icon="keyboard-close" label={t('কীবোর্ড বন্ধ', 'Close keyboard')} onPress={closeKbd} />
      </View>
    </View>
  ) : null;

  // 'default' follows the phone's own rotation (and its rotation lock); only the "বড় পর্দা" button asks for sideways
  const orientation = <Stack.Screen options={{ orientation: fullPick ? 'landscape' : 'default' }} />;
  const qLabel = (q: Quality) => (q === 'auto' ? t('নিজে থেকে', 'Auto') : q === 'low' ? t('কম ডেটা', 'Low') : q === 'medium' ? t('মাঝারি', 'Medium') : t('পরিষ্কার', 'Sharp'));
  const head = (text: string, dark: boolean) => (
    <Text style={{ fontSize: 12.5, letterSpacing: 0.3, color: dark ? '#94a3b8' : pal.textSecondary, marginTop: 4 }}>{text}</Text>
  );
  const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 };
  /** The player's own settings: every rarely used control, nothing removed. Chips wrap, so no label is ever cut. */
  const settingsPanel = (dark: boolean) => {
    const c = dark ? '#e2e8f0' : pal.textPrimary;
    return (
      <View style={{ gap: 8 }}>
        {head(t('ছবির মান — ধীর নেটে "নিজে থেকে" বা "কম ডেটা"', 'Picture — "Auto" or "Low" on slow internet'), dark)}
        <View style={row}>
          {(['auto', 'low', 'medium', 'high'] as Quality[]).map((q) => (
            // onPress runs on touch, never during render (the compiler cannot see that through setQ → send)
            // eslint-disable-next-line react-hooks/refs
            <Chip key={q} dark={dark} color={c} label={qLabel(q)} icon={q === 'auto' ? 'auto-fix' : undefined} on={quality === q} onPress={() => setQ(q)} />
          ))}
        </View>
        {head(t('পর্দার মাপ', 'Screen size'), dark)}
        <View style={row}>
          <Chip dark={dark} color={c} icon="fit-to-screen-outline" label={t('পুরো পর্দা জুড়ে', 'Fill screen')} on={fit === 'fill'} onPress={() => { setFit('fill'); resetZoom(); }} />
          <Chip dark={dark} color={c} icon="arrow-expand-all" label={t('বড় করে', 'Bigger')} on={fit === 'cover'} onPress={() => { setFit('cover'); resetZoom(); }} />
          <Chip dark={dark} color={c} icon="aspect-ratio" label={t('পুরোটা দেখুন', 'Whole picture')} on={fit === 'fit'} onPress={() => { setFit('fit'); resetZoom(); }} />
        </View>
        {head(t('ছোঁয়ার ধরন', 'Touch'), dark)}
        <View style={row}>
          <Chip dark={dark} color={c} icon="gesture-tap" label={t('সরাসরি ছোঁয়া', 'Direct touch')} on={!pad} onPress={() => setPad(false)} />
          <Chip dark={dark} color={c} icon="laptop" label={t('টাচপ্যাড', 'Touchpad')} on={pad} onPress={() => setPad(true)} />
          {mode === 'desktop' ? <Chip dark={dark} color={c} icon="incognito" label={privacy ? t('পিসির পর্দা লুকানো', 'PC screen hidden') : t('পিসির পর্দা লুকান', 'Hide PC screen')} on={privacy} onPress={togglePrivacy} /> : null}
        </View>
        <Text style={{ fontSize: 12.5, lineHeight: 19, color: dark ? '#cbd5e1' : pal.textSecondary }}>
          {pad
            ? t('টাচপ্যাড: আঙুল সরালে মাউস সরে, এক ছোঁয়া = ক্লিক, দুই আঙুলে ছোঁয়া = ডান ক্লিক, দুই আঙুলে টানলে স্ক্রল, দুবার ছুঁয়ে টানলে ধরে টানা।',
              'Touchpad: slide to move, tap = click, two-finger tap = right click, two-finger slide = scroll, tap then slide = drag.')
            : t('ছুঁলে ক্লিক • দুবার ছুঁলে ডাবল-ক্লিক • চেপে রাখলে ডান-ক্লিক • একটু চেপে রেখে টানলে ধরে টানা (লেখা বাছাই) • এমনি টানলে স্ক্রল • দুই আঙুলে জুম',
              'Tap = click • double tap = double click • hold = right click • hold then move = drag (select) • swipe = scroll • two fingers = zoom')}
        </Text>
        {quickKeys(dark)}
      </View>
    );
  };
  // Shortcuts, arrows, full keyboard and PC↔phone copy: inside ⚙ settings, and (owner audit 2026-12-22) always shown
  // under the picture when the phone is upright, so the empty half of the screen is useful instead of blank.
  // Owner 2026-12-26 ("অগোছালো"): equal tiles in fixed places — 4 × 2 shortcuts, arrows as on a real keyboard, then copy.
  const quickKeys = (dark: boolean) => {
    const c = dark ? '#e2e8f0' : pal.textPrimary;
    const k = { dark, color: c };
    const line = { flexDirection: 'row' as const, gap: 8 };
    return (
      <View style={{ gap: 16, paddingTop: 4 }}>
        <View style={{ gap: 8 }}>
          <View style={line}>
            <KeyTile {...k} icon="content-copy" label={t('কপি', 'Copy')} onPress={() => hot(['ctrl', 'c'])} />
            <KeyTile {...k} icon="content-paste" label={t('পেস্ট', 'Paste')} onPress={() => hot(['ctrl', 'v'])} />
            <KeyTile {...k} icon="select-all" label={t('সব বাছুন', 'Select all')} onPress={() => hot(['ctrl', 'a'])} />
            <KeyTile {...k} icon="undo" label={t('আগের মতো', 'Undo')} a11y={t('আগের অবস্থায়', 'Undo')} onPress={() => hot(['ctrl', 'z'])} />
          </View>
          <View style={line}>
            <KeyTile {...k} icon="microsoft-windows" label={t('স্টার্ট', 'Start')} onPress={() => key('win')} />
            <KeyTile {...k} icon="swap-horizontal" label={t('উইন্ডো', 'Window')} a11y={t('অন্য উইন্ডো', 'Switch window')} onPress={() => hot(['alt', 'tab'])} />
            <KeyTile {...k} icon="keyboard-tab" label="Tab" onPress={() => key('tab')} />
            <KeyTile {...k} icon="keyboard-esc" label="Esc" onPress={() => key('esc')} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 16 }}>
          <View style={{ flex: 1, gap: 8 }}>
            <View style={line}>
              <View style={{ flex: 1 }} />
              <KeyTile {...k} icon="arrow-up" a11y={t('উপরে', 'Up')} onPress={() => key('up')} />
              <View style={{ flex: 1 }} />
            </View>
            <View style={line}>
              <KeyTile {...k} icon="arrow-left" a11y={t('বামে', 'Left')} onPress={() => key('left')} />
              <KeyTile {...k} icon="arrow-down" a11y={t('নিচে', 'Down')} onPress={() => key('down')} />
              <KeyTile {...k} icon="arrow-right" a11y={t('ডানে', 'Right')} onPress={() => key('right')} />
            </View>
          </View>
          <View style={{ flex: 1, gap: 8 }}>
            <View style={line}><KeyTile {...k} side icon="keyboard-variant" label={t('পুরো কীবোর্ড', 'Full keyboard')} on={fullKbd} onPress={() => setFullKbd((v) => !v)} /></View>
            <View style={line}><KeyTile {...k} side icon="monitor-multiple" label={t(`মনিটর ${'০১২৩'[monitor] ?? monitor}`, `Monitor ${monitor}`)} onPress={nextMonitor} /></View>
          </View>
        </View>
        <View style={{ gap: 8 }}>
          {head(t('কপি আনা-নেওয়া', 'Move copied text'), dark)}
          <View style={line}>
            <KeyTile {...k} side icon="cellphone-arrow-down" label={t('পিসি থেকে ফোনে', 'PC to phone')} a11y={t('পিসির কপি ফোনে আনুন', 'PC copy to phone')} onPress={pullClip} />
            <KeyTile {...k} side icon="monitor-arrow-down" label={t('ফোন থেকে পিসিতে', 'Phone to PC')} a11y={t('ফোনের কপি পিসিতে পাঠান', 'Phone copy to PC')} onPress={pushClip} />
          </View>
        </View>
      </View>
    );
  };

  if (full) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
        {orientation}
        <StatusBar hidden />
        {screen}
        {bar ? (
          <ScrollView style={{ position: 'absolute', right: 6, top: 6, bottom: 6 }} contentContainerStyle={{ gap: 8, paddingVertical: 4, flexGrow: 1, justifyContent: 'center' }}
            showsVerticalScrollIndicator={false}>
            <Btn icon="fullscreen-exit" label={t('পুরো পর্দা বন্ধ', 'Exit full screen')} onPress={() => { setFull(false); setKbd(false); setSettings(false); if (!fullPick) flash(t('ফোন সোজা করে ধরুন', 'Hold the phone upright')); }} />
            <Btn icon="keyboard-outline" label={t('কীবোর্ড', 'Keyboard')} on={kbd} onPress={() => (kbd ? closeKbd() : openKbd())} />
            {mode === 'desktop' ? <Btn icon={dictation.listening ? 'stop' : 'microphone-outline'} label={t('বলে লিখুন', 'Speak')} on={dictation.listening}
              onPress={() => { if (dictation.listening) { dictation.stop(); return; } if (!kbd) openKbd(); dictation.start(); }} /> : null}
            <Btn icon="keyboard-return" label="Enter" onPress={() => key('enter')} />
            <Btn icon="magnify-minus-outline" label={t('জুম ছাড়ুন', 'Reset zoom')} onPress={resetZoom} />
            <Btn icon="cog-outline" label={t('সেটিং', 'Settings')} on={settings} onPress={() => setSettings((v) => !v)} />
            <Btn icon="chevron-right" label={t('বোতাম লুকান', 'Hide buttons')} onPress={() => { setSettings(false); setBar(false); }} />
          </ScrollView>
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={t('বোতাম দেখান', 'Show buttons')} onPress={() => setBar(true)} hitSlop={10}
            style={{ position: 'absolute', right: 0, top: '42%', width: 26, height: 64, borderTopLeftRadius: 14, borderBottomLeftRadius: 14,
              backgroundColor: 'rgba(15,23,42,0.55)', alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={'chevron-left' as never} size={20} color="#f8fafc" />
          </Pressable>
        )}
        {kbd ? <View style={{ position: 'absolute', left: 8, right: bar ? 60 : 30, top: 8 }}>{typeBox}</View> : null}
        {settings && bar ? (
          <ScrollView style={{ position: 'absolute', right: 58, top: 6, bottom: 6, width: Math.min(360, W * 0.55), borderRadius: 14, backgroundColor: 'rgba(2,6,23,0.92)' }}
            contentContainerStyle={{ padding: 12 }}>
            {settingsPanel(true)}
          </ScrollView>
        ) : null}
        {fullKbd ? (
          <ScrollView style={{ position: 'absolute', left: 8, right: bar ? 60 : 30, bottom: 8, maxHeight: H * 0.55 }}>
            <PcKeyboard bn={bn} dark mods={mods} onToggleMod={toggleMod} onKey={pressKey} onHotkey={hot} />
          </ScrollView>
        ) : null}
        {note ? <Text style={{ position: 'absolute', bottom: 10, color: '#fff', backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 10, borderRadius: 8 }}>{note}</Text> : null}
      </View>
    );
  }

  return (
    <Page scroll={false} title={title} subtitle={mode === 'login' ? t('কীবোর্ড চেপে পিসির পিন লিখুন, তারপর Enter', 'Open the keyboard, type the PC PIN, then Enter') : t('ছুঁলে ক্লিক • টানলে স্ক্রল', 'Tap = click • swipe = scroll')}>
      {orientation}
      <View style={{ flex: 1, gap: 8 }}>
        {typeBox}
        {screen}
        {/* Owner 2026-12-22: a player's control row — short, touch-sized, never cut; the rest lives in ⚙ সেটিং. */}
        <View style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: 16, borderWidth: 1, borderColor: pal.glassBorder }}>
          <Ctl color={pal.textPrimary} icon="fullscreen" label={t('বড় পর্দা', 'Full')} onPress={() => { setFull(true); setBar(true); }} />
          <Ctl color={pal.textPrimary} icon="keyboard-outline" label={t('লিখুন', 'Type')} on={kbd} onPress={() => (kbd ? closeKbd() : openKbd())} />
          {mode === 'desktop' ? (
            <Ctl color={pal.textPrimary} icon={dictation.listening ? 'stop' : 'microphone-outline'} label={dictation.listening ? t('থামুন', 'Stop') : t('বলুন', 'Speak')} on={dictation.listening}
              onPress={() => { if (dictation.listening) { dictation.stop(); return; } if (!kbd) openKbd(); dictation.start(); }} />
          ) : null}
          <Ctl color={pal.textPrimary} icon="keyboard-return" label="Enter" onPress={() => key('enter')} />
          <Ctl color={pal.textPrimary} icon="backspace-outline" label={t('মুছুন', 'Back')} onPress={() => { key('backspace'); setTyped((x) => Array.from(x).slice(0, -1).join('')); }} />
          <Ctl color={pal.textPrimary} icon="magnify-minus-outline" label={t('জুম', 'Zoom')} disabled={view.s === 1} onPress={resetZoom} />
          <Ctl color={pal.textPrimary} icon="cog-outline" label={t('সেটিং', 'Settings')} on={settings} onPress={() => setSettings((v) => !v)} />
        </View>
        {note ? <Text style={{ color: pal.textSecondary }}>{note}</Text> : null}
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          {settings ? settingsPanel(false) : quickKeys(false)}
          {fullKbd ? <PcKeyboard bn={bn} mods={mods} onToggleMod={toggleMod} onKey={pressKey} onHotkey={hot} /> : null}
          {state === 'closed' ? <Pill tone="primary" icon="arrow-left" label={t('ফিরে যান', 'Go back')} onPress={() => router.back()} /> : null}
        </ScrollView>
      </View>
    </Page>
  );
}
