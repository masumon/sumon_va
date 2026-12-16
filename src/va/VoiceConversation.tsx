import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText as Text, AppTextInput as TextInput } from '../ui/AppText';
import { AppIcon } from '../ui/AppIcon';
import { useAppPreferences } from '../app/AppPreferences';
import { va, VaError, type F0Result } from './api';
import { useSQLiteContext } from 'expo-sqlite';
import { isReachError, localAnswer } from './localLlm/draft';
import { consumeVoiceAutoListen, createVoiceAutoListenGuard, voiceListenHint, voiceListenPill, voicePanelState } from './voiceSession';
import { speakBriefing, startVoiceInput, stopAudio } from '../../modules/va-bridge';

/**
 * "কথা বলুন" — a call-like conversation with the assistant, inside the app.
 *
 * Honest wiring (no fake live call): tapping "কথা বলুন" opens this screen AND starts
 * listening once, by itself — no second mic tap for the first turn (voiceSession.ts
 * guard: exactly once per open, never again until the screen is closed and reopened).
 * Every later turn is push-to-talk. Listening opens the phone's own speech recogniser
 * (startVoiceInput, bn-BD); the recognised words go to the same assistant command the
 * সহকারী screen uses (va.f0Command); the answer is shown as text and, when the speaker
 * is on, read aloud with the phone's voice (speakBriefing). Nothing listens before the
 * opening tap or after closing, and a message the assistant prepares is only sent
 * after the owner taps পাঠান here.
 */
type Turn = { who: 'me' | 'ai'; text: string };
type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

const SUGGESTIONS_BN = ['আজকের জরুরি কী?', 'কে অপেক্ষা করছে?', 'আমার কাজগুলো বলো', 'একটা বার্তা পাঠাতে সাহায্য করো'];
const SUGGESTIONS_EN = ['What is urgent today?', 'Who is waiting?', 'Tell me my tasks', 'Help me send a message'];

export function VoiceConversationModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { language, reduceMotion, design } = useAppPreferences();
  const bn = language === 'bn';
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<VoiceState>('idle');
  const [speaker, setSpeaker] = useState(true);
  const [typing, setTyping] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<F0Result | null>(null);
  const [asked, setAsked] = useState('');
  const [note, setNote] = useState('');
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

  useEffect(() => {
    alive.current = visible;
    if (!visible) {
      stopAudio();
      if (speakTimer.current) clearTimeout(speakTimer.current);
    }
    return () => { alive.current = false; };
  }, [visible]);

  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: !reduceMotion }), 60);
    return () => clearTimeout(t);
  }, [turns, pending, reduceMotion]);

  const say = useCallback((text: string) => {
    if (!speaker || !text.trim()) { setState('idle'); return; }
    setState('speaking');
    void speakBriefing(text.trim().slice(0, 600), false).then((ok) => {
      if (!alive.current) return;
      if (!ok) { setState('idle'); return; }
      // speakBriefing resolves when the voice starts, not when it ends, so the
      // "বলছি" state is held for roughly as long as the words take to say.
      if (speakTimer.current) clearTimeout(speakTimer.current);
      speakTimer.current = setTimeout(() => { if (alive.current) setState('idle'); }, Math.min(30000, Math.max(2200, text.length * 85)));
    });
  }, [speaker]);

  const ask = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || askingRef.current) return;
    askingRef.current = true;
    setNote('');
    setPending(null);
    setAsked(text);
    setTurns((t) => [...t, { who: 'me', text }]);
    setState('thinking');
    try {
      const r = await va.f0Command(text);
      if (!alive.current) return;
      const lines = [r.answer, ...r.items.map((it) => (it.subtitle ? `${it.title} — ${it.subtitle}` : it.title))].filter(Boolean);
      if (r.sent && (r.sent.status === 'failed' || r.sent.status === 'skipped')) {
        lines.push(bn ? 'বার্তাটা পাঠানো যায়নি। বার্তার বাক্সে দেখে নিন।' : 'The message could not be sent. Please check your messages.');
      }
      const answer = lines.join('\n');
      if (answer) setTurns((t) => [...t, { who: 'ai', text: answer }]);
      if (r.draft || r.choices.length > 0) setPending(r);
      say(r.draft ? (bn ? `বার্তা তৈরি। ${r.draft.to}-কে পাঠানোর আগে দেখে নিন।` : 'The message is ready. Please check it before sending.') : answer);
      if (!answer && !r.draft && r.choices.length === 0) {
        const fallback = bn ? 'বুঝেছি। আরেকবার একটু অন্যভাবে বলুন তো।' : 'I see. Please say it another way.';
        setTurns((t) => [...t, { who: 'ai', text: fallback }]);
        say(fallback);
      }
    } catch (err) {
      if (!alive.current) return;
      // One fails, the other catches it: no internet / slow → the phone's own assistant answers (if installed and on).
      if (isReachError(err)) {
        const local = await localAnswer(db, text).catch(() => null);
        if (!alive.current) return;
        if (local) {
          setTurns((t) => [...t, { who: 'ai', text: (bn ? '📴 ইন্টারনেট ছাড়া ফোনের সহকারী বলছে: ' : '📴 Offline answer: ') + local }]);
          say(local);
          return;
        }
      }
      setState('idle');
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
        setNote(bn ? `উত্তর পাওয়া যায়নি${msg && /[\u0980-\u09FF]/.test(msg) ? `: ${msg.slice(0, 80)}` : '। আবার চেষ্টা করুন।'}` : 'No answer. Please try again.');
      }
    } finally {
      askingRef.current = false;
    }
  }, [bn, say, db]);

  const listen = useCallback(async () => {
    if (state === 'listening' || state === 'thinking') return;
    if (state === 'speaking') {
      // Interrupt: stop both audio playback and any active text-to-speech.
      stopAudio();
      if (speakTimer.current) clearTimeout(speakTimer.current);
      setState('idle');
      return;
    }
    setNote('');
    setState('listening');
    const v = await startVoiceInput(bn ? 'bn-BD' : 'en-US');
    if (!alive.current) return;
    if (v.ok && v.text?.trim()) {
      void ask(v.text);
    } else {
      setState('idle');
      setNote(bn ? 'কথা শোনা যায়নি। আবার মাইকে চাপ দিয়ে বলুন, অথবা লিখে বলুন।' : 'I could not hear that. Tap the mic and speak again, or type instead.');
    }
  }, [ask, bn, state]);

  // The opening tap already said "talk": start listening once, immediately.
  // consumeVoiceAutoListen returns true only on a hidden → visible transition
  // while idle; closing re-arms it for the next open, nothing else does.
  const listenRef = useRef(listen);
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
    try {
      if (sendIt) await va.approve(d.id);
      else await va.discard(d.id);
      if (!alive.current) return;
      const text = sendIt
        ? (bn ? 'ঠিক আছে, বার্তাটা পাঠানোর জন্য দেওয়া হয়েছে।' : 'Done — the message has been handed over for sending.')
        : (bn ? 'ঠিক আছে, বার্তাটা পাঠানো হবে না।' : 'OK, the message will not be sent.');
      setTurns((t) => [...t, { who: 'ai', text }]);
      say(text);
    } catch {
      if (!alive.current) return;
      setState('idle');
      setNote(bn ? 'কাজটি করা গেল না। আবার চেষ্টা করুন।' : 'That did not work. Please try again.');
    } finally {
      decidingRef.current = false;
    }
  }, [bn, pending, say]);

  const end = useCallback(() => {
    stopAudio();
    if (speakTimer.current) clearTimeout(speakTimer.current);
    setState('idle');
    setTyping(false);
    setNote('');
    onClose();
  }, [onClose]);

  const panel = voicePanelState(state, bn);
  const panelIcon = state === 'listening' ? 'ear-hearing' : state === 'thinking' ? 'brain' : state === 'speaking' ? 'volume-high' : 'microphone-outline';

  return (
    <Modal visible={visible} animationType={reduceMotion ? 'none' : 'slide'} statusBarTranslucent onRequestClose={end}>
      <LinearGradient colors={['#07503C', '#04271E']} start={{ x: 0, y: 0 }} end={{ x: 0.4, y: 1 }} style={styles.fill}>
        <KeyboardAvoidingView
          style={[styles.fill, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16, paddingLeft: insets.left + 18, paddingRight: insets.right + 18 }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.top}>
            <View style={styles.pill}>
              <Text style={styles.pillText}>{voiceListenPill(bn)}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'কথা শেষ করুন' : 'End'} onPress={end} style={({ pressed }) => [styles.closeTile, pressed && styles.pressed]}>
              <AppIcon name="close" size={23} color="#FFFFFF" />
            </Pressable>
          </View>

          <Orb active={state === 'listening' || state === 'speaking'} reduceMotion={reduceMotion} lime={design.lime} limeInk={design.limeInk} icon={panelIcon} />
          <Text style={styles.name}>{bn ? 'সুমন সহকারী' : 'Sumon Assistant'}</Text>
          {/* অবস্থা এক নজরে: বড় করে শুনছি/ভাবছি/বলছি, নিচে এখন কী করতে হবে। */}
          <View style={[styles.stateBanner, state !== 'idle' && styles.stateBannerActive]} accessibilityLiveRegion="polite">
            <View style={[styles.stateDot, { backgroundColor: state === 'idle' ? 'rgba(255,255,255,0.45)' : design.lime }]} />
            <Text style={styles.stateTitle}>{panel.title}</Text>
            <Text style={styles.stateHint}>{panel.hint}</Text>
          </View>
          <Waveform active={state !== 'idle'} reduceMotion={reduceMotion} lime={design.lime} />

          <ScrollView
            ref={scrollRef}
            style={styles.transcript}
            contentContainerStyle={{ paddingVertical: 8 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {turns.length === 0 ? (
              <View style={[styles.bubble, styles.bubbleAi]}>
                <Text style={styles.bubbleWho}>{bn ? 'সহকারী' : 'Assistant'}</Text>
                <Text style={styles.bubbleTextAi}>
                  {bn
                    ? 'আসসালামু আলাইকুম। বলুন — আজকের জরুরি, কে অপেক্ষা করছে, বা আপনার কাজের কথা জিজ্ঞেস করুন।'
                    : 'Assalamu alaikum. Please speak — ask about what is urgent, who is waiting, or your tasks.'}
                </Text>
              </View>
            ) : turns.map((t, i) => (
              <View key={i} style={[styles.bubble, t.who === 'me' ? styles.bubbleMe : styles.bubbleAi]}>
                <Text style={[styles.bubbleWho, t.who === 'me' && { color: design.limeInk }]}>{t.who === 'me' ? (bn ? 'আপনি' : 'You') : (bn ? 'সহকারী' : 'Assistant')}</Text>
                <Text style={t.who === 'me' ? [styles.bubbleTextMe, { color: design.limeInk }] : styles.bubbleTextAi}>{t.text}</Text>
              </View>
            ))}

            {pending?.choices.map((c) => (
              <Pressable
                key={c.contact_id}
                accessibilityRole="button"
                accessibilityLabel={c.label}
                onPress={() => void ask(`${asked} #${c.contact_id}`)}
                style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
              >
                <Text style={styles.choiceText}>{c.label}</Text>
              </Pressable>
            ))}

            {pending?.draft ? (
              <View style={[styles.bubble, styles.bubbleAi, styles.draftBox]}>
                <Text style={styles.bubbleWho}>{bn ? 'পাঠানোর আগে দেখে নিন' : 'Check before sending'}</Text>
                <Text style={styles.bubbleTextAi}>{bn ? `কাকে: ${pending.draft.to}` : `To: ${pending.draft.to}`}</Text>
                <Text style={[styles.bubbleTextAi, { marginTop: 4 }]}>{pending.draft.body}</Text>
                {pending.draft.warnings.map((w, i) => (
                  <Text key={i} style={[styles.bubbleTextAi, { marginTop: 4, color: '#F2D98C' }]}>{w}</Text>
                ))}
                <View style={styles.draftRow}>
                  <Pressable accessibilityRole="button" onPress={() => void decideDraft(true)} style={({ pressed }) => [styles.draftSend, { backgroundColor: design.lime }, pressed && styles.pressed]}>
                    <Text style={[styles.draftSendText, { color: design.limeInk }]}>{bn ? 'পাঠান' : 'Send'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => void decideDraft(false)} style={({ pressed }) => [styles.draftSkip, pressed && styles.pressed]}>
                    <Text style={styles.draftSkipText}>{bn ? 'পাঠাবেন না' : 'Do not send'}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
            {note ? <Text accessibilityLiveRegion="polite" style={styles.note}>{note}</Text> : null}
          </ScrollView>

          <View style={styles.chips}>
            {(bn ? SUGGESTIONS_BN : SUGGESTIONS_EN).map((c) => {
              const chipsDisabled = state === 'thinking' || state === 'listening';
              return (
              <Pressable
                key={c}
                accessibilityRole="button"
                accessibilityLabel={c}
                accessibilityState={{ disabled: chipsDisabled }}
                disabled={chipsDisabled}
                onPress={() => void ask(c)}
                style={({ pressed }) => [styles.chip, chipsDisabled && { opacity: 0.5 }, pressed && styles.pressed]}
              >
                <Text style={styles.chipText}>{c}</Text>
              </Pressable>
              );
            })}
          </View>

          {typing ? (
            <View style={styles.typingRow}>
              <TextInput
                value={draftText}
                onChangeText={setDraftText}
                autoFocus
                placeholder={bn ? 'এখানে লিখুন…' : 'Type here…'}
                placeholderTextColor="#CFE5D8"
                returnKeyType="send"
                onSubmitEditing={() => { const t = draftText.trim(); if (t) { setDraftText(''); setTyping(false); void ask(t); } }}
                accessibilityLabel={bn ? 'লিখে বলুন' : 'Type your message'}
                style={styles.typingInput}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={bn ? 'পাঠান' : 'Send'}
                accessibilityState={{ disabled: !draftText.trim() }}
                disabled={!draftText.trim()}
                onPress={() => { const t = draftText.trim(); if (t) { setDraftText(''); setTyping(false); void ask(t); } }}
                style={({ pressed }) => [styles.typingSend, { backgroundColor: design.lime }, !draftText.trim() && { opacity: 0.5 }, pressed && styles.pressed]}
              >
                <AppIcon name="send" size={20} color={design.limeInk} />
              </Pressable>
            </View>
          ) : null}

          <View style={styles.controls}>
            <ControlButton
              icon={state === 'speaking' ? 'stop' : 'microphone'}
              label={state === 'speaking' ? (bn ? 'থামান' : 'Stop') : state === 'listening' ? (bn ? 'শুনছি…' : 'Listening') : state === 'thinking' ? (bn ? 'ভাবছি…' : 'Thinking') : (bn ? 'চাপুন, তারপর বলুন' : 'Tap, then speak')}
              big
              on={state === 'idle' || state === 'listening'}
              // While thinking or listening the mic does nothing (listen() returns
              // early) — show it as unavailable instead of a live-looking dead button.
              disabled={state === 'thinking' || state === 'listening'}
              lime={design.lime}
              limeInk={design.limeInk}
              onPress={() => void listen()}
            />
            <ControlButton
              icon={speaker ? 'volume-high' : 'volume-off'}
              label={speaker ? (bn ? 'শব্দ' : 'Sound') : (bn ? 'নিঃশব্দ' : 'Muted')}
              on={speaker}
              lime={design.lime}
              limeInk={design.limeInk}
              onPress={() => { if (speaker) stopAudio(); setSpeaker((v) => !v); }}
            />
            <ControlButton
              icon="keyboard-outline"
              label={bn ? 'লিখে বলুন' : 'Type'}
              on={typing}
              lime={design.lime}
              limeInk={design.limeInk}
              onPress={() => setTyping((v) => !v)}
            />
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'শেষ করুন' : 'End'} onPress={end} style={({ pressed }) => [styles.control, styles.controlEnd, pressed && styles.pressed]}>
              <AppIcon name="phone-hangup" size={25} color="#FFFFFF" />
              <Text style={styles.controlText}>{bn ? 'শেষ করুন' : 'End'}</Text>
            </Pressable>
          </View>
          <Text style={styles.footNote}>
            {voiceListenHint(bn)}
          </Text>
        </KeyboardAvoidingView>
      </LinearGradient>
    </Modal>
  );
}

function ControlButton({ icon, label, on, big = false, disabled = false, lime, limeInk, onPress }: {
  icon: 'microphone' | 'stop' | 'volume-high' | 'volume-off' | 'keyboard-outline';
  label: string; on: boolean; big?: boolean; disabled?: boolean; lime: string; limeInk: string; onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.control, big && styles.controlBig, on && { backgroundColor: lime, borderColor: lime }, disabled && { opacity: 0.55 }, pressed && styles.pressed]}
    >
      <AppIcon name={icon} size={big ? 34 : 25} color={on ? limeInk : '#FFFFFF'} />
      <Text numberOfLines={2} style={[styles.controlText, big && styles.controlTextBig, on && { color: limeInk }]}>{label}</Text>
    </Pressable>
  );
}

function Orb({ active, reduceMotion, lime, limeInk, icon }: { active: boolean; reduceMotion: boolean; lime: string; limeInk: string; icon: 'ear-hearing' | 'brain' | 'volume-high' | 'microphone-outline' }) {
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active || reduceMotion) { pulse.setValue(0); return undefined; }
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1600, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [active, pulse, reduceMotion]);
  const ring = (offset: number) => ({
    opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.85, 0] }),
    transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.86 + offset, 1.14 + offset] }) }],
  });
  return (
    <View style={styles.orbWrap} accessible={false} importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.ring, ring(0)]} />
      <Animated.View style={[styles.ring, styles.ringInner, ring(-0.08)]} />
      <View style={[styles.orb, { backgroundColor: lime }]}>
        <AppIcon name={icon} size={52} color={limeInk} />
      </View>
    </View>
  );
}

function Waveform({ active, reduceMotion, lime }: { active: boolean; reduceMotion: boolean; lime: string }) {
  const [bars] = useState(() => Array.from({ length: 28 }, () => new Animated.Value(0.3)));
  useEffect(() => {
    if (!active || reduceMotion) {
      bars.forEach((b) => b.setValue(0.3));
      return undefined;
    }
    const loops = bars.map((b, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 45),
          Animated.timing(b, { toValue: 1, duration: 450, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(b, { toValue: 0.22, duration: 450, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [active, bars, reduceMotion]);
  return (
    <View style={styles.wave} accessible={false} importantForAccessibility="no-hide-descendants">
      {bars.map((b, i) => (
        <Animated.View key={i} style={[styles.waveBar, { backgroundColor: lime, opacity: active ? 1 : 0.45, transform: [{ scaleY: b }] }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  pill: { flex: 1, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 12 },
  pillText: { color: '#DFF2E4', fontSize: 12.5, fontWeight: '700' },
  closeTile: { width: 48, height: 48, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.13)', alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.72 },
  orbWrap: { width: 154, height: 154, marginTop: 18, marginBottom: 8, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  ring: { position: 'absolute', width: 154, height: 154, borderRadius: 77, borderWidth: 2, borderColor: 'rgba(200,241,105,0.35)' },
  ringInner: { width: 122, height: 122, borderRadius: 61, borderColor: 'rgba(200,241,105,0.22)' },
  orb: {
    width: 112, height: 112, borderRadius: 56, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000000', shadowOpacity: 0.32, shadowRadius: 22, shadowOffset: { width: 0, height: 12 }, elevation: 10,
  },
  name: { color: '#FFFFFF', textAlign: 'center', fontSize: 24, fontWeight: '800' },
  stateBanner: {
    alignSelf: 'center', flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center',
    gap: 8, marginTop: 10, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.10)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', maxWidth: '100%',
  },
  stateBannerActive: { backgroundColor: 'rgba(200,241,105,0.16)', borderColor: 'rgba(200,241,105,0.45)' },
  stateDot: { width: 10, height: 10, borderRadius: 5 },
  stateTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  stateHint: { color: '#D7ECDD', fontSize: 13.5, fontWeight: '600' },
  wave: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginVertical: 6 },
  waveBar: { width: 5, height: 36, borderRadius: 3 },
  transcript: { flex: 1, minHeight: 92 },
  bubble: { maxWidth: '86%', paddingVertical: 12, paddingHorizontal: 14, borderRadius: 22, marginVertical: 4 },
  bubbleMe: { backgroundColor: '#C8F169', alignSelf: 'flex-end', borderBottomRightRadius: 7 },
  bubbleAi: { backgroundColor: 'rgba(255,255,255,0.13)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', alignSelf: 'flex-start', borderBottomLeftRadius: 7 },
  bubbleWho: { color: '#FFFFFF', opacity: 0.72, fontSize: 11.5, fontWeight: '800', marginBottom: 3 },
  bubbleTextAi: { color: '#FFFFFF', fontSize: 15.5, lineHeight: 24 },
  bubbleTextMe: { fontSize: 15.5, lineHeight: 24 },
  choice: { alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center', borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', paddingHorizontal: 16, marginVertical: 4 },
  choiceText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '700' },
  draftBox: { maxWidth: '100%', alignSelf: 'stretch' },
  draftRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  draftSend: { flex: 1, minHeight: 52, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  draftSendText: { fontSize: 15.5, fontWeight: '800' },
  draftSkip: { flex: 1, minHeight: 52, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  draftSkipText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '800' },
  note: { color: '#F2D98C', fontSize: 14, lineHeight: 21, marginVertical: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { minHeight: 48, justifyContent: 'center', borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.13)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 15, maxWidth: '100%', flexShrink: 1 },
  chipText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700', textAlign: 'center' },
  typingRow: { flexDirection: 'row', gap: 8, marginBottom: 12, alignItems: 'center' },
  typingInput: { flex: 1, minWidth: 0, minHeight: 54, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.13)', color: '#FFFFFF', paddingHorizontal: 17, fontSize: 16 },
  typingSend: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  controls: { flexDirection: 'row', gap: 10 },
  control: {
    flex: 1, minHeight: 76, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 9, paddingHorizontal: 4,
  },
  // The mic is the one main action on this screen: wider and taller than the others.
  controlBig: { flex: 1.8, minHeight: 92 },
  controlTextBig: { fontSize: 15, lineHeight: 20 },
  controlEnd: { backgroundColor: '#E5484D', borderColor: '#E5484D' },
  controlText: { color: '#FFFFFF', fontSize: 12.5, lineHeight: 16, fontWeight: '800', textAlign: 'center' },
  footNote: { color: '#CFE5D8', textAlign: 'center', fontSize: 12.5, lineHeight: 19, marginTop: 10 },
});
