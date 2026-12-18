import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text, AppTextInput as TextInput } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { fonts } from '../theme';
import { useAppPreferences } from '../app/AppPreferences';
import { va, VaError, type F0Result } from './api';
import { useSQLiteContext } from 'expo-sqlite';
import { isReachError, localAnswer } from './localLlm/draft';
import { useGeminiLiveVoice } from './useGeminiLiveVoice';
import { readPref, writePref } from './localPrefs';
import {
  cleanSpokenText, compactSpokenLead, consumeVoiceAutoListen, createVoiceAutoListenGuard, onlyFiller, PREF_TALK_VOICE, voiceLabel,
  voicePanelState, type AssistantVoice,
} from './voiceSession';
import {
  cancelLiveListen, onAudioState, onVoiceLive, playAudioBase64, setSpeechVoice, speakBriefing, startLiveListen, stopAudio, stopLiveListen,
} from '../../modules/va-bridge';

// Keep user-perceived voice latency snappy: wait at most 3.2s for server neural voice,
// then fall back immediately to the phone's own instant voice (retrying server after 3m).
const SERVER_VOICE_WAIT_MS = 3200;
const SERVER_VOICE_REST_MS = 3 * 60 * 1000;
let serverVoiceRestUntil = 0;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/**
 * "কথা বলুন" — a one-to-one talk with the assistant, like with any voice assistant (owner 2026-12-17).
 *
 * - Listening runs inside the app (startLiveListen): the mic rings follow his real voice level and his words appear while
 *   he speaks. "আ… উ…" or a breath never cuts him off — the turn ends only after a real pause (≈2.6 s of nothing), and the
 *   filler sounds are taken out before the words go to the assistant. He can also tap "বলা শেষ" to finish at once.
 * - Every stage on screen is the real one: শুনছি (mic open) → কাজ করছি (the server is reading the app's data) → বলছি.
 * - The answer is spoken in a Bangladeshi voice (Nabanita / Pradeep, his choice) made by the server; with no internet the
 *   phone's own voice is used. When the answer ends it listens again by itself, like a conversation; a turn with no words
 *   ends the loop (the mic never stays open on its own).
 * - Without the microphone permission it falls back to the phone's speech pop-up (no live words), never to silence.
 * Nothing is recorded or saved; a message the assistant prepares is only sent after he taps পাঠান here.
 */
type Turn = { who: 'me' | 'ai'; text: string };
type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

const SUGGESTIONS_BN = ['আমার কথা বুঝতে পারছেন?', 'কালকে কে কল করেছে?', 'কী কাজ বাকি আছে?', 'কে অপেক্ষা করছে?'];
const SUGGESTIONS_EN = ['Can you hear me?', 'Who called yesterday?', 'What work is pending?', 'Who is waiting?'];

/** What the voice says: a crisp lead of the answer (the full list stays on screen), without symbols a voice would read out. */
function spokenOf(text: string): string {
  return compactSpokenLead(text, 280);
}

export function VoiceConversationModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { language, reduceMotion } = useAppPreferences();
  const bn = language === 'bn';
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<VoiceState>('idle');
  const [micMuted, setMicMuted] = useState(false);
  const [speaker, setSpeaker] = useState(true);
  const [typing, setTyping] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<F0Result | null>(null);
  const [asked, setAsked] = useState('');
  const [note, setNote] = useState('');
  const [liveText, setLiveText] = useState('');
  const lastPartialRef = useRef('');
  const [step, setStep] = useState('');
  const [voice, setVoice] = useState<AssistantVoice>('female');
  const [level] = useState(() => new Animated.Value(0));
  // Soft or far voice: the mic hears only a whisper for a while and no words come — say so kindly, keep listening.
  const [quiet, setQuiet] = useState(false);
  const loudAt = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  const alive = useRef(true);
  // One auto-listen per open (see voiceSession.ts). The ref survives re-renders and
  // effect re-runs, so a failed/heard first listen can never restart the mic alone.
  const autoListenGuard = useRef(createVoiceAutoListenGuard());
  const stateRef = useRef<VoiceState>('idle');
  const speakTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Two taps in one frame both saw "not thinking yet" and both asked — the same
  // question went out twice, with two identical turns. The ref flips synchronously.
  const askingRef = useRef(false);
  const decidingRef = useRef(false);
  // Conversation loop: on while he keeps talking; a silent turn, Stop, typing or closing turns it off.
  const talkOn = useRef(false);
  const liveMode = useRef<boolean | null>(null); // null = not asked yet; false = no mic permission → pop-up fallback
  const playingServerVoice = useRef(false);
  const listenRef = useRef<() => Promise<void>>(async () => {});
  const fallbackListenRef = useRef<() => Promise<void>>(async () => {});
  // True until proven offline/unavailable in this open session — unifies Gemini Live + local/F0 voice into ONE button.
  const liveAvailableRef = useRef<boolean>(true);
  const liveTurnOpenRef = useRef<'me' | 'ai' | null>(null);
  const appendLiveChunk = useCallback((who: 'me' | 'ai', chunk: string) => {
    const piece = String(chunk || '');
    if (!piece) return;
    setTurns((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.who === who && liveTurnOpenRef.current === who) {
        const next = prev.slice(0, -1);
        next.push({ who, text: last.text + piece });
        return next;
      }
      liveTurnOpenRef.current = who;
      return [...prev, { who, text: piece.trimStart() }];
    });
  }, []);
  const getLiveTicket = useCallback(async () => {
    const r = await va.liveVoiceTicket();
    return r?.ticket || null;
  }, []);
  const geminiLive = useGeminiLiveVoice({
    getTicket: getLiveTicket,
    voice: voice === 'male' ? 'Charon' : 'Aoede',
    onUserText: (txt) => appendLiveChunk('me', txt),
    onAiText: (txt) => appendLiveChunk('ai', txt),
    onTurnComplete: () => { liveTurnOpenRef.current = null; },
    onF0Result: (askedCmd, res) => {
      if (askedCmd) setAsked(askedCmd);
      if (res.items?.length) {
        const listLines = res.items.map((it) => (it.subtitle ? `• ${it.title} — ${it.subtitle}` : `• ${it.title}`)).join('\n');
        setTurns((prev) => [...prev, { who: 'ai', text: listLines }]);
      }
      if (res.draft || (res.choices && res.choices.length > 0)) {
        setPending(res);
        setMicMuted(true);
        geminiLive.stop();
      }
    },
    onFallback: () => {
      liveAvailableRef.current = false;
      if (alive.current) void fallbackListenRef.current();
    },
  });
  const stopGeminiLive = geminiLive.stop;

  useEffect(() => {
    if (!visible) {
      stopGeminiLive();
      liveAvailableRef.current = true;
      return;
    }
    let active = true;
    va.liveVoiceStatus()
      .then((res) => { if (active) liveAvailableRef.current = Boolean(res?.available); })
      .catch(() => { if (active) liveAvailableRef.current = false; });
    return () => { active = false; };
  }, [visible, stopGeminiLive]);

  useEffect(() => {
    alive.current = visible;
    if (!visible) {
      talkOn.current = false;
      cancelLiveListen();
      stopAudio();
      if (speakTimer.current) clearTimeout(speakTimer.current);
    }
    return () => { alive.current = false; };
  }, [visible]);

  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    void readPref(db, PREF_TALK_VOICE).then((v) => { if (v === 'male' || v === 'female') setVoice(v); }).catch(() => {});
  }, [db]);

  useEffect(() => { setSpeechVoice(voice); }, [voice]);

  // Real voice level and the words understood so far, straight from the phone's speech service.
  useEffect(() => onVoiceLive((ev) => {
    if (!alive.current) return;
    if (ev.type === 'level' && typeof ev.level === 'number') {
      Animated.timing(level, { toValue: ev.level, duration: 90, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
      const now = Date.now();
      if (ev.level > 0.22) { loudAt.current = now; setQuiet(false); }
      else if (now - loudAt.current > 3500) setQuiet(true);
    } else if (ev.type === 'partial' && typeof ev.text === 'string') {
      if (ev.text.trim()) lastPartialRef.current = ev.text.trim();
      setLiveText(ev.text);
      loudAt.current = Date.now();
      setQuiet(false);
    } else if (ev.type === 'ready') {
      loudAt.current = Date.now();
    } else if (ev.type === 'end') {
      level.setValue(0);
      setQuiet(false);
    }
  }), [level]);

  // The server voice tells us when it has really finished: then listen again (conversation), never earlier.
  const afterSpeaking = useCallback(() => {
    if (!alive.current) return;
    setState('idle');
    setStep('');
    if (talkOn.current) setTimeout(() => { if (alive.current && talkOn.current && stateRef.current === 'idle') void listenRef.current(); }, 180);
  }, []);

  useEffect(() => onAudioState((playing) => {
    if (!playing && playingServerVoice.current) {
      playingServerVoice.current = false;
      if (stateRef.current === 'speaking') afterSpeaking();
    }
  }), [afterSpeaking]);

  useEffect(() => {
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: !reduceMotion }), 60);
    return () => clearTimeout(t);
  }, [turns, pending, reduceMotion, liveText, note]);

  const say = useCallback(async (raw: string) => {
    const text = spokenOf(raw);
    if (!speaker || !text) { afterSpeaking(); return; }
    setState('speaking');
    setStep(''); // the speaking panel itself says how to interrupt
    // 1) the Bangladeshi voice the owner chose (server, Edge neural voice)
    try {
      if (Date.now() < serverVoiceRestUntil) throw new Error('resting');
      const v = await withTimeout(va.voicePreview(text, voice), SERVER_VOICE_WAIT_MS);
      if (!alive.current) return;
      if (!v?.audio_b64) serverVoiceRestUntil = Date.now() + SERVER_VOICE_REST_MS;
      if (v?.audio_b64) {
        const r = await playAudioBase64(v.audio_b64, v.mime || 'audio/mpeg');
        // armed only after this clip has started, so an older clip's "stopped" can never end this turn early
        if (r.ok) { playingServerVoice.current = true; return; } // afterSpeaking runs when the audio really ends (onAudioState)
      }
    } catch (e) {
      // no internet / voice not made / too slow: the phone's own voice below, and skip the server voice for a while
      if (!(e instanceof Error && e.message === 'resting')) serverVoiceRestUntil = Date.now() + SERVER_VOICE_REST_MS;
    }
    if (!alive.current) return;
    // 2) the phone's own voice — it says when it starts, not when it ends, so the turn is held for about as long as the words take
    const ok = await speakBriefing(text, false);
    if (!alive.current) return;
    if (!ok) { afterSpeaking(); return; }
    if (speakTimer.current) clearTimeout(speakTimer.current);
    speakTimer.current = setTimeout(() => { if (alive.current && stateRef.current === 'speaking') afterSpeaking(); }, Math.min(30000, Math.max(2200, text.length * 85)));
  }, [afterSpeaking, speaker, voice]);

  const ask = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || askingRef.current) return;
    askingRef.current = true;
    setNote('');
    setPending(null);
    setAsked(text);
    setTurns((t) => [...t, { who: 'me', text }]);
    setState('thinking');
    setStep(bn ? 'আপনার কথা বুঝে অ্যাপের তথ্য দেখছি' : 'Understanding you and checking the app');
    try {
      let r = await va.f0Command(text);
      if (!alive.current) return;
      if (r.intent === 'ai_busy' || r.intent === 'unknown') {
        // Online brains all busy/unsure: the phone's own brain (Gemma 1B) catches it automatically.
        const local = await localAnswer(db, text).catch(() => null);
        if (!alive.current) return;
        if (local) r = { ...r, intent: 'ai_answer', answer: local };
      }
      const lines = [r.answer, ...r.items.map((it) => (it.subtitle ? `${it.title} — ${it.subtitle}` : it.title))].filter(Boolean);
      if (r.sent && (r.sent.status === 'failed' || r.sent.status === 'skipped')) {
        lines.push(bn ? 'বার্তাটা পাঠানো যায়নি। বার্তার বাক্সে দেখে নিন।' : 'The message could not be sent. Please check your messages.');
      }
      const answer = lines.join('\n');
      if (answer) setTurns((t) => [...t, { who: 'ai', text: answer }]);
      if (r.draft || r.choices.length > 0) {
        setPending(r);
        talkOn.current = false; // a draft or a choice needs his tap: do not open the mic over it
      }
      if (!answer && !r.draft && r.choices.length === 0) {
        const fallback = bn ? 'বুঝেছি। আরেকবার একটু অন্যভাবে বলুন তো।' : 'I see. Please say it another way.';
        setTurns((t) => [...t, { who: 'ai', text: fallback }]);
        void say(fallback);
        return;
      }
      setStep(bn ? 'উত্তর বলার প্রস্তুতি নিচ্ছি' : 'Getting the answer ready');
      void say(r.draft ? (bn ? `বার্তা তৈরি। ${r.draft.to}-কে পাঠানোর আগে দেখে নিন।` : 'The message is ready. Please check it before sending.') : (r.answer || answer));
    } catch (err) {
      if (!alive.current) return;
      // One fails, the other catches it: no internet / slow → the phone's own assistant answers (if installed and on).
      if (isReachError(err)) {
        const local = await localAnswer(db, text).catch(() => null);
        if (!alive.current) return;
        if (local) {
          setTurns((t) => [...t, { who: 'ai', text: (bn ? 'ইন্টারনেট ছাড়া ফোনের সহকারী বলছে: ' : 'Offline answer: ') + local }]);
          void say(local);
          return;
        }
      }
      talkOn.current = false;
      setState('idle');
      setStep('');
      const msg = err instanceof Error ? err.message : '';
      const kind = err instanceof VaError ? err.kind : 'other';
      const status = err instanceof VaError ? err.status : 0;
      if (status === 401) {
        setNote(bn ? 'ঢোকার মেয়াদ শেষ হয়েছে — আবার ঢুকে চেষ্টা করুন।' : 'Sign-in time ended. Please sign in again.');
      } else if (kind === 'timeout') {
        setNote(bn ? 'সহকারীর কাছ থেকে উত্তর আসতে দেরি হচ্ছে। একটু পরে আবার বলুন।' : 'The assistant took too long. Please try again.');
      } else if (kind === 'offline') {
        setNote(bn ? 'ফোনে ইন্টারনেট নেই বা দুর্বল। ইন্টারনেট এলে আবার বলুন।' : 'No internet. Please try again when it is back.');
      } else {
        setNote(bn ? `উত্তর পাওয়া যায়নি${msg && /[ঀ-৿]/.test(msg) ? `: ${msg.slice(0, 80)}` : '। আবার চেষ্টা করুন।'}` : 'No answer. Please try again.');
      }
    } finally {
      askingRef.current = false;
    }
  }, [bn, say, db]);

  /** Microphone permission, asked once, only when he first taps to talk. No → the phone's speech pop-up instead. */
  const canListenLive = useCallback(async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return false;
    if (liveMode.current !== null) return liveMode.current;
    try {
      const has = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      const ok = has || (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
        title: bn ? 'মাইক্রোফোন' : 'Microphone',
        message: bn ? 'কথা বলার সময় আপনার কথা সঙ্গে সঙ্গে লেখা হবে আর মাইক আপনার কণ্ঠের সঙ্গে নড়বে। কিছুই রেকর্ড বা জমা রাখা হয় না।'
          : 'Your words appear while you speak and the mic follows your voice. Nothing is recorded or kept.',
        buttonPositive: bn ? 'ঠিক আছে' : 'OK',
      })) === PermissionsAndroid.RESULTS.GRANTED;
      liveMode.current = ok;
      return ok;
    } catch {
      liveMode.current = false;
      return false;
    }
  }, [bn]);

  const startFallbackListen = useCallback(async () => {
    setMicMuted(false);
    setNote('');
    lastPartialRef.current = '';
    setLiveText('');
    setState('listening');
    setStep('');
    const live = await canListenLive();
    if (!alive.current) return;
    if (!live) {
      liveMode.current = null;
      talkOn.current = false;
      setState('idle');
      setNote(bn
        ? 'অ্যাপের ভেতরে কথা বলার জন্য মাইক্রোফোন অনুমতি দিন, তারপর আবার মাইকে চাপুন — অথবা নিচে “লিখুন” চাপুন।'
        : 'Allow microphone permission to talk inside SUMONIX AI, then tap the mic again — or tap Type below.');
      return;
    }
    const began = Date.now();
    // Generous 3.4s pause window so slow or soft Sylheti speech is never cut off mid-thought
    let v = await startLiveListen(bn ? 'bn-BD' : 'en-US', 3400);
    if (!alive.current) return;
    if (!v.ok && !v.text && Date.now() - began < 1500 && v.error !== 'cancelled' && v.error !== 'no_permission' && v.error !== 'no_service') {
      await new Promise((r) => setTimeout(r, 500));
      if (!alive.current) return;
      v = await startLiveListen(bn ? 'bn-BD' : 'en-US', 3400);
      if (!alive.current) return;
    }
    if (!v.ok && (v.error === 'no_service' || v.error === 'no_permission')) {
      talkOn.current = false;
      setState('idle');
      setNote(v.error === 'no_permission'
        ? (bn ? 'মাইক্রোফোন অনুমতি বন্ধ আছে — অ্যাপের অনুমতি থেকে চালু করে আবার চেষ্টা করুন।' : 'Microphone permission is off — enable it in settings and try again.')
        : (bn ? 'ফোনের ইন-অ্যাপ স্পিচ সার্ভিস এখন সাড়া দিচ্ছে না। একটু পরে আবার চেষ্টা করুন বা “লিখুন” ব্যবহার করুন।' : 'In-app speech service is unavailable right now. Please retry or use Type.'));
      return;
    }
    const rawHeard = (v.text || lastPartialRef.current || '').trim();
    lastPartialRef.current = '';
    setLiveText('');
    const heard = cleanSpokenText(rawHeard);
    if (heard && !onlyFiller(heard)) {
      talkOn.current = true;
      void ask(heard);
      return;
    }
    const wasTalking = talkOn.current;
    talkOn.current = false;
    setState('idle');
    if (v.error === 'cancelled') return;
    setNote(wasTalking
      ? (bn ? 'কিছু না বলায় শোনা থামালাম। আবার বলতে অর্ব বা মাইকে চাপ দিন।' : 'You went quiet, so I stopped listening. Tap the orb or mic to talk again.')
      : v.error === 'network'
        ? (bn ? 'ইন্টারনেট দুর্বল, কথা লেখা গেল না। আবার বলুন, অথবা লিখে বলুন।' : 'Weak internet, could not catch that. Try again or type.')
        : (bn ? 'কথা পরিষ্কার ধরা যায়নি। আস্তে বা স্পষ্ট করে আবার বলুন, অথবা লিখে বলুন।' : 'Could not catch that clearly. Speak again or type instead.'));
  }, [ask, bn, canListenLive]);

  useEffect(() => { fallbackListenRef.current = startFallbackListen; }, [startFallbackListen]);

  const listen = useCallback(async () => {
    if (geminiLive.state === 'live' || geminiLive.state === 'connecting') {
      geminiLive.stop();
      setMicMuted(true);
      return;
    }
    const st = stateRef.current;
    if (st === 'thinking') return;
    if (st === 'listening') {
      talkOn.current = false;
      setMicMuted(true);
      lastPartialRef.current = '';
      setLiveText('');
      setState('idle');
      setStep('');
      cancelLiveListen();
      return;
    }
    if (st === 'speaking') {
      playingServerVoice.current = false;
      stopAudio();
      if (speakTimer.current) clearTimeout(speakTimer.current);
    }
    setMicMuted(false);
    setNote('');
    const hasMic = await canListenLive();
    if (!alive.current) return;
    if (!hasMic) {
      liveMode.current = null;
      talkOn.current = false;
      setState('idle');
      setNote(bn
        ? 'অ্যাপের ভেতরে কথা বলার জন্য মাইক্রোফোন অনুমতি দিন, তারপর আবার চাপুন — অথবা নিচে “লিখুন” চাপুন।'
        : 'Allow microphone permission to talk inside SUMONIX AI, then tap again — or tap Type below.');
      return;
    }
    // Unified engine: seamlessly connect real-time duplex voice when available; auto-falls back to on-phone STT + F0 + Offline Gemma 1B if offline/unavailable.
    if (liveAvailableRef.current) {
      talkOn.current = false;
      cancelLiveListen();
      stopAudio();
      setState('idle');
      void geminiLive.start();
      return;
    }
    await startFallbackListen();
  }, [bn, canListenLive, geminiLive, startFallbackListen]);

  // The opening tap already said "talk": start listening once, immediately.
  // consumeVoiceAutoListen returns true only on a hidden → visible transition
  // while idle; closing re-arms it for the next open, nothing else does.
  useEffect(() => { listenRef.current = listen; }, [listen]);
  useEffect(() => {
    if (consumeVoiceAutoListen(autoListenGuard.current, visible, stateRef.current)) {
      void listenRef.current();
    }
  }, [visible]);

  const decideDraft = useCallback(async (sendIt: boolean) => {
    const d = pending?.draft;
    if (!d || decidingRef.current) return;
    decidingRef.current = true;
    setPending(null);
    setState('thinking');
    setStep(sendIt ? (bn ? 'বার্তা পাঠানোর ব্যবস্থা করছি' : 'Sending the message') : '');
    try {
      if (sendIt) await va.approve(d.id);
      else await va.discard(d.id);
      if (!alive.current) return;
      const text = sendIt
        ? (bn ? 'ঠিক আছে, বার্তাটা পাঠানোর জন্য দেওয়া হয়েছে।' : 'Done — the message has been handed over for sending.')
        : (bn ? 'ঠিক আছে, বার্তাটা পাঠানো হবে না।' : 'OK, the message will not be sent.');
      setTurns((t) => [...t, { who: 'ai', text }]);
      void say(text);
    } catch {
      if (!alive.current) return;
      setState('idle');
      setStep('');
      setNote(bn ? 'কাজটি করা গেল না। আবার চেষ্টা করুন।' : 'That did not work. Please try again.');
    } finally {
      decidingRef.current = false;
    }
  }, [bn, pending, say]);

  const end = useCallback(() => {
    talkOn.current = false;
    stopGeminiLive();
    cancelLiveListen();
    playingServerVoice.current = false;
    stopAudio();
    if (speakTimer.current) clearTimeout(speakTimer.current);
    setState('idle');
    setStep('');
    setLiveText('');
    setTyping(false);
    setNote('');
    onClose();
  }, [onClose, stopGeminiLive]);

  const switchVoice = useCallback(() => {
    const next: AssistantVoice = voice === 'female' ? 'male' : 'female';
    setVoice(next);
    void writePref(db, PREF_TALK_VOICE, next).catch(() => {});
    if (geminiLive.state === 'live' || geminiLive.state === 'connecting') {
      stopGeminiLive();
      setTimeout(() => { if (alive.current) void geminiLive.start(); }, 120);
    }
  }, [db, geminiLive, stopGeminiLive, voice]);

  const basePanel = voicePanelState(state, bn);
  const panel = geminiLive.state === 'live'
    ? { title: bn ? 'শুনছি · বলুন…' : 'Listening live…', hint: bn ? 'স্বাভাবিকভাবে সিলেটি বা বাংলায় কথা বলুন — থামাতে অর্ব বা মাইকে চাপুন' : 'Speak naturally — tap orb or mic to pause' }
    : geminiLive.state === 'connecting'
      ? { title: bn ? 'সহকারী জুড়ছে…' : 'Connecting…', hint: bn ? 'এক মুহূর্ত অপেক্ষা করুন' : 'Just a moment' }
      : micMuted && state === 'idle'
    ? { title: bn ? 'মাইক বন্ধ' : 'Mic paused', hint: bn ? 'আবার কথা বলতে গোল অর্ব বা মাইকে চাপুন' : 'Tap the orb or mic to talk again' }
    : state === 'listening' && quiet && !liveText
      ? { ...basePanel, hint: bn ? 'আওয়াজ আস্তে আসছে — একটু কাছে এনে বলুন' : 'Voice is soft — bring the phone a little closer' }
      : step && state !== 'listening' ? { ...basePanel, hint: step } : basePanel;
  const activeState = geminiLive.state === 'live' ? 'listening' : geminiLive.state === 'connecting' ? 'thinking' : state;
  const tone = activeState === 'speaking' ? N.gold : activeState === 'thinking' ? N.ocean : N.emerald;
  const chipsDisabled = state === 'thinking' || state === 'speaking' || geminiLive.state === 'connecting';
  const runPromptOrText = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    if (geminiLive.state === 'live' && geminiLive.sendText(t)) {
      setTurns((prev) => [...prev, { who: 'me', text: t }]);
      return;
    }
    talkOn.current = false;
    stopGeminiLive();
    void ask(t);
  };
  const sendTyped = () => {
    const t = draftText.trim();
    if (!t) return;
    setDraftText('');
    setTyping(false);
    runPromptOrText(t);
  };
  const micLabel = geminiLive.state === 'live' ? (bn ? 'বন্ধ করুন' : 'Mute')
    : geminiLive.state === 'connecting' ? (bn ? 'জুড়ছে…' : 'Connecting…')
      : state === 'speaking' ? (bn ? 'থামান' : 'Interrupt')
        : state === 'listening' ? (bn ? 'বন্ধ করুন' : 'Mute')
          : state === 'thinking' ? (bn ? 'ভাবছি…' : 'Thinking…')
            : micMuted ? (bn ? 'কথা বলুন' : 'Unmute') : (bn ? 'মাইক' : 'Mic');

  return (
    <Modal visible={visible} animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={end}>
      <LinearGradient colors={[N.bg1, N.bg2, N.bg3]} start={{ x: 0, y: 0 }} end={{ x: 0.3, y: 1 }} style={styles.fill}>
        <KeyboardAvoidingView
          style={[styles.fill, { paddingTop: insets.top + 10, paddingBottom: insets.bottom + 12, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Unified single-assistant top bar: status badge · voice choice · close */}
          <View style={styles.topBar}>
            <View style={styles.liveBadge}>
              <View style={[styles.liveDot, { backgroundColor: activeState === 'idle' ? N.muted : tone }]} />
              <Text style={styles.liveBadgeText} numberOfLines={1}>{bn ? 'কথা চলছে · SUMONIX AI' : 'Talking · SUMONIX AI'}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bn ? `কণ্ঠ বদলান — এখন ${voiceLabel(voice, true)}` : `Change voice — now ${voiceLabel(voice, false)}`}
              onPress={switchVoice}
              style={({ pressed }) => [styles.glassPill, pressed && styles.pressed]}
            >
              <AppIcon name={voice === 'female' ? 'face-woman-outline' : 'face-man-outline'} size={18} color={N.text} />
              <Text style={styles.glassPillText}>{voiceLabel(voice, bn)}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'কথা শেষ করুন' : 'End'} onPress={end} style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}>
              <AppIcon name="close" size={22} color={N.text} />
            </Pressable>
          </View>

          {/* the orb: tap anywhere on it to talk, pause, or interrupt */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={micLabel}
            onPress={() => void listen()}
            style={({ pressed }) => [styles.stage, pressed && { opacity: 0.9 }]}
          >
            <Orb
              state={geminiLive.state === 'live' ? 'listening' : geminiLive.state === 'connecting' ? 'thinking' : state}
              level={level}
              reduceMotion={reduceMotion}
            />
            <Text style={styles.stateTitle} accessibilityLiveRegion="polite">{panel.title}</Text>
            <Text style={[styles.stateHint, state === 'listening' && quiet && !liveText && { color: N.gold }]} numberOfLines={2}>{panel.hint}</Text>
          </Pressable>

          <ScrollView
            ref={scrollRef}
            style={styles.transcript}
            contentContainerStyle={styles.transcriptInner}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {turns.length === 0 && !liveText ? (
              <View style={[styles.bubble, styles.bubbleAi]}>
                <Text style={styles.bubbleText}>
                  {bn ? 'আসসালামু আলাইকুম সুমন ভাই। বলুন — আজকের জরুরি, কে অপেক্ষা করছে, বা কোনো কাজের কথা।' : 'Assalamu alaikum. Ask me what is urgent, who is waiting, or about any task.'}
                </Text>
              </View>
            ) : turns.map((t, i) => (
              t.who === 'me' ? (
                <LinearGradient key={i} colors={['rgba(14,58,77,0.9)', 'rgba(16,185,129,0.45)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.bubble, styles.bubbleMe]}>
                  <Text style={styles.bubbleText}>{t.text}</Text>
                </LinearGradient>
              ) : (
                <View key={i} style={[styles.bubble, styles.bubbleAi]}>
                  <Text style={styles.bubbleText}>{t.text}</Text>
                </View>
              )
            ))}

            {state === 'listening' && liveText ? (
              // his words while he is still speaking + compact 1-tap send now
              <View style={[styles.bubble, styles.bubbleMe, styles.bubbleLive]} accessibilityLiveRegion="polite">
                <Text style={styles.bubbleText}>{liveText}</Text>
                <View style={styles.liveRow}>
                  <Text style={styles.liveTag}>{bn ? 'অটো লেখা উঠছে…' : 'live typing…'}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={bn ? 'এখনই পাঠান' : 'Send now'}
                    hitSlop={8}
                    onPress={() => stopLiveListen()}
                    style={({ pressed }) => [styles.sendNowBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.sendNowText}>{bn ? 'পাঠান ✓' : 'Send ✓'}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {pending?.choices.map((c) => (
              <Pressable
                key={c.contact_id}
                accessibilityRole="button"
                accessibilityLabel={c.label}
                onPress={() => runPromptOrText(`${asked} #${c.contact_id}`)}
                style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
              >
                <AppIcon name="account-outline" size={18} color={N.emerald} />
                <Text style={styles.choiceText}>{c.label}</Text>
              </Pressable>
            ))}

            {pending?.draft ? (
              <View style={styles.draftCard}>
                <Text style={styles.draftEyebrow}>{bn ? 'পাঠানোর আগে দেখে নিন' : 'Check before sending'}</Text>
                <Text style={styles.draftTo}>{bn ? `কাকে: ${pending.draft.to}` : `To: ${pending.draft.to}`}</Text>
                <Text style={styles.bubbleText}>{pending.draft.body}</Text>
                {pending.draft.warnings.map((w, i) => (
                  <Text key={i} style={styles.draftWarn}>{w}</Text>
                ))}
                <View style={styles.draftRow}>
                  <Pressable accessibilityRole="button" onPress={() => void decideDraft(true)} style={({ pressed }) => [styles.draftSend, pressed && styles.pressed]}>
                    <AppIcon name="send" size={18} color="#04120C" />
                    <Text style={styles.draftSendText}>{bn ? 'পাঠান' : 'Send'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => void decideDraft(false)} style={({ pressed }) => [styles.draftSkip, pressed && styles.pressed]}>
                    <Text style={styles.draftSkipText}>{bn ? 'পাঠাবেন না' : 'Do not send'}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
            {(note || geminiLive.error) ? (
              <View style={styles.noteBox} accessibilityLiveRegion="polite">
                <AppIcon name="information-outline" size={18} color={N.gold} />
                <Text style={styles.noteText}>{note || geminiLive.error}</Text>
              </View>
            ) : null}
          </ScrollView>

          {typing ? (
            <View style={styles.composer}>
              <TextInput
                value={draftText}
                onChangeText={setDraftText}
                autoFocus
                placeholder={bn ? 'লিখে বলুন…' : 'Type here…'}
                placeholderTextColor={N.muted}
                returnKeyType="send"
                onSubmitEditing={sendTyped}
                accessibilityLabel={bn ? 'লিখে বলুন' : 'Type your message'}
                style={styles.composerInput}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'পাঠান' : 'Send'}
                accessibilityState={{ disabled: !draftText.trim() }}
                disabled={!draftText.trim()}
                onPress={sendTyped}
                style={({ pressed }) => [styles.composerSend, !draftText.trim() && { opacity: 0.45 }, pressed && styles.pressed]}
              >
                <AppIcon name="send" size={20} color="#04120C" />
              </Pressable>
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={styles.chipRowInner} keyboardShouldPersistTaps="handled">
              {(bn ? SUGGESTIONS_BN : SUGGESTIONS_EN).map((c) => (
                <Pressable
                  key={c}
                  accessibilityRole="button"
                  accessibilityLabel={c}
                  accessibilityState={{ disabled: chipsDisabled }}
                  disabled={chipsDisabled}
                  onPress={() => runPromptOrText(c)}
                  style={({ pressed }) => [styles.chip, chipsDisabled && { opacity: 0.45 }, pressed && styles.pressed]}
                >
                  <Text style={styles.chipText}>{c}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          {/* Uniform ChatGPT-style compact control bar: Type · Sound · Mic On/Off · End */}
          <View style={styles.controls}>
            <RoundButton
              icon="keyboard-outline"
              label={bn ? 'লিখুন' : 'Type'}
              on={typing}
              onPress={() => { if (stateRef.current === 'listening') { talkOn.current = false; setMicMuted(true); setState('idle'); cancelLiveListen(); } setTyping((v) => !v); }}
            />
            <RoundButton
              icon={speaker ? 'volume-high' : 'volume-off'}
              label={speaker ? (bn ? 'শব্দ' : 'Sound') : (bn ? 'নিঃশব্দ' : 'Muted')}
              on={speaker}
              onPress={() => { if (speaker) { playingServerVoice.current = false; stopAudio(); if (stateRef.current === 'speaking') { talkOn.current = false; setState('idle'); setStep(''); } } setSpeaker((v) => !v); }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={micLabel}
              accessibilityState={{ disabled: state === 'thinking', selected: state === 'listening' }}
              disabled={state === 'thinking'}
              onPress={() => void listen()}
              style={({ pressed }) => [styles.roundWrap, state === 'thinking' && { opacity: 0.55 }, pressed && styles.pressed]}
            >
              <View style={[
                styles.round,
                (state === 'listening' || geminiLive.state === 'live') && styles.roundLive,
                state === 'speaking' && styles.roundSpeak,
                micMuted && state === 'idle' && geminiLive.state === 'idle' && styles.roundMuted,
              ]}>
                <AppIcon
                  name={state === 'speaking' ? 'stop' : (state === 'listening' || geminiLive.state === 'live') ? 'microphone' : micMuted ? 'microphone-off' : 'microphone-outline'}
                  size={23}
                  color={(state === 'listening' || state === 'speaking' || geminiLive.state === 'live') ? '#FFFFFF' : micMuted ? N.danger : N.emeraldHi}
                />
              </View>
              <Text style={styles.roundLabel} numberOfLines={1}>{micLabel}</Text>
            </Pressable>
            <RoundButton icon="phone-hangup" label={bn ? 'শেষ' : 'End'} danger onPress={end} />
          </View>
          <Text style={styles.footNote}>
            {bn ? 'গোল অর্ব বা মাইকে চাপ দিন · বার্তা পাঠানোর আগে সবসময় দেখাবে' : 'Tap the orb or mic · Always confirms before sending'}
          </Text>
        </KeyboardAvoidingView>
      </LinearGradient>
    </Modal>
  );
}

// Nocturne tokens (sumonix-ai-app-final.html): this screen is a call-like space, so it is always the dark canvas.
const N = {
  bg1: '#060B14', bg2: '#0A1522', bg3: '#07191A',
  glass: 'rgba(17, 27, 41, 0.62)', glassDeep: 'rgba(9, 16, 28, 0.84)', border: 'rgba(148, 163, 184, 0.20)',
  text: '#F8FAFC', soft: '#CBD5E1', muted: '#94A3B8',
  emerald: '#10B981', emeraldHi: '#34D399', ocean: '#38BDF8', gold: '#F59E0B', danger: '#F87171',
} as const;

function RoundButton({ icon, label, on = false, danger = false, onPress }: {
  icon: 'keyboard-outline' | 'volume-high' | 'volume-off' | 'phone-hangup'; label: string; on?: boolean; danger?: boolean; onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.roundWrap, pressed && styles.pressed]}
    >
      <View style={[styles.round, on && styles.roundOn, danger && styles.roundDanger]}>
        <AppIcon name={icon} size={24} color={danger ? '#FFFFFF' : on ? N.emeraldHi : N.text} />
      </View>
      <Text style={styles.roundLabel} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

/** The design's orb (emerald → ocean → gold glow) with five white voice bars inside. */
function Orb({ state, level, reduceMotion }: { state: 'idle' | 'listening' | 'thinking' | 'speaking'; level: Animated.Value; reduceMotion: boolean }) {
  const [pulse] = useState(() => new Animated.Value(0));
  const [bars] = useState(() => Array.from({ length: 5 }, () => new Animated.Value(0.35)));
  const live = state === 'listening';
  const moving = state === 'speaking' || state === 'thinking';
  useEffect(() => {
    if (reduceMotion || state === 'idle') { pulse.setValue(0); return undefined; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion, state]);
  useEffect(() => {
    if (reduceMotion || !moving) { bars.forEach((b) => b.setValue(0.35)); return undefined; }
    const loops = bars.map((b, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 120),
      Animated.timing(b, { toValue: state === 'thinking' ? 0.6 : 1, duration: state === 'thinking' ? 600 : 420, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(b, { toValue: 0.3, duration: state === 'thinking' ? 600 : 420, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ])));
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [bars, moving, reduceMotion, state]);
  const ringScale = live && !reduceMotion
    ? level.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] })
    : pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  const ringOpacity = live && !reduceMotion
    ? level.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.75] })
    : pulse.interpolate({ inputRange: [0, 1], outputRange: [state === 'idle' ? 0.18 : 0.35, state === 'idle' ? 0.18 : 0.1] });
  const SHAPE = [0.55, 0.85, 1, 0.8, 0.6];
  return (
    <View style={styles.orbWrap} accessible={false} importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.orbRing, { opacity: ringOpacity, transform: [{ scale: ringScale }] }]} />
      <LinearGradient colors={['#34D399', '#0E7490', '#F59E0B']} locations={[0, 0.55, 1]} start={{ x: 0.2, y: 0.15 }} end={{ x: 0.95, y: 1 }} style={styles.orb}>
        <View style={styles.orbShine} />
        <View style={styles.bars}>
          {bars.map((b, i) => (
            <Animated.View
              key={i}
              style={[styles.bar, {
                transform: [{ scaleY: live && !reduceMotion ? level.interpolate({ inputRange: [0, 1], outputRange: [0.25, SHAPE[i] ?? 1] }) : b }],
              }]}
            />
          ))}
        </View>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pressed: { opacity: 0.75 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  liveBadge: {
    flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 14, borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.14)', borderWidth: 1, borderColor: 'rgba(16, 185, 129, 0.38)',
  },
  liveDot: { width: 9, height: 9, borderRadius: 5 },
  liveBadgeText: { color: N.emeraldHi, fontSize: 13, fontFamily: fonts.bold, flexShrink: 1 },
  glassPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: 12, borderRadius: 999,
    backgroundColor: N.glass, borderWidth: 1, borderColor: N.border,
  },
  glassPillText: { color: N.text, fontSize: 12.5, fontFamily: fonts.semibold },
  iconBtn: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: N.glass, borderWidth: 1, borderColor: N.border },
  stage: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  orbWrap: { width: 126, height: 126, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  orbRing: { position: 'absolute', width: 112, height: 112, borderRadius: 56, borderWidth: 1.5, borderColor: N.emeraldHi, backgroundColor: 'rgba(16, 185, 129, 0.10)' },
  orb: {
    width: 92, height: 92, borderRadius: 46, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
    shadowColor: N.emerald, shadowOpacity: 0.48, shadowRadius: 20, shadowOffset: { width: 0, height: 0 }, elevation: 10,
  },
  orbShine: { position: 'absolute', top: 8, left: 14, width: 42, height: 24, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.22)' },
  bars: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 32 },
  bar: { width: 4, height: 28, borderRadius: 2.5, backgroundColor: '#FFFFFF' },
  stateTitle: { color: N.text, fontSize: 19, lineHeight: 26, fontFamily: fonts.displayBold, textAlign: 'center' },
  stateHint: { color: N.soft, fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium, textAlign: 'center', marginTop: 2, maxWidth: 320 },
  transcript: { flex: 1, minHeight: 80 },
  transcriptInner: { paddingVertical: 10, gap: 9 },
  bubble: { maxWidth: '88%', paddingVertical: 10, paddingHorizontal: 13, borderRadius: 18 },
  bubbleAi: { alignSelf: 'flex-start', backgroundColor: N.glass, borderWidth: 1, borderColor: N.border, borderTopLeftRadius: 5 },
  bubbleMe: { alignSelf: 'flex-end', borderBottomRightRadius: 5, borderWidth: 1, borderColor: 'rgba(56, 189, 248, 0.34)', overflow: 'hidden' },
  bubbleLive: { backgroundColor: 'rgba(14, 58, 77, 0.55)', borderStyle: 'dashed' },
  bubbleText: { color: N.text, fontSize: 14.5, lineHeight: 22, fontFamily: fonts.regular },
  liveRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 6 },
  liveTag: { color: N.emeraldHi, fontSize: 11, fontFamily: fonts.bold },
  sendNowBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(16, 185, 129, 0.22)', borderWidth: 1, borderColor: 'rgba(52, 211, 153, 0.45)' },
  sendNowText: { color: N.emeraldHi, fontSize: 11.5, fontFamily: fonts.bold },
  choice: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, paddingHorizontal: 14, borderRadius: 14,
    backgroundColor: 'rgba(16, 185, 129, 0.12)', borderWidth: 1, borderColor: 'rgba(16, 185, 129, 0.38)',
  },
  choiceText: { color: N.text, fontSize: 14, fontFamily: fonts.semibold },
  draftCard: { alignSelf: 'stretch', padding: 14, borderRadius: 18, backgroundColor: N.glassDeep, borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.38)', gap: 4 },
  draftEyebrow: { color: N.gold, fontSize: 12, fontFamily: fonts.bold },
  draftTo: { color: N.soft, fontSize: 13, fontFamily: fonts.semibold },
  draftWarn: { color: '#FCD34D', fontSize: 13, lineHeight: 19, fontFamily: fonts.medium },
  draftRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  draftSend: { flex: 1, minHeight: 48, borderRadius: 14, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: N.emeraldHi },
  draftSendText: { color: '#04120C', fontSize: 15, fontFamily: fonts.bold },
  draftSkip: { flex: 1, minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: N.glass, borderWidth: 1, borderColor: N.border },
  draftSkipText: { color: N.text, fontSize: 15, fontFamily: fonts.semibold },
  noteBox: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 12, borderRadius: 14, backgroundColor: 'rgba(245, 158, 11, 0.12)', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.32)' },
  noteText: { flex: 1, color: '#FDE68A', fontSize: 13.5, lineHeight: 20, fontFamily: fonts.medium },
  chipRow: { flexGrow: 0, marginBottom: 10 },
  chipRowInner: { gap: 8, paddingRight: 8 },
  chip: { minHeight: 40, justifyContent: 'center', borderRadius: 999, paddingHorizontal: 14, backgroundColor: N.glass, borderWidth: 1, borderColor: N.border },
  chipText: { color: N.text, fontSize: 13, fontFamily: fonts.semibold },
  composer: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10, padding: 5, paddingLeft: 14, borderRadius: 20,
    backgroundColor: N.glass, borderWidth: 1, borderColor: N.border,
  },
  composerInput: { flex: 1, minWidth: 0, minHeight: 44, color: N.text, fontSize: 15.5, fontFamily: fonts.regular },
  composerSend: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: N.emeraldHi },
  controls: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingVertical: 10, paddingHorizontal: 12,
    borderRadius: 24, backgroundColor: N.glassDeep, borderWidth: 1, borderColor: N.border,
  },
  roundWrap: { alignItems: 'center', gap: 5, minWidth: 64 },
  round: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: N.glass, borderWidth: 1, borderColor: N.border },
  roundOn: { backgroundColor: 'rgba(16, 185, 129, 0.16)', borderColor: 'rgba(16, 185, 129, 0.45)' },
  roundLive: { backgroundColor: '#10B981', borderColor: '#34D399' },
  roundSpeak: { backgroundColor: '#D97706', borderColor: '#FBBF24' },
  roundMuted: { backgroundColor: 'rgba(248, 113, 113, 0.14)', borderColor: 'rgba(248, 113, 113, 0.42)' },
  roundDanger: { backgroundColor: '#DC2626', borderColor: '#DC2626' },
  roundLabel: { color: N.soft, fontSize: 11.5, fontFamily: fonts.semibold },
  footNote: { color: N.muted, textAlign: 'center', fontSize: 11.5, lineHeight: 17, marginTop: 8, fontFamily: fonts.regular },
});
