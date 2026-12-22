import { useEffect, useRef, useState } from 'react';
import { AppState, Image, PanResponder, ScrollView, Pressable, StatusBar, TextInput, View, useWindowDimensions, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { Stack, router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as LocalAuthentication from 'expo-local-authentication';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useAppPreferences } from '../src/app/AppPreferences';
import { Page } from '../src/va/Page';
import { Pill, useKitColors } from '../src/va/ui/Kit';
import { setImmersive } from '../src/va/immersive';
import { desktopSocketUrl, forgetPanelSession, keyEvent, padMove, pcApi, pcPanel, retryDelay, toBase64, type Mod, type Scope } from '../src/va/pc';
import { PcKeyboard } from '../src/va/PcKeyboard';
import { useLiveDictation } from '../src/va/useLiveDictation';

type Quality = 'low' | 'medium' | 'high';

/** Round button floating over the full-screen picture. */
function Btn({ icon, label, onPress, on }: { icon: string; label: string; onPress: () => void; on?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
        backgroundColor: on ? '#10b981' : 'rgba(15,23,42,0.78)', opacity: pressed ? 0.7 : 1 })}>
      <AppIcon name={icon as never} size={22} color="#f8fafc" />
    </Pressable>
  );
}
type Ev = Record<string, unknown> & { type: string };

const LONG_MS = 550;
/** Touch callbacks read the time through this (they run on touch, never during render). */
const clock = () => Date.now();
const TAP_SLOP = 16;
const PAD_FLUSH_MS = 28;

/**
 * Live PC screen with touch:
 * tap = click, double tap = double click, hold = right click,
 * "টানুন" mode: one finger drags (mouse held down), two fingers scroll, pinch zooms the picture on the phone.
 * Every opening asks for the phone's fingerprint/face first, and at the Windows lock screen the PIN is typed here.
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
  const [state, setState] = useState<'auth' | 'connecting' | 'live' | 'retry' | 'closed' | 'denied'>('auth');
  const [mode, setMode] = useState<'desktop' | 'login'>('desktop');
  const [quality, setQuality] = useState<Quality>('medium');
  const [drag, setDrag] = useState(true);  // like Remote Desktop: one finger drags (mouse held) by default; off = one finger moves the zoomed picture
  const [kbd, setKbd] = useState(false);
  const [more, setMore] = useState(false);       // the rarely used controls, folded away
  const kbdPrev = useRef('');                     // what the phone's box holds now (uncontrolled)
  const kbdClearing = useRef(false);
  const [ratio, setRatio] = useState(16 / 9);
  const [view, setView] = useState({ s: 1, tx: 0, ty: 0 });
  const [full, setFull] = useState(false);  // landscape full screen
  const [monitor, setMonitor] = useState(1);
  const [note, setNote] = useState('');
  const [pad, setPad] = useState(false);          // touchpad mode: the finger moves the PC mouse like a laptop pad
  const [fullKbd, setFullKbd] = useState(false);  // F-keys, Del/Home/End, arrows, shortcuts
  const [mods, setMods] = useState<Mod[]>([]);    // sticky Shift/Ctrl/Alt/Win
  const [privacy, setPrivacy] = useState(false);  // PC's own screen dark while we work
  const [typed, setTyped] = useState('');          // what already went to the PC (the input box itself must stay empty)
  const followRef = useRef(false);                 // keyboard open + no manual zoom/pan since: follow the PC's text cursor
  const lastTapRef = useRef<{ x: number; y: number } | null>(null);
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
  const dragRef = useRef(drag);
  const input = useRef<TextInput>(null);
  const buf = useRef({ front: 0 as 0 | 1, loading: false, next: '', since: 0, uris: ['', ''] as [string, string] });
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const relBuf = useRef({ dx: 0, dy: 0, timer: null as ReturnType<typeof setTimeout> | null });

  /** Show a frame: if one is still decoding, keep only the newest waiting (old frames are dropped, never queued). */
  const pushFrame = (uri: string) => {
    const b = buf.current;
    // #51 (owner 2026-12-22): a decode that never reports back must not freeze the screen — after 2 s it is given up
    if (b.loading && nowMs() - b.since > 2000) b.loading = false;
    if (b.loading) { b.next = uri; return; }
    const back = (b.front ^ 1) as 0 | 1;
    if (uri === b.uris[b.front]) return; // the same picture is already on screen
    if (uri === b.uris[back]) {
      // #51: the server resends an unchanged frame; the back layer already holds it, so <Image> fires no onLoad and the
      // buffer used to stay "loading" forever — every later frame waited unseen until the page was opened again. Show it now.
      b.front = back;
      setFront(back);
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
    if (b.next) { const n = b.next; b.next = ''; pushFrame(n); }
  };
  const onLayerLoad = (i: 0 | 1) => {
    const b = buf.current;
    if (i === b.front) return;
    b.front = i;
    setFront(i);
    b.loading = false;
    if (b.next) { const n = b.next; b.next = ''; pushFrame(n); }
  };
  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { dragRef.current = drag; }, [drag]);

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

  // ── open: biometric once → ticket → socket; reconnects by itself (up to 6 tries) when the line drops ──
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
        sock.onopen = () => { tries = 0; setState('live'); sock.send(JSON.stringify({ type: 'quality', quality: qualityRef.current })); };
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
      if (tries > 6) { setState('closed'); return; }
      setState('retry');
      buf.current.loading = false;
      retryTimer = setTimeout(connect, retryDelay(tries));
    };
    (async () => {
      const has = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      if (has) {
        const r = await LocalAuthentication.authenticateAsync({ promptMessage: t('পিসি খুলতে আঙুল দিন', 'Confirm to open your PC'), cancelLabel: t('বাতিল', 'Cancel') });
        if (!r.success) { if (alive) setState('denied'); return; }
      }
      if (!alive) return;
      setState('connecting');
      connect();
    })();
    return () => { alive = false; if (retryTimer) clearTimeout(retryTimer); if (tapTimer.current) clearTimeout(tapTimer.current); if (rb.timer) clearTimeout(rb.timer); ws.current?.close(); ws.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setQ = (q: Quality) => { setQuality(q); send({ type: 'quality', quality: q }); };

  // ── touch → PC coordinates (0..1), using box-local coords so status bar / header never shift taps ──
  const clampView = (s: number, tx: number, ty: number) => {
    const b = box.current;
    const cs = Math.max(1, Math.min(4, s));
    if (cs <= 1.001) return { s: 1, tx: 0, ty: 0 };
    const maxX = (b.w * (cs - 1)) / 2;
    const maxY = (b.h * (cs - 1)) / 2;
    return { s: cs, tx: Math.max(-maxX, Math.min(maxX, tx)), ty: Math.max(-maxY, Math.min(maxY, ty)) };
  };
  /** Zoom the picture onto one PC point (0..1) so typed text is readable — only while following the cursor. */
  const focusOn = (nx: number, ny: number) => {
    if (!followRef.current) return;
    const b = box.current;
    const s = Math.max(viewRef.current.s, 2.2);
    const next = clampView(s, -s * (nx * b.w - b.w / 2), -s * (ny * b.h - b.h / 2));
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
    return { x: Math.max(0, Math.min(1, x / b.w)), y: Math.max(0, Math.min(1, y / b.h)) };
  };

  const gRef = useRef({
    startX: 0, startY: 0, startPageX: 0, startPageY: 0, moved: false, long: false,
    timer: null as ReturnType<typeof setTimeout> | null,
    lastTap: 0, pinchDist: 0, pinchS: 1, pinchTx: 0, pinchTy: 0, pinchMidX: 0, pinchMidY: 0,
    twoY: 0, wasPinch: false, panTx: 0, panTy: 0, panStartX: 0, panStartY: 0, down: false,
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
    if (distDelta > 10 || viewRef.current.s > 1) {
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
    if (viewRef.current.s <= 1.001 && Math.abs(dy) > 22 && distDelta < 22) {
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
        startX: locationX, startY: locationY, startPageX: pageX, startPageY: pageY,
        moved: false, long: false, pinchDist: 0, wasPinch: false, down: false,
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
    onPanResponderMove: (e, gs) => {
      if (padRef.current) { padMoveEv(e); return; }
      const touches = e.nativeEvent.touches.length;
      if (touches >= 2) {
        clearTimer();
        gRef.current.moved = true;
        pinchZoomOrScroll(e, toPc(gRef.current.startX, gRef.current.startY));
        return;
      }
      if (gRef.current.wasPinch) {
        // One finger lifted after pinch: re-anchor pan so screen never jumps
        gRef.current.wasPinch = false;
        gRef.current.pinchDist = 0;
        gRef.current.panTx = viewRef.current.tx;
        gRef.current.panTy = viewRef.current.ty;
        gRef.current.panStartX = e.nativeEvent.pageX;
        gRef.current.panStartY = e.nativeEvent.pageY;
        return;
      }
      if (Math.abs(gs.dx) > TAP_SLOP || Math.abs(gs.dy) > TAP_SLOP) {
        if (!gRef.current.moved && dragRef.current && !gRef.current.down) { gRef.current.down = true; send({ type: 'mousedown', ...toPc(gRef.current.startX, gRef.current.startY) }); }
        gRef.current.moved = true;
        clearTimer();
      }
      if (!gRef.current.moved) return;
      const { pageX, pageY } = e.nativeEvent;
      const curLocX = gRef.current.startX + (pageX - gRef.current.startPageX);
      const curLocY = gRef.current.startY + (pageY - gRef.current.startPageY);
      if (gRef.current.down) send({ type: 'move', ...toPc(curLocX, curLocY) });
      else if (!dragRef.current && viewRef.current.s > 1) {
        followRef.current = false;
        const next = clampView(
          viewRef.current.s,
          gRef.current.panTx + (pageX - gRef.current.panStartX),
          gRef.current.panTy + (pageY - gRef.current.panStartY),
        );
        viewRef.current = next;
        setView(next);
      }
    },
    onPanResponderRelease: (e) => {
      if (padRef.current) { padRelease(); return; }
      clearTimer();
      const { pageX, pageY } = e.nativeEvent;
      const curLocX = gRef.current.startX + (pageX - gRef.current.startPageX);
      const curLocY = gRef.current.startY + (pageY - gRef.current.startPageY);
      if (gRef.current.down) { send({ type: 'mouseup', ...toPc(curLocX, curLocY) }); gRef.current.down = false; return; }
      if (gRef.current.moved || gRef.current.long) return;
      const p = toPc(gRef.current.startX, gRef.current.startY);
      lastTapRef.current = p;
      showDot(gRef.current.startX, gRef.current.startY);
      if (modeRef.current === 'login') { send({ type: 'click', ...p }); return; }
      const now = Date.now();
      if (now - gRef.current.lastTap < 260 && tapTimer.current) {
        clearTimeout(tapTimer.current); tapTimer.current = null;
        send({ type: 'click', ...p, clicks: 2 }); gRef.current.lastTap = 0;
      } else {
        gRef.current.lastTap = now;
        tapTimer.current = setTimeout(() => { tapTimer.current = null; send({ type: 'click', ...p }); }, 180);
      }
    },
    onPanResponderTerminate: () => { if (padRef.current) { flushRel(); if (gRef.current.down) { send({ type: 'mouseup' }); gRef.current.down = false; } return; } clearTimer(); if (gRef.current.down) { send({ type: 'mouseup', ...toPc(gRef.current.startX, gRef.current.startY) }); gRef.current.down = false; } },
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width: lw, height: lh } = e.nativeEvent.layout;
    if (lw > 0 && lh > 0) box.current = { ...box.current, w: lw, h: lh };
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
    if (added) { send({ type: 'type', text: added }); setTyped((x) => (x + added).slice(-80)); }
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
      else { send({ type: 'type', text: added }); setTyped((x) => (x + added).slice(-80)); }
    }
    if (next.length > 60 && v.endsWith(' ')) clearBox();
  };
  /** A key, together with any held Shift/Ctrl/Alt/Win (which then let go). */
  const pressKey = (k: string) => { send(keyEvent(k, modsRef.current)); if (modsRef.current.length) setMods([]); };
  const key = pressKey;
  const toggleMod = (m: Mod) => setMods((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));
  const togglePrivacy = () => send({ type: 'privacy', enabled: !privacy });

  const title = mode === 'login' ? t('পিসির তালা খোলার পর্দা', 'PC sign-in screen') : t('পিসির লাইভ পর্দা', 'PC live screen');
  const msg = state === 'auth' ? t('আঙুলের ছাপ দিন…', 'Confirm on your phone…')
    : state === 'connecting' ? t('পিসির সাথে যুক্ত হচ্ছি…', 'Connecting to the PC…')
      : state === 'retry' ? t('সংযোগ কেটেছে — আবার যুক্ত হচ্ছি…', 'Connection dropped — reconnecting…')
      : state === 'denied' ? t('যাচাই হয়নি — পিসি খোলা হয়নি', 'Not confirmed — PC not opened')
        : state === 'closed' ? t('সংযোগ বন্ধ হয়েছে। পিসি অফলাইন হতে পারে।', 'Connection closed. The PC may be offline.') : '';

  const hot = (keys: string[]) => send({ type: 'hotkey', keys });
  const nextMonitor = () => {
    const m = monitor >= 3 ? 1 : monitor + 1;
    monitorRef.current = { asked: m, at: Date.now() };
    setMonitor(m);
    send({ type: 'monitor', monitor: m });
  };
  const flash = (text: string) => { setNote(text); setTimeout(() => setNote(''), 2500); };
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

  // The picture box: full width in portrait; in landscape full screen it is as big as fits, centred.
  const boxW = full ? Math.min(W, H * ratio) : undefined;
  const boxH = full && boxW ? boxW / ratio : undefined;
  const screen = (
    <View ref={boxRef} onLayout={onLayout} {...responder.panHandlers}
      style={full ? { width: boxW, height: boxH, overflow: 'hidden', backgroundColor: '#000' }
        : { width: '100%', aspectRatio: ratio, overflow: 'hidden', backgroundColor: '#000', borderRadius: 10 }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}>
        {([0, 1] as const).map((i) => (layers[i] ? (
          <Image key={i} source={{ uri: layers[i] }} fadeDuration={0} resizeMode="stretch" onLoad={(e) => {
            onLayerLoad(i);
            const src = e.nativeEvent.source;
            if (src?.width && src?.height) { const r = src.width / src.height; if (Math.abs(r - ratio) > 0.01) setRatio(r); }
          }}
            onError={() => onLayerFail(i)}
            style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', opacity: i === front ? 1 : 0,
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

  const typeBox = kbd ? (
    <View style={{ gap: 6, backgroundColor: full ? 'rgba(0,0,0,0.75)' : 'transparent', padding: full ? 6 : 0, borderRadius: 10 }}>
    <Text numberOfLines={1} ellipsizeMode="head" style={{ color: full ? '#e2e8f0' : pal.textSecondary }}>
      {mode === 'login' ? (typed ? t(`পিসিতে গেছে: ${'•'.repeat(Array.from(typed).length)}`, `Sent: ${'•'.repeat(Array.from(typed).length)}`) : t('এখনো কিছু লেখা হয়নি', 'Nothing typed yet'))
        : (typed ? t(`পিসিতে গেছে: ${typed}`, `Sent to PC: ${typed}`) : t('যা লিখবেন তা এখানে দেখাবে আর পিসিতে যাবে', 'What you type shows here and goes to the PC'))}
    </Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <TextInput ref={input} defaultValue="" onChangeText={onType}
        onKeyPress={(e) => { if (e.nativeEvent.key === 'Backspace' && kbdPrev.current === '') { send({ type: 'key', key: 'backspace' }); setTyped((x) => Array.from(x).slice(0, -1).join('')); } }}
        onSubmitEditing={() => { key('enter'); clearBox(); }} blurOnSubmit={false}
        autoCorrect={false} autoCapitalize="none" autoComplete="off" spellCheck={false}
        placeholder={mode === 'login' ? t('পিন লিখুন — সরাসরি পিসিতে যাবে', 'Type PIN — sent directly to PC') : t('এখানে লিখুন — পিসিতে যাবে', 'Type here — it goes to the PC')} placeholderTextColor="#94a3b8"
        style={{ flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: '#334155', color: '#f8fafc', paddingHorizontal: 12 }}
        accessibilityLabel={t('পিসিতে লেখা', 'Type on the PC')} />
      {mode === 'login' ? <Pill tone="primary" icon="lock-open-outline" label={t('পর্দা জাগান', 'Wake')} onPress={() => key('space')} /> : null}
      <Pill tone="neutral" icon="keyboard-return" label="Enter" onPress={() => { key('enter'); clearBox(); }} />
      {mode === 'login' ? null : (
        <Pill tone={dictation.listening ? 'primary' : 'neutral'} icon={dictation.listening ? 'stop' : 'microphone-outline'} label=""
          accessibilityLabel={dictation.listening ? t('শোনা বন্ধ', 'Stop listening') : t('বলুন — পিসিতে লেখা হবে', 'Speak — it types on the PC')}
          onPress={() => (dictation.listening ? dictation.stop() : dictation.start())} />
      )}
      <Pill tone="neutral" icon="close" label={t('বন্ধ', 'Close')} onPress={() => { if (dictation.listening) dictation.stop(); input.current?.blur(); setKbd(false); followRef.current = false; }} />
    </View>
    </View>
  ) : null;

  const orientation = <Stack.Screen options={{ orientation: full ? 'landscape' : 'portrait' }} />;

  if (full) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
        {orientation}
        <StatusBar hidden />
        {screen}
        <View style={{ position: 'absolute', right: 8, top: 8, bottom: 8, justifyContent: 'center', gap: 8 }}>
          <Btn icon="fullscreen-exit" label={t('পুরো পর্দা বন্ধ', 'Exit full screen')} onPress={() => { setFull(false); setKbd(false); }} />
          <Btn icon="keyboard-outline" label={t('কীবোর্ড', 'Keyboard')} on={kbd} onPress={openKbd} />
          <Btn icon="gesture-swipe" label={drag ? t('টেনে ধরা', 'Drag') : t('ছবি সরানো', 'Move picture')} on={drag} onPress={() => setDrag((d) => !d)} />
          <Btn icon="laptop" label={t('Touchpad', 'Touchpad')} on={pad} onPress={() => setPad((v) => !v)} />
          <Btn icon="dots-grid" label={t('পূর্ণ কীবোর্ড', 'Full keyboard')} on={fullKbd} onPress={() => setFullKbd((v) => !v)} />
          {mode === 'desktop' ? <Btn icon="incognito" label={t('Privacy', 'Privacy')} on={privacy} onPress={togglePrivacy} /> : null}
          <Btn icon="keyboard-esc" label="Esc" onPress={() => key('esc')} />
          <Btn icon="magnify-minus-outline" label={t('জুম ছাড়ুন', 'Reset zoom')} onPress={resetZoom} />
        </View>
        {kbd ? <View style={{ position: 'absolute', left: 8, right: 64, top: 8 }}>{typeBox}</View> : null}
        {fullKbd ? (
          <ScrollView style={{ position: 'absolute', left: 8, right: 64, bottom: 8, maxHeight: H * 0.55 }}>
            <PcKeyboard bn={bn} dark mods={mods} onToggleMod={toggleMod} onKey={pressKey} onHotkey={hot} />
          </ScrollView>
        ) : null}
        {note ? <Text style={{ position: 'absolute', bottom: 10, color: '#fff' }}>{note}</Text> : null}
      </View>
    );
  }

  return (
    <Page scroll={false} title={title} subtitle={mode === 'login' ? t('কীবোর্ড চেপে পিসির পিন লিখুন, তারপর Enter', 'Open the keyboard, type the PC PIN, then Enter') : t('ছুঁলে ক্লিক, দুবার ছুঁলে ডাবল-ক্লিক, চেপে ধরলে ডান-ক্লিক, এক আঙুলে টেনে ধরা, দুই আঙুলে স্ক্রল ও জুম', 'Tap = click, double tap = double click, hold = right click, one finger drags, two fingers scroll & zoom')}>
      {orientation}
      <View style={{ gap: 10 }}>
        {screen}
        {typeBox}
        {note ? <Text style={{ color: pal.textSecondary }}>{note}</Text> : null}
        {/* Owner 2026-12-22: plain and tidy for a non-technical user — the everyday buttons first,
            every other control (nothing removed) behind "আরও বোতাম". */}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pill flex tone="primary" icon="fullscreen" label={t('পুরো পর্দা', 'Full screen')} onPress={() => setFull(true)} />
          <Pill flex tone="neutral" icon="keyboard-outline" label={t('লিখুন', 'Type')} selected={kbd} onPress={openKbd} />
          {mode === 'desktop' ? (
            <Pill flex tone="neutral" icon={dictation.listening ? 'stop' : 'microphone-outline'} label={dictation.listening ? t('থামুন', 'Stop') : t('বলে লিখুন', 'Speak')}
              selected={dictation.listening}
              onPress={() => { if (dictation.listening) { dictation.stop(); return; } if (!kbd) openKbd(); dictation.start(); }} />
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pill flex tone="neutral" icon="keyboard-return" label="Enter" onPress={() => key('enter')} />
          <Pill flex tone="neutral" icon="backspace-outline" label={t('মুছুন', 'Back')} onPress={() => { key('backspace'); setTyped((x) => Array.from(x).slice(0, -1).join('')); }} />
          <Pill flex tone="neutral" icon="magnify-minus-outline" label={t('জুম ছাড়ুন', 'Reset zoom')} disabled={view.s === 1} onPress={resetZoom} />
        </View>
        <Pill tone="neutral" icon={more ? 'chevron-up' : 'chevron-down'} label={more ? t('কম বোতাম', 'Fewer buttons') : t('আরও বোতাম (কপি-পেস্ট, তীর, মনিটর…)', 'More buttons (copy-paste, arrows, monitor…)')}
          selected={more} onPress={() => setMore((v) => !v)} />
        {more ? (
          <View style={{ gap: 8 }}>
            <Text style={{ color: pal.textSecondary }}>{t('ছোঁয়ার ধরন', 'Touch')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Pill tone="neutral" icon={drag ? 'gesture-swipe' : 'pan'} label={drag ? t('এক আঙুলে টেনে ধরা', 'One-finger drag') : t('এক আঙুলে ছবি সরানো', 'One-finger moves picture')} selected={drag} disabled={pad} onPress={() => setDrag((d) => !d)} />
              <Pill tone="neutral" icon={pad ? 'laptop' : 'gesture-tap'} label={pad ? t('টাচপ্যাড', 'Touchpad') : t('সরাসরি ছোঁয়া', 'Direct touch')} selected={pad}
                accessibilityLabel={t('ছোঁয়ার ধরন বদলান', 'Switch touch mode')} onPress={() => setPad((v) => !v)} />
              {mode === 'desktop' ? (
                <Pill tone="neutral" icon="incognito" label={privacy ? t('পিসির পর্দা লুকানো', 'PC screen hidden') : t('পিসির পর্দা লুকান', 'Hide PC screen')} selected={privacy} onPress={togglePrivacy} />
              ) : null}
            </View>
            {pad ? (
              <Text style={{ color: pal.textSecondary, lineHeight: 20 }}>
                {t('টাচপ্যাড: আঙুল সরালে মাউস সরে, এক ছোঁয়া = ক্লিক, দুই আঙুলে ছোঁয়া = ডান ক্লিক, দুই আঙুলে টানলে স্ক্রল, দুবার ছুঁয়ে টানলে ধরে টানা।',
                  'Touchpad: slide to move, tap = click, two-finger tap = right click, two-finger slide = scroll, tap then slide = drag.')}
              </Text>
            ) : null}
            <Text style={{ color: pal.textSecondary }}>{t('কাজের বোতাম', 'Shortcuts')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Pill tone="neutral" label={t('কপি', 'Copy')} icon="content-copy" onPress={() => hot(['ctrl', 'c'])} />
              <Pill tone="neutral" label={t('পেস্ট', 'Paste')} icon="content-paste" onPress={() => hot(['ctrl', 'v'])} />
              <Pill tone="neutral" label={t('আগের অবস্থায়', 'Undo')} icon="undo" onPress={() => hot(['ctrl', 'z'])} />
              <Pill tone="neutral" label={t('সব বাছুন', 'Select all')} icon="select-all" onPress={() => hot(['ctrl', 'a'])} />
              <Pill tone="neutral" label={t('অন্য উইন্ডো', 'Switch window')} icon="swap-horizontal" onPress={() => hot(['alt', 'tab'])} />
              <Pill tone="neutral" icon="keyboard-esc" label="Esc" onPress={() => key('esc')} />
              <Pill tone="neutral" icon="keyboard-tab" label="Tab" onPress={() => key('tab')} />
              <Pill tone="neutral" icon="microsoft-windows" label={t('স্টার্ট', 'Start')} onPress={() => key('win')} />
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pill flex tone="neutral" icon="arrow-left" label="" accessibilityLabel={t('বামে', 'Left')} onPress={() => key('left')} />
              <Pill flex tone="neutral" icon="arrow-up" label="" accessibilityLabel={t('উপরে', 'Up')} onPress={() => key('up')} />
              <Pill flex tone="neutral" icon="arrow-down" label="" accessibilityLabel={t('নিচে', 'Down')} onPress={() => key('down')} />
              <Pill flex tone="neutral" icon="arrow-right" label="" accessibilityLabel={t('ডানে', 'Right')} onPress={() => key('right')} />
            </View>
            <Pill tone="neutral" icon="dots-grid" label={t('পুরো কীবোর্ড (F1, Ctrl, Shift…)', 'Full keyboard (F1, Ctrl, Shift…)')} selected={fullKbd} onPress={() => setFullKbd((v) => !v)} />
            {fullKbd ? <PcKeyboard bn={bn} mods={mods} onToggleMod={toggleMod} onKey={pressKey} onHotkey={hot} /> : null}
            <Text style={{ color: pal.textSecondary }}>{t('পিসি ও ফোনের মধ্যে', 'Between PC and phone')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Pill tone="neutral" icon="monitor-multiple" label={t(`মনিটর ${monitor}`, `Monitor ${monitor}`)} onPress={nextMonitor} />
              <Pill tone="neutral" icon="content-paste" label={t('পিসির কপি ফোনে আনুন', 'PC copy → phone')} onPress={pullClip} />
              <Pill tone="neutral" icon="content-copy" label={t('ফোনের কপি পিসিতে পাঠান', 'Phone copy → PC')} onPress={pushClip} />
            </View>
            <Text style={{ color: pal.textSecondary }}>{t('ছবির মান (কম ডেটা = ধীর নেটেও চলে)', 'Picture quality (low data works on slow internet)')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {(['low', 'medium', 'high'] as Quality[]).map((q) => (
                <Pill key={q} flex tone="neutral" selected={quality === q} onPress={() => setQ(q)}
                  label={q === 'low' ? t('কম ডেটা', 'Low') : q === 'medium' ? t('মাঝারি', 'Medium') : t('পরিষ্কার', 'Sharp')} />
              ))}
            </View>
          </View>
        ) : null}
        {state === 'closed' || state === 'denied' ? <Pill tone="primary" icon="arrow-left" label={t('ফিরে যান', 'Go back')} onPress={() => router.back()} /> : null}
      </View>
    </Page>
  );
}
