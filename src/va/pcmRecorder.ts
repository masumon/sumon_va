/**
 * A voice note from the app's own microphone (the same 16 kHz PCM mic Gemini Live uses), saved as a WAV file.
 * No extra native library: the PCM pieces are joined and given a 44-byte WAV header.
 */
import { PermissionsAndroid, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { onPcmChunk, startPcmDuplex, stopPcmDuplex } from '../../modules/va-bridge';
import { toBase64 } from './pc';

export const PCM_RATE = 16_000;
const BYTES_PER_SEC = PCM_RATE * 2;  // mono, 16-bit

/** The 44-byte header of a mono 16-bit PCM WAV file (pure, tested). */
export function wavHeader(dataLen: number, rate = PCM_RATE): Uint8Array {
  const b = new ArrayBuffer(44);
  const v = new DataView(b);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataLen, true);
  return new Uint8Array(b);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export type PcmRecording = { stop: (keep: boolean) => Promise<string | null>; seconds: () => number };

/** Starts the microphone; `stop(true)` returns the WAV file's uri, `stop(false)` throws the sound away. */
export async function startPcmRecording(onTick?: (sec: number) => void): Promise<PcmRecording | null> {
  if (Platform.OS === 'android') {
    const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    if (ok !== PermissionsAndroid.RESULTS.GRANTED) return null;
  }
  const parts: Uint8Array[] = [];
  let bytes = 0;
  const unsub = onPcmChunk((b64) => {
    const p = fromBase64(b64);
    parts.push(p);
    bytes += p.length;
    onTick?.(bytes / BYTES_PER_SEC);
  });
  if (!startPcmDuplex()) { unsub(); return null; }
  let done = false;
  return {
    seconds: () => bytes / BYTES_PER_SEC,
    stop: async (keep) => {
      if (done) return null;
      done = true;
      stopPcmDuplex();
      unsub();
      if (!keep || bytes < BYTES_PER_SEC / 4) return null;  // under a quarter second = nothing said
      const all = new Uint8Array(44 + bytes);
      all.set(wavHeader(bytes), 0);
      let at = 44;
      for (const p of parts) { all.set(p, at); at += p.length; }
      const uri = `${FileSystem.cacheDirectory}pc-voice-${Date.now()}.wav`;
      await FileSystem.writeAsStringAsync(uri, toBase64(all.buffer), { encoding: FileSystem.EncodingType.Base64 });
      return uri;
    },
  };
}
