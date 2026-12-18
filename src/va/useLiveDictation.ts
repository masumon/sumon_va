import { useCallback, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { cancelLiveListen, onVoiceLive, startLiveListen, stopLiveListen } from '../../modules/va-bridge';

type Options = {
  bn: boolean;
  text: string;
  setText: (next: string) => void;
  onNotice?: (msg: string) => void;
};

/**
 * ChatGPT-style inline voice dictation hook (100% in-app, zero external Google popup):
 * - Tap mic → requests RECORD_AUDIO once, listens inside the app, and auto-types words
 *   directly into the text box in real time via `onVoiceLive('partial')`.
 * - Tap Stop → immediately stops listening and keeps the typed text in the box (never auto-restarts).
 * - Tap Cancel → immediately cancels listening and restores the box to what it had before.
 */
export function useLiveDictation({ bn, text, setText, onNotice }: Options) {
  const [listening, setListening] = useState(false);
  const [level, setLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const activeRef = useRef(false);
  const cancelledRef = useRef(false);
  const baseTextRef = useRef('');
  const latestTextRef = useRef(text);
  const setTextRef = useRef(setText);
  const onNoticeRef = useRef(onNotice);

  useEffect(() => { latestTextRef.current = text; }, [text]);
  useEffect(() => { setTextRef.current = setText; }, [setText]);
  useEffect(() => { onNoticeRef.current = onNotice; }, [onNotice]);

  // Real-time partial transcript + mic level while this dictation session is active.
  useEffect(() => onVoiceLive((ev) => {
    if (!activeRef.current) return;
    if (ev.type === 'level' && typeof ev.level === 'number') {
      setLevel(ev.level);
    } else if (ev.type === 'partial' && typeof ev.text === 'string') {
      const spoken = ev.text.trim();
      const base = baseTextRef.current;
      const merged = spoken ? (base ? `${base} ${spoken}` : spoken) : base;
      setTextRef.current(merged);
    } else if (ev.type === 'end') {
      setLevel(0);
    }
  }), []);

  // Live 1-second timer while listening.
  useEffect(() => {
    if (!listening) return undefined;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [listening]);

  // Safety cleanup on unmount so the mic never stays open if user navigates away.
  useEffect(() => () => {
    if (activeRef.current) {
      activeRef.current = false;
      cancelLiveListen();
    }
  }, []);

  const stop = useCallback(() => {
    if (!activeRef.current) return;
    cancelledRef.current = false;
    stopLiveListen();
  }, []);

  const cancel = useCallback(() => {
    if (!activeRef.current) return;
    cancelledRef.current = true;
    activeRef.current = false;
    cancelLiveListen();
    setListening(false);
    setLevel(0);
    setElapsedSec(0);
    setTextRef.current(baseTextRef.current);
  }, []);

  const start = useCallback(async () => {
    if (activeRef.current) {
      stop();
      return;
    }
    if (Platform.OS === 'android') {
      try {
        const has = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        const ok = has || (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
          title: bn ? 'মাইক্রোফোন' : 'Microphone',
          message: bn
            ? 'কথা বলার সাথে সাথে লেখা ওঠার জন্য মাইক্রোফোন অনুমতি দিন। কিছুই রেকর্ড বা জমা থাকে না।'
            : 'Allow microphone access so your words appear live while you speak. Nothing is recorded.',
          buttonPositive: bn ? 'ঠিক আছে' : 'OK',
        })) === PermissionsAndroid.RESULTS.GRANTED;
        if (!ok) {
          onNoticeRef.current?.(bn ? 'মাইক্রোফোন অনুমতি ছাড়া শোনা যাবে না।' : 'Microphone permission is required.');
          return;
        }
      } catch {
        onNoticeRef.current?.(bn ? 'মাইক্রোফোন চালু করা যায়নি।' : 'Could not open microphone.');
        return;
      }
    }

    baseTextRef.current = latestTextRef.current.trim();
    cancelledRef.current = false;
    activeRef.current = true;
    setListening(true);
    setLevel(0);
    setElapsedSec(0);

    try {
      const r = await startLiveListen(bn ? 'bn-BD' : 'en-US', 2400);
      if (cancelledRef.current) return;
      const finalSpoken = (r.text || '').trim();
      if (finalSpoken) {
        const base = baseTextRef.current;
        setTextRef.current(base ? `${base} ${finalSpoken}` : finalSpoken);
      } else if (!r.ok && r.error && r.error !== 'cancelled' && r.error !== 'nothing_heard') {
        onNoticeRef.current?.(
          r.error === 'network'
            ? (bn ? 'ইন্টারনেট দুর্বল, কথা লেখা যায়নি।' : 'Weak internet, could not transcribe.')
            : (bn ? 'কথা শোনা যায়নি — আবার মাইকে চাপুন।' : 'Could not hear clearly — tap mic again.'),
        );
      }
    } finally {
      activeRef.current = false;
      setListening(false);
      setLevel(0);
      setElapsedSec(0);
    }
  }, [bn, stop]);

  return { listening, level, elapsedSec, start, stop, cancel };
}
