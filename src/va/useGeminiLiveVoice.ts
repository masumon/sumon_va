import { useCallback, useEffect, useRef, useState } from 'react';
import { onPcmChunk, playPcmChunk, startPcmDuplex, stopPcmDuplex, stopPcmPlayback } from '../../modules/va-bridge';
import type { F0Result } from './api';
import { SERVER } from './config';

export type GeminiLiveState = 'idle' | 'connecting' | 'live' | 'error';

/**
 * Unified SUMONIX AI Real-Time Duplex Voice Hook.
 *
 * Uses a short-lived, single-use server ticket (`lvt_...`) requested through the native bridge,
 * streams 16 kHz PCM mic audio from `PcmDuplex.kt`, plays 24 kHz PCM responses immediately,
 * receives real F0 action results (`draft` / `choices` / `items`) from the backend tool bridge,
 * and triggers `onFallback` seamlessly if offline or unconfigured so the user never sees two
 * separate voice systems.
 */
export function useGeminiLiveVoice({
  getTicket,
  voice = 'Aoede',
  onUserText,
  onAiText,
  onTurnComplete,
  onF0Result,
  onFallback,
}: {
  getTicket: () => Promise<string | null>;
  voice?: string;
  onUserText?: (text: string) => void;
  onAiText?: (text: string) => void;
  onTurnComplete?: () => void;
  onF0Result?: (asked: string, result: F0Result) => void;
  onFallback?: () => void;
}) {
  const [state, setState] = useState<GeminiLiveState>('idle');
  const [error, setError] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const becameLiveRef = useRef(false);
  const runRef = useRef(0);
  const cbRef = useRef({ onUserText, onAiText, onTurnComplete, onF0Result, onFallback });
  useEffect(() => {
    cbRef.current = { onUserText, onAiText, onTurnComplete, onF0Result, onFallback };
  }, [onAiText, onF0Result, onFallback, onTurnComplete, onUserText]);

  const stop = useCallback(() => {
    runRef.current += 1;
    unsubRef.current?.();
    unsubRef.current = null;
    stopPcmPlayback();
    stopPcmDuplex();
    const old = wsRef.current;
    wsRef.current = null;
    if (old) {
      // Detach first: a late close/error from this old socket must never tear down the next session.
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try { old.send(JSON.stringify({ type: 'stop' })); } catch { /* ignore */ }
      try { old.close(); } catch { /* ignore */ }
    }
    setState('idle');
  }, []);

  const start = useCallback(async (): Promise<boolean> => {
    stop();
    setError('');
    becameLiveRef.current = false;
    setState('connecting');
    const myRun = ++runRef.current;
    const ticket = await getTicket().catch(() => null);
    if (myRun !== runRef.current) return false; // stopped or restarted while waiting
    if (!ticket) {
      setState('idle');
      cbRef.current.onFallback?.();
      return false;
    }
    const wsBase = SERVER.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const url = `${wsBase}/api/v1/admin/wa/live-voice/ws?token=${encodeURIComponent(ticket)}&voice=${encodeURIComponent(voice)}`;
    try {
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        if (wsRef.current !== ws) return; // a newer session took over
        try {
          const msg = JSON.parse(String(ev.data || '{}')) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
            asked?: string;
            result?: F0Result;
          };
          if (msg.type === 'ready') {
            const started = startPcmDuplex();
            if (!started) {
              stop();
              cbRef.current.onFallback?.();
              return;
            }
            becameLiveRef.current = true;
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
            cbRef.current.onTurnComplete?.();
          } else if (msg.type === 'user_text' && msg.text) {
            cbRef.current.onUserText?.(msg.text);
          } else if (msg.type === 'ai_text' && msg.text) {
            cbRef.current.onAiText?.(msg.text);
          } else if (msg.type === 'f0_result' && msg.result) {
            cbRef.current.onF0Result?.(msg.asked || '', msg.result);
          } else if (msg.type === 'turn_complete') {
            cbRef.current.onTurnComplete?.();
          } else if (msg.type === 'error') {
            const wasLive = becameLiveRef.current;
            stop();
            if (!wasLive) cbRef.current.onFallback?.();
            else setError(msg.message || '');
          }
        } catch { /* ignore malformed frames */ }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws) return;
        const wasLive = becameLiveRef.current;
        stop();
        if (!wasLive) cbRef.current.onFallback?.();
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        unsubRef.current?.();
        unsubRef.current = null;
        stopPcmPlayback();
        stopPcmDuplex();
        setState('idle');
        // Closed before it ever became live (ticket refused, server busy): use the phone's own voice instead of going silent.
        if (!becameLiveRef.current) cbRef.current.onFallback?.();
      };
      return true;
    } catch {
      stop();
      cbRef.current.onFallback?.();
      return false;
    }
  }, [getTicket, stop, voice]);

  const sendText = useCallback((text: string): boolean => {
    const clean = text.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return false;
    try {
      wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
      return true;
    } catch {
      return false;
    }
  }, []);

  const interrupt = useCallback(() => {
    stopPcmPlayback();
  }, []);

  useEffect(() => stop, [stop]);

  return { state, error, start, stop, sendText, interrupt };
}
