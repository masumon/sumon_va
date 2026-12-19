import { useEffect, useRef, useState } from 'react';
import { Image, PanResponder, TextInput, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { router } from 'expo-router';
import * as LocalAuthentication from 'expo-local-authentication';
import { AppText as Text } from '../src/ui/AppText';
import { useAppPreferences } from '../src/app/AppPreferences';
import { Page } from '../src/va/Page';
import { Pill, useKitColors } from '../src/va/ui/Kit';
import { desktopSocketUrl, forgetPanelSession, pcApi, toBase64 } from '../src/va/pc';

type Quality = 'low' | 'medium' | 'high';
type Ev = Record<string, unknown> & { type: string };

const LONG_MS = 550;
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

  const [frame, setFrame] = useState('');
  const [state, setState] = useState<'auth' | 'connecting' | 'live' | 'closed' | 'denied'>('auth');
  const [mode, setMode] = useState<'desktop' | 'login'>('desktop');
  const [quality, setQuality] = useState<Quality>('medium');
  const [drag, setDrag] = useState(false);
  const [kbd, setKbd] = useState(false);
  const [ratio, setRatio] = useState(16 / 9);
  const [view, setView] = useState({ s: 1, tx: 0, ty: 0 });

  const ws = useRef<WebSocket | null>(null);
  const box = useRef({ x: 0, y: 0, w: 1, h: 1 });
  const boxRef = useRef<View>(null);
  const viewRef = useRef(view);
  const dragRef = useRef(drag);
  const input = useRef<TextInput>(null);
  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { dragRef.current = drag; }, [drag]);

  const send = (ev: Ev) => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(ev)); };

  // ── open: biometric → ticket → socket ──
  useEffect(() => {
    let alive = true;
    (async () => {
      const has = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      if (has) {
        const r = await LocalAuthentication.authenticateAsync({ promptMessage: t('পিসি খুলতে আঙুল দিন', 'Confirm to open your PC'), cancelLabel: t('বাতিল', 'Cancel') });
        if (!r.success) { if (alive) setState('denied'); return; }
      }
      if (!alive) return;
      setState('connecting');
      try {
        const st = (await pcApi.status())[0];
        const url = await desktopSocketUrl(st?.locked ? 'unlock' : 'panel');
        if (!alive) return;
        const sock = new WebSocket(url);
        sock.binaryType = 'arraybuffer';
        sock.onopen = () => { setState('live'); sock.send(JSON.stringify({ type: 'quality', quality })); };
        sock.onmessage = (m) => {
          if (typeof m.data === 'string') {
            try {
              const j = JSON.parse(m.data) as { type?: string };
              if (j.type === 'login_screen') setMode('login');
              else if (j.type === 'unlocked') setMode('desktop');
            } catch { /* ignore */ }
          } else if (m.data instanceof ArrayBuffer) {
            setFrame(`data:image/jpeg;base64,${toBase64(m.data)}`);
          }
        };
        sock.onclose = (e) => { if (e.code === 1008 || e.code === 4401) forgetPanelSession(); if (alive) setState('closed'); };
        sock.onerror = () => { forgetPanelSession(); };
        ws.current = sock;
      } catch {
        if (alive) setState('closed');
      }
    })();
    return () => { alive = false; ws.current?.close(); ws.current = null; };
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
  });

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
    onPanResponderGrant: (e) => {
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
      clearTimer();
      const { pageX, pageY } = e.nativeEvent;
      if (gRef.current.down) { send({ type: 'mouseup', ...toPc(pageX, pageY) }); gRef.current.down = false; return; }
      if (gRef.current.moved || gRef.current.long) return;
      const now = Date.now();
      const p = toPc(gRef.current.startX, gRef.current.startY);
      if (now - gRef.current.lastTap < 300) { send({ type: 'click', ...p, clicks: 2 }); gRef.current.lastTap = 0; } else { send({ type: 'click', ...p }); gRef.current.lastTap = now; }
    },
    onPanResponderTerminate: () => { clearTimer(); if (gRef.current.down) { send({ type: 'mouseup', ...toPc(gRef.current.startX, gRef.current.startY) }); gRef.current.down = false; } },
  }));

  const onLayout = (_e: LayoutChangeEvent) => {
    boxRef.current?.measureInWindow((x, y, w, h) => { box.current = { x, y, w: Math.max(1, w), h: Math.max(1, h) }; });
  };

  // ── keyboard: the hidden box always holds one space, so any change is a typed text or a backspace ──
  const onType = (v: string) => {
    if (v.length === 0) send({ type: 'key', key: 'backspace' });
    else if (v.length > 1) send({ type: 'type', text: v.slice(1) });
    input.current?.setNativeProps({ text: ' ' });
  };
  const key = (k: string, mods?: string[]) => send({ type: 'key', key: k, ...(mods ? { mods } : {}) });

  const title = mode === 'login' ? t('পিসির তালা খোলার পর্দা', 'PC sign-in screen') : t('পিসির লাইভ পর্দা', 'PC live screen');
  const msg = state === 'auth' ? t('আঙুলের ছাপ দিন…', 'Confirm on your phone…')
    : state === 'connecting' ? t('পিসির সাথে যুক্ত হচ্ছি…', 'Connecting to the PC…')
      : state === 'denied' ? t('যাচাই হয়নি — পিসি খোলা হয়নি', 'Not confirmed — PC not opened')
        : state === 'closed' ? t('সংযোগ বন্ধ হয়েছে। পিসি অফলাইন হতে পারে।', 'Connection closed. The PC may be offline.') : '';

  return (
    <Page title={title} subtitle={mode === 'login' ? t('কীবোর্ড চেপে পিসির পিন লিখুন, তারপর Enter', 'Open the keyboard, type the PC PIN, then Enter') : t('ছুঁয়ে ক্লিক, চেপে ধরে ডান-ক্লিক, দুই আঙুলে স্ক্রল/জুম', 'Tap to click, hold for right click, two fingers to scroll/zoom')}>
      <View style={{ gap: 10 }}>
        {msg ? <Text style={{ color: pal.textSecondary }}>{msg}</Text> : null}
        <View ref={boxRef} onLayout={onLayout} {...responder.panHandlers}
          style={{ width: '100%', aspectRatio: ratio, overflow: 'hidden', backgroundColor: '#000', borderRadius: 10 }}>
          {frame ? (
            <Image source={{ uri: frame }} fadeDuration={0} resizeMode="stretch"
              onLoad={(e) => { const s = e.nativeEvent.source; if (s?.width && s?.height) { const r = s.width / s.height; if (Math.abs(r - ratio) > 0.01) setRatio(r); } }}
              style={{ width: '100%', height: '100%', transform: [{ translateX: view.tx }, { translateY: view.ty }, { scale: view.s }] }} />
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Pill tone="primary" icon="keyboard-outline" label={t('কীবোর্ড', 'Keyboard')} selected={kbd}
            onPress={() => { setKbd(true); setTimeout(() => input.current?.focus(), 50); }} />
          <Pill tone="neutral" icon="gesture-swipe" label={t('টানুন', 'Drag')} selected={drag} onPress={() => setDrag((d) => !d)} />
          <Pill tone="neutral" icon="keyboard-return" label="Enter" onPress={() => key('enter')} />
          <Pill tone="neutral" icon="backspace-outline" label={t('মুছুন', 'Delete')} onPress={() => key('backspace')} />
          <Pill tone="neutral" icon="keyboard-esc" label="Esc" onPress={() => key('esc')} />
          <Pill tone="neutral" icon="keyboard-tab" label="Tab" onPress={() => key('tab')} />
          <Pill tone="neutral" icon="microsoft-windows" label="Win" onPress={() => key('win')} />
          <Pill tone="neutral" icon="magnify-minus-outline" label={t('জুম ছাড়ুন', 'Reset zoom')} disabled={view.s === 1} onPress={() => setView({ s: 1, tx: 0, ty: 0 })} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['low', 'medium', 'high'] as Quality[]).map((q) => (
            <Pill key={q} flex tone="neutral" selected={quality === q} onPress={() => setQ(q)}
              label={q === 'low' ? t('কম ডেটা', 'Low') : q === 'medium' ? t('মাঝারি', 'Medium') : t('পরিষ্কার', 'Sharp')} />
          ))}
        </View>
        {state === 'closed' || state === 'denied' ? <Pill tone="primary" icon="arrow-left" label={t('ফিরে যান', 'Go back')} onPress={() => router.back()} /> : null}

        {kbd ? (
          <TextInput ref={input} defaultValue=" " onChangeText={onType} onSubmitEditing={() => key('enter')} blurOnSubmit={false}
            autoCorrect={false} autoCapitalize="none" secureTextEntry={mode === 'login'} onBlur={() => setKbd(false)}
            style={{ height: 1, opacity: 0 }} accessibilityLabel={t('পিসিতে লেখা', 'Type on the PC')} />
        ) : null}
      </View>
    </Page>
  );
}
