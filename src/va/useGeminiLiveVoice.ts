import { useCallback, useEffect, useRef, useState } from 'react';
import { onPcmChunk, playPcmChunk, startPcmDuplex, stopPcmDuplex, stopPcmPlayback } from '../../modules/va-bridge';
import { SERVER } from './config';

export type GeminiLiveState = 'idle' | 'connecting' | 'live' | 'error';

/**
 * GAP-06: Optional full-duplex real-time voice hook for Gemini 4 Live.
 *
 * Uses a short-lived, single-use server ticket (`lvt_...`) requested through the native bridge,
 * so the long-lived device token never enters JavaScript.
 * Streams 16 kHz PCM mic audio from `PcmDuplex.kt`, plays 24 kHz PCM responses immediately,
 * and handles barge-in interruption cleanly. Existing `LiveVoice.kt` + Edge-TTS remains fallback.
 */
export function useGeminiLiveVoice({
  getTicket,
  voice = 'Aoede',
  onUserText,
  onAiText,
  onTurnComplete,
}: {
  getTicket: () => Promise<string | null>;
  voice?: string;
  onUserText?: (text: string) => void;
  onAiText?: (text: string) => void;
  onTurnComplete?: () => void;
}) {
  const [state, setState] = useState<GeminiLiveState>('idle');
  const [error, setError] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    unsubRef.current?.();
    unsubRef.current = null;
    stopPcmPlayback();
    stopPcmDuplex();
    try { wsRef.current?.send(JSON.stringify({ type: 'stop' })); } catch { /* ignore */ }
    try { wsRef.current?.close(); } catch { /* ignore */ }
    wsRef.current = null;
    setState('idle');
  }, []);

  const start = useCallback(async (): Promise<boolean> => {
    stop();
    setError('');
    setState('connecting');
    const ticket = await getTicket().catch(() => null);
    if (!ticket) {
      setError('লাইভ ভয়েসের অনুমতি টিকিট পাওয়া যায়নি — সাধারণ ভয়েস চালু থাকছে।');
      setState('error');
      return false;
    }
    const wsBase = SERVER.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const url = `${wsBase}/api/v1/admin/wa/live-voice/ws?token=${encodeURIComponent(ticket)}&voice=${encodeURIComponent(voice)}`;
    try {
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data || '{}')) as { type?: string; data?: string; text?: string; message?: string };
          if (msg.type === 'ready') {
            const started = startPcmDuplex();
            if (!started) {
              setError('মাইক্রোফোন অডিও স্ট্রিম চালু করা যায়নি।');
              setState('error');
              stop();
              return;
            }
            unsubRef.current = onPcmChunk((b64) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'audio', data: b64 }));
              }
            });
            setState('live');
          } else if (msg.type === 'audio' && msg.data) {
            playPcmChunk(msg.data);
          } else if (msg.type === 'interrupted') {
            stopPcmPlayback();
            onTurnComplete?.();
          } else if (msg.type === 'user_text' && msg.text) {
            onUserText?.(msg.text);
          } else if (msg.type === 'ai_text' && msg.text) {
            onAiText?.(msg.text);
          } else if (msg.type === 'turn_complete') {
            onTurnComplete?.();
          } else if (msg.type === 'error') {
            setError(msg.message || 'লাইভ ভয়েস এখন পাওয়া যাচ্ছে না।');
            setState('error');
            stop();
          }
        } catch { /* ignore malformed frames */ }
      };

      ws.onerror = () => {
        setError('লাইভ ভয়েস সংযোগ হয়নি — সাধারণ ভয়েস ব্যবহার করুন।');
        setState('error');
        stop();
      };

      ws.onclose = () => {
        unsubRef.current?.();
        unsubRef.current = null;
        stopPcmPlayback();
        stopPcmDuplex();
        setState((prev) => (prev === 'error' ? 'error' : 'idle'));
      };
      return true;
    } catch {
      setError('লাইভ ভয়েস চালু করা যায়নি।');
      setState('error');
      stop();
      return false;
    }
  }, [getTicket, onAiText, onTurnComplete, onUserText, stop, voice]);

  const interrupt = useCallback(() => {
    stopPcmPlayback();
  }, []);

  useEffect(() => stop, [stop]);

  return { state, error, start, stop, interrupt };
}
