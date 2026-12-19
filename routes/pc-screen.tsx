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
const TAP_SLOP = 10;

/**
 * Live PC screen with touch:
 * tap = click, double tap = double click, hold = right click,
 * "টানুন" mode: one finger drags (mouse held down), two fingers scroll, pinch zooms the picture on the phone.
 * Every opening asks for the phone's fingerprint/face first, and at the Windows lock screen the PIN is typed here.
 */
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
  const [drag, setDrag] = useState(false);
  const [kbd, setKbd] = useState(false);
  const [ratio, setRatio] = useState(16 / 9);
  const [view, setView] = useState({ s: 1, tx: 0, ty: 0 });
  const [full, setFull] = useState(false);  // landscape full screen
  const [monitor, setMonitor] = useState(1);
  const [note, setNote] = useState('');
  const [pad, setPad] = useState(false);          // touchpad mode: the finger moves the PC mouse like a laptop pad
  const [fullKbd, setFullKbd] = useState(false);  // F-keys, Del/Home/End, arrows, shortcuts
  const [mods, setMods] = useState<Mod[]>([]);    // sticky Shift/Ctrl/Alt/Win
  const [privacy, setPrivacy] = useState(false);  // PC's own screen dark while we work
  const padRef = useRef(pad);
  const modsRef = useRef(mods);
  useEffect(() => { padRef.current = pad; }, [pad]);
  useEffect(() => { modsRef.current = mods; }, [mods]);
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
  const buf = useRef({ front: 0 as 0 | 1, loading: false, next: '' });
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Show a frame: if one is still decoding, keep only the newest waiting (old frames are dropped, never queued). */
  const pushFrame = (uri: string) => {
    const b = buf.current;
    if (b.loading) { b.next = uri; return; }
    b.loading = true;
    const back = (b.front ^ 1) as 0 | 1;
    setLayers((l) => (back === 0 ? [uri, l[1]] : [l[0], uri]));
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

  // ── open: biometric once → ticket → socket; reconnects by itself (up to 6 tries) when the line drops ──
  const qualityRef = useRef(quality);
  useEffect(() => { qualityRef.current = quality; }, [quality]);
  useEffect(() => {
    let alive = true;
    let tries = 0;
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
    return () => { alive = false; if (retryTimer) clearTimeout(retryTimer); if (tapTimer.current) clearTimeout(tapTimer.current); ws.current?.close(); ws.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setQ = (q: Quality) => { setQuality(q); send({ type: 'quality', quality: q }); };

  // ── touch → PC coordinates (0..1), undoing the on-phone zoom ──
  const toPc = (pageX: number, pageY: number) => {
    const b = box.current;
    const { s, tx, ty } = viewRef.current;
    const cx = b.w / 2;
    const cy = b.h / 2;
    const x = cx + (pageX - b.x - cx - tx) / s;
    const y = cy + (pageY - b.y - cy - ty) / s;
    return { x: Math.max(0, Math.min(1, x / b.w)), y: Math.max(0, Math.min(1, y / b.h)) };
  };

  const gRef = useRef({
    startX: 0, startY: 0, moved: false, long: false, timer: null as ReturnType<typeof setTimeout> | null,
    lastTap: 0, pinchDist: 0, pinchS: 1, twoY: 0, panTx: 0, panTy: 0, down: false,
    // touchpad
    lastX: 0, lastY: 0, lastT: 0, maxTouches: 1, lastPadTap: 0,
  });

  // ── touchpad mode: relative mouse moves at the PC cursor (no screen coordinates) ──
  const padGrant = (pageX: number, pageY: number) => {
    const g = gRef.current;
    const now = clock();
    Object.assign(g, { startX: pageX, startY: pageY, lastX: pageX, lastY: pageY, lastT: now, moved: false, maxTouches: 1, twoY: 0, down: false });
    if (now - g.lastPadTap < 300) { g.down = true; send({ type: 'mousedown' }); }  // tap, then touch again and slide = drag
  };
  const padMoveEv = (e: GestureResponderEvent) => {
    const g = gRef.current;
    const touches = e.nativeEvent.touches.length;
    if (touches >= 2) {
      g.maxTouches = 2; g.moved = true;
      const my = midY(e);
      if (!g.twoY) { g.twoY = my; return; }
      if (Math.abs(my - g.twoY) > 18) { send({ type: 'scroll', dy: my > g.twoY ? 3 : -3 }); g.twoY = my; }
      return;
    }
    const { pageX, pageY } = e.nativeEvent;
    if (!g.moved && Math.hypot(pageX - g.startX, pageY - g.startY) > TAP_SLOP) g.moved = true;
    if (!g.moved) return;
    const now = clock();
    const m = padMove(pageX - g.lastX, pageY - g.lastY, now - g.lastT);
    if (m.dx || m.dy) { send({ type: 'move_rel', ...m }); g.lastX = pageX; g.lastY = pageY; g.lastT = now; }
  };
  const padRelease = () => {
    const g = gRef.current;
    if (g.down) { send({ type: 'mouseup' }); g.down = false; g.lastPadTap = 0; return; }
    if (g.moved && g.maxTouches < 2) return;
    if (g.maxTouches >= 2) { if (!g.moved || !g.twoY) send({ type: 'click_current', button: 'right' }); return; }
    send({ type: 'click_current' });
    g.lastPadTap = clock();
  };

  const dist = (e: GestureResponderEvent) => {
    const [a, b] = e.nativeEvent.touches;
    return a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
  };
  const midY = (e: GestureResponderEvent) => {
    const [a, b] = e.nativeEvent.touches;
    return a && b ? (a.pageY + b.pageY) / 2 : 0;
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
      boxRef.current?.measureInWindow((x, y, w, h) => { box.current = { x, y, w: Math.max(1, w), h: Math.max(1, h) }; });
      const { pageX, pageY } = e.nativeEvent;
      Object.assign(gRef.current, { startX: pageX, startY: pageY, moved: false, long: false, pinchDist: 0, down: false,
        panTx: viewRef.current.tx, panTy: viewRef.current.ty });
      clearTimer();
      gRef.current.timer = setTimeout(() => {
        if (gRef.current.moved || e.nativeEvent.touches.length > 1) return;
        gRef.current.long = true;
        const p = toPc(gRef.current.startX, gRef.current.startY);
        if (dragRef.current) { gRef.current.down = true; send({ type: 'mousedown', ...p }); } else send({ type: 'click', ...p, button: 'right' });
      }, LONG_MS);
    },
    onPanResponderMove: (e, gs) => {
      if (padRef.current) { padMoveEv(e); return; }
      const touches = e.nativeEvent.touches.length;
      if (touches >= 2) {
        clearTimer();
        gRef.current.moved = true;
        const d = dist(e);
        const my = midY(e);
        if (!gRef.current.pinchDist) { gRef.current.pinchDist = d; gRef.current.pinchS = viewRef.current.s; gRef.current.twoY = my; return; }
        const s = Math.max(1, Math.min(4, (gRef.current.pinchS * d) / gRef.current.pinchDist));
        if (Math.abs(s - viewRef.current.s) > 0.02) setView((v) => ({ ...v, s, ...(s === 1 ? { tx: 0, ty: 0 } : {}) }));
        const dy = my - gRef.current.twoY;
        if (Math.abs(dy) > 24 && Math.abs(d - gRef.current.pinchDist) < 30) {  // two fingers moving together = mouse wheel
          send({ type: 'scroll', ...toPc(gRef.current.startX, gRef.current.startY), dy: dy > 0 ? 3 : -3 });
          gRef.current.twoY = my;
        }
        return;
      }
      if (Math.abs(gs.dx) > TAP_SLOP || Math.abs(gs.dy) > TAP_SLOP) {
        if (!gRef.current.moved && dragRef.current && !gRef.current.down) { gRef.current.down = true; send({ type: 'mousedown', ...toPc(gRef.current.startX, gRef.current.startY) }); }
        gRef.current.moved = true;
        clearTimer();
      }
      if (!gRef.current.moved) return;
      const { pageX, pageY } = e.nativeEvent;
      if (gRef.current.down) send({ type: 'move', ...toPc(pageX, pageY) });
      else if (viewRef.current.s > 1) setView((v) => ({ ...v, tx: gRef.current.panTx + gs.dx, ty: gRef.current.panTy + gs.dy }));  // one finger pans the zoomed picture
    },
    onPanResponderRelease: (e) => {
      if (padRef.current) { padRelease(); return; }
      clearTimer();
      const { pageX, pageY } = e.nativeEvent;
      if (gRef.current.down) { send({ type: 'mouseup', ...toPc(pageX, pageY) }); gRef.current.down = false; return; }
      if (gRef.current.moved || gRef.current.long) return;
      const now = Date.now();
      const p = toPc(gRef.current.startX, gRef.current.startY);
      if (now - gRef.current.lastTap < 300 && tapTimer.current) {
        clearTimeout(tapTimer.current); tapTimer.current = null;
        send({ type: 'click', ...p, clicks: 2 }); gRef.current.lastTap = 0;
      } else {
        gRef.current.lastTap = now;
        tapTimer.current = setTimeout(() => { tapTimer.current = null; send({ type: 'click', ...p }); }, 250);
      }
    },
    onPanResponderTerminate: () => { if (padRef.current) { if (gRef.current.down) { send({ type: 'mouseup' }); gRef.current.down = false; } return; } clearTimer(); if (gRef.current.down) { send({ type: 'mouseup', ...toPc(gRef.current.startX, gRef.current.startY) }); gRef.current.down = false; } },
  }));

  const onLayout = (_e: LayoutChangeEvent) => {
    boxRef.current?.measureInWindow((x, y, w, h) => { box.current = { x, y, w: Math.max(1, w), h: Math.max(1, h) }; });
  };

  // ── keyboard: the hidden box always holds one space, so any change is a typed text or a backspace ──
  const onType = (v: string) => {
    if (v.length === 2 && modsRef.current.length) { pressKey(v.charAt(1).toLowerCase()); input.current?.setNativeProps({ text: ' ' }); return; }  // Ctrl + letter etc.
    if (v.length === 0) send({ type: 'key', key: 'backspace' });
    else if (v.length > 1) send({ type: 'type', text: v.slice(1) });
    input.current?.setNativeProps({ text: ' ' });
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
  const openKbd = () => { setKbd(true); setTimeout(() => input.current?.focus(), 80); };

  // The picture box: full width in portrait; in landscape full screen it is as big as fits, centred.
  const boxW = full ? Math.min(W, H * ratio) : undefined;
  const boxH = full && boxW ? boxW / ratio : undefined;
  const screen = (
    <View ref={boxRef} onLayout={onLayout} {...responder.panHandlers}
      style={full ? { width: boxW, height: boxH, overflow: 'hidden', backgroundColor: '#000' }
        : { width: '100%', aspectRatio: ratio, overflow: 'hidden', backgroundColor: '#000', borderRadius: 10 }}>
      {([0, 1] as const).map((i) => (layers[i] ? (
        <Image key={i} source={{ uri: layers[i] }} fadeDuration={0} resizeMode="stretch" onLoad={(e) => {
          onLayerLoad(i);
          const src = e.nativeEvent.source;
          if (src?.width && src?.height) { const r = src.width / src.height; if (Math.abs(r - ratio) > 0.01) setRatio(r); }
        }}
          style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', opacity: i === front ? 1 : 0,
            transform: [{ translateX: view.tx }, { translateY: view.ty }, { scale: view.s }] }} />
      ) : null))}
      {state !== 'live' && msg ? (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 8, backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <Text style={{ color: '#fff', textAlign: 'center' }}>{msg}</Text>
        </View>
      ) : null}
    </View>
  );

  const typeBox = kbd ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: full ? 'rgba(0,0,0,0.75)' : 'transparent', padding: full ? 6 : 0, borderRadius: 10 }}>
      <TextInput ref={input} defaultValue=" " onChangeText={onType} onSubmitEditing={() => key('enter')} blurOnSubmit={false}
        autoCorrect={false} autoCapitalize="none" secureTextEntry={mode === 'login'}
        placeholder={t('এখানে লিখুন — পিসিতে যাবে', 'Type here — it goes to the PC')} placeholderTextColor="#94a3b8"
        style={{ flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: '#334155', color: '#f8fafc', paddingHorizontal: 12 }}
        accessibilityLabel={t('পিসিতে লেখা', 'Type on the PC')} />
      <Pill tone="neutral" icon="keyboard-return" label="Enter" onPress={() => key('enter')} />
      <Pill tone="neutral" icon="close" label={t('বন্ধ', 'Close')} onPress={() => { input.current?.blur(); setKbd(false); }} />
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
          <Btn icon="gesture-swipe" label={t('টানুন', 'Drag')} on={drag} onPress={() => setDrag((d) => !d)} />
          <Btn icon="laptop" label={t('Touchpad', 'Touchpad')} on={pad} onPress={() => setPad((v) => !v)} />
          <Btn icon="dots-grid" label={t('পূর্ণ কীবোর্ড', 'Full keyboard')} on={fullKbd} onPress={() => setFullKbd((v) => !v)} />
          {mode === 'desktop' ? <Btn icon="incognito" label={t('Privacy', 'Privacy')} on={privacy} onPress={togglePrivacy} /> : null}
          <Btn icon="keyboard-esc" label="Esc" onPress={() => key('esc')} />
          <Btn icon="magnify-minus-outline" label={t('জুম ছাড়ুন', 'Reset zoom')} onPress={() => setView({ s: 1, tx: 0, ty: 0 })} />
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
    <Page scroll={false} title={title} subtitle={mode === 'login' ? t('কীবোর্ড চেপে পিসির পিন লিখুন, তারপর Enter', 'Open the keyboard, type the PC PIN, then Enter') : t('ছুঁয়ে ক্লিক, চেপে ধরে ডান-ক্লিক, দুই আঙুলে স্ক্রল/জুম', 'Tap to click, hold for right click, two fingers to scroll/zoom')}>
      {orientation}
      <View style={{ gap: 10 }}>
        {screen}
        {typeBox}
        {note ? <Text style={{ color: pal.textSecondary }}>{note}</Text> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Pill tone="primary" icon="fullscreen" label={t('পুরো পর্দা', 'Full screen')} onPress={() => setFull(true)} />
          <Pill tone="neutral" icon="keyboard-outline" label={t('কীবোর্ড', 'Keyboard')} selected={kbd} onPress={openKbd} />
          <Pill tone="neutral" icon="gesture-swipe" label={t('টানুন', 'Drag')} selected={drag} disabled={pad} onPress={() => setDrag((d) => !d)} />
          <Pill tone="neutral" icon={pad ? 'laptop' : 'gesture-tap'} label={pad ? t('Touchpad', 'Touchpad') : t('সরাসরি ছোঁয়া', 'Direct touch')} selected={pad}
            accessibilityLabel={t('ছোঁয়ার ধরন বদলান', 'Switch touch mode')} onPress={() => setPad((v) => !v)} />
          {mode === 'desktop' ? (
            <Pill tone="neutral" icon="incognito" label={privacy ? t('Privacy চালু', 'Privacy on') : t('Privacy', 'Privacy')} selected={privacy} onPress={togglePrivacy} />
          ) : null}
          <Pill tone="neutral" icon="magnify-minus-outline" label={t('জুম ছাড়ুন', 'Reset zoom')} disabled={view.s === 1} onPress={() => setView({ s: 1, tx: 0, ty: 0 })} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Pill tone="neutral" icon="dots-grid" label={t('পূর্ণ কীবোর্ড', 'Full keyboard')} selected={fullKbd} onPress={() => setFullKbd((v) => !v)} />
          <Pill tone="neutral" icon="keyboard-return" label="Enter" onPress={() => key('enter')} />
          <Pill tone="neutral" icon="backspace-outline" label={t('মুছুন', 'Back')} onPress={() => key('backspace')} />
          <Pill tone="neutral" icon="keyboard-esc" label="Esc" onPress={() => key('esc')} />
          <Pill tone="neutral" icon="keyboard-tab" label="Tab" onPress={() => key('tab')} />
          <Pill tone="neutral" icon="microsoft-windows" label="Win" onPress={() => key('win')} />
          <Pill tone="neutral" label="Ctrl+C" onPress={() => hot(['ctrl', 'c'])} />
          <Pill tone="neutral" label="Ctrl+V" onPress={() => hot(['ctrl', 'v'])} />
          <Pill tone="neutral" label="Ctrl+Z" onPress={() => hot(['ctrl', 'z'])} />
          <Pill tone="neutral" label="Ctrl+A" onPress={() => hot(['ctrl', 'a'])} />
          <Pill tone="neutral" label="Alt+Tab" onPress={() => hot(['alt', 'tab'])} />
          <Pill tone="neutral" icon="arrow-left" label="" accessibilityLabel="Left" onPress={() => key('left')} />
          <Pill tone="neutral" icon="arrow-up" label="" accessibilityLabel="Up" onPress={() => key('up')} />
          <Pill tone="neutral" icon="arrow-down" label="" accessibilityLabel="Down" onPress={() => key('down')} />
          <Pill tone="neutral" icon="arrow-right" label="" accessibilityLabel="Right" onPress={() => key('right')} />
        </View>
        {fullKbd ? <PcKeyboard bn={bn} mods={mods} onToggleMod={toggleMod} onKey={pressKey} onHotkey={hot} /> : null}
        {pad ? (
          <Text style={{ color: pal.textSecondary, lineHeight: 20 }}>
            {t('Touchpad: আঙুল সরালে মাউস সরে, এক ছোঁয়া = ক্লিক, দুই আঙুলে ছোঁয়া = ডান ক্লিক, দুই আঙুলে টানলে স্ক্রল, দুবার ছুঁয়ে টানলে ধরে টানা।',
              'Touchpad: slide to move, tap = click, two-finger tap = right click, two-finger slide = scroll, tap then slide = drag.')}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Pill tone="neutral" icon="monitor-multiple" label={t(`মনিটর ${monitor}`, `Monitor ${monitor}`)} onPress={nextMonitor} />
          <Pill tone="neutral" icon="content-paste" label={t('পিসির কপি আনুন', 'PC copy → phone')} onPress={pullClip} />
          <Pill tone="neutral" icon="content-copy" label={t('ফোনের কপি পাঠান', 'Phone copy → PC')} onPress={pushClip} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['low', 'medium', 'high'] as Quality[]).map((q) => (
            <Pill key={q} flex tone="neutral" selected={quality === q} onPress={() => setQ(q)}
              label={q === 'low' ? t('কম ডেটা', 'Low') : q === 'medium' ? t('মাঝারি', 'Medium') : t('পরিষ্কার', 'Sharp')} />
          ))}
        </View>
        {state === 'closed' || state === 'denied' ? <Pill tone="primary" icon="arrow-left" label={t('ফিরে যান', 'Go back')} onPress={() => router.back()} /> : null}
      </View>
    </Page>
  );
}
