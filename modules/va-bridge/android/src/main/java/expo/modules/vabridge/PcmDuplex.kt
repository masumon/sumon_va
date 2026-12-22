package expo.modules.vabridge

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * GAP-06: Lightweight full-duplex PCM audio bridge for optional Gemini 4 Live voice.
 *
 * - Captures raw PCM 16-bit LE mono @ 16 kHz (`AudioRecord`) and emits base64 frames
 *   (~100 ms each) via [onChunk] while running.
 * - Plays incoming raw PCM 16-bit LE mono @ 24 kHz (`AudioTrack`) immediately via [playChunk].
 * - Supports instant barge-in interruption via [stopPlayback].
 *
 * Completely independent from `LiveVoice.kt` so existing SpeechRecognizer + Edge-TTS voice
 * stays 100% intact as the safe fallback.
 */
class PcmDuplex(
  private val onChunk: (String) -> Unit,
) {
  private val running = AtomicBoolean(false)
  private var recorder: AudioRecord? = null
  private var recordThread: Thread? = null
  private var track: AudioTrack? = null
  private var aec: AcousticEchoCanceler? = null
  private var ns: NoiseSuppressor? = null
  private val trackLock = Any()

  private val inRate = 16000
  private val outRate = 24000

  @SuppressLint("MissingPermission")
  fun start(): Boolean {
    if (running.get()) return true
    val minBuf = AudioRecord.getMinBufferSize(
      inRate,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    if (minBuf <= 0) return false
    val frameBytes = inRate / 10 * 2 // 100 ms @ 16 kHz, 16-bit mono = 3200 bytes
    val recBuf = maxOf(minBuf * 2, frameBytes * 2)
    return try {
      val ar = AudioRecord(
        MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        inRate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        recBuf,
      )
      if (ar.state != AudioRecord.STATE_INITIALIZED) {
        ar.release()
        return false
      }
      recorder = ar
      // The answer now plays loud on the media speaker (see ensureTrack), so the phone's own echo
      // canceller is switched on for the mic: the assistant must not hear itself and cut itself off.
      try { if (AcousticEchoCanceler.isAvailable()) aec = AcousticEchoCanceler.create(ar.audioSessionId)?.also { it.enabled = true } } catch (_: Throwable) {}
      try { if (NoiseSuppressor.isAvailable()) ns = NoiseSuppressor.create(ar.audioSessionId)?.also { it.enabled = true } } catch (_: Throwable) {}
      running.set(true)
      ar.startRecording()
      recordThread = thread(name = "sumonix-pcm-duplex", isDaemon = true) {
        val buf = ByteArray(frameBytes)
        while (running.get()) {
          val n = try { ar.read(buf, 0, buf.size) } catch (_: Throwable) { -1 }
          if (n > 0) {
            val slice = if (n == buf.size) buf else buf.copyOf(n)
            val b64 = Base64.encodeToString(slice, Base64.NO_WRAP)
            onChunk(b64)
          } else if (n < 0) {
            break
          }
        }
      }
      true
    } catch (_: Throwable) {
      stop()
      false
    }
  }

  fun playChunk(base64Pcm: String): Boolean {
    val bytes = try { Base64.decode(base64Pcm, Base64.DEFAULT) } catch (_: Throwable) { return false }
    if (bytes.isEmpty()) return false
    synchronized(trackLock) {
      val t = ensureTrack() ?: return false
      return try {
        if (t.playState != AudioTrack.PLAYSTATE_PLAYING) t.play()
        t.write(bytes, 0, bytes.size) >= 0
      } catch (_: Throwable) {
        false
      }
    }
  }

  fun stopPlayback() {
    synchronized(trackLock) {
      track?.let {
        try { it.pause(); it.flush() } catch (_: Throwable) {}
      }
    }
  }

  fun stop() {
    running.set(false)
    try { recorder?.stop() } catch (_: Throwable) {}
    try { recorder?.release() } catch (_: Throwable) {}
    try { aec?.release() } catch (_: Throwable) {}
    try { ns?.release() } catch (_: Throwable) {}
    aec = null
    ns = null
    recorder = null
    recordThread = null
    synchronized(trackLock) {
      track?.let {
        try { it.stop(); it.release() } catch (_: Throwable) {}
      }
      track = null
    }
  }

  private fun ensureTrack(): AudioTrack? {
    track?.let { return it }
    val minOut = AudioTrack.getMinBufferSize(
      outRate,
      AudioFormat.CHANNEL_OUT_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    if (minOut <= 0) return null
    return try {
      val t = AudioTrack.Builder()
        .setAudioAttributes(
          AudioAttributes.Builder()
            // Owner 2026-12-22: as a "voice call" the answer was quiet and did not follow the phone's
            // volume buttons (it used the separate in-call volume). Media = the phone's normal sound.
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        )
        .setAudioFormat(
          AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(outRate)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        )
        .setBufferSizeInBytes(maxOf(minOut * 2, 16384))
        .setTransferMode(AudioTrack.MODE_STREAM)
        .build()
      track = t
      t
    } catch (_: Throwable) {
      null
    }
  }
}
