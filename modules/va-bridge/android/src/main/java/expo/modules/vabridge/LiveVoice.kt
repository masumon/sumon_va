package expo.modules.vabridge

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Live voice talk (owner 2026-12-17): "like I talk to Claude — the mic moves with my voice, my words appear while I speak,
 * and 'আ… উ…' or a breath never cuts me off".
 *
 * The phone's own speech service runs inside the app (no Google pop-up), so the screen gets:
 *  - "level": how loud he is right now (0..1) — the mic rings follow it,
 *  - "partial": everything understood so far, updated while he speaks,
 *  - "speech"/"ready"/"end": the real stage, for "শুনছি…" on screen.
 * Pauses: the speech service closes a piece after a short silence; we keep the piece and listen again at once. Only when a
 * new piece brings no speech within [pauseMs] (he has really finished) is the whole talk handed back. Nothing is recorded
 * or saved: the service gives only text. Everything runs on the main thread (SpeechRecognizer's rule).
 */
class LiveVoice(
  private val ctx: Context,
  private val emit: (Map<String, Any>) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())
  private var rec: SpeechRecognizer? = null
  private var done: ((Map<String, Any>) -> Unit)? = null
  private val said = StringBuilder()
  private var partial = ""
  private var lang = "bn-BD"
  private var pauseMs = 3400L
  private var firstWaitMs = 12000L
  private var startedAt = 0L
  private var heardInPiece = false
  private var lastLevelAt = 0L
  private var busyRetries = 0
  private val waitForSpeech = Runnable { finish(null) }
  private val hardStop = Runnable { finish(null) }

  val active: Boolean get() = done != null

  fun start(language: String, pause: Long, result: (Map<String, Any>) -> Unit) = main.post {
    if (done != null) finish("cancelled")
    if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
      result(mapOf("ok" to false, "error" to "no_service")); return@post
    }
    done = result
    said.setLength(0); partial = ""; busyRetries = 0
    lang = language.ifBlank { "bn-BD" }
    pauseMs = pause.coerceIn(1200L, 6000L)
    startedAt = System.currentTimeMillis()
    main.postDelayed(hardStop, 120_000L) // one turn never listens for more than two minutes
    piece()
  }

  /** He tapped "done": hand back everything heard so far, the words still on screen included. */
  fun stop() = main.post { finish(null) }

  fun cancel() = main.post { finish("cancelled") }

  private fun full(): String = listOf(said.toString().trim(), partial.trim()).filter { it.isNotEmpty() }.joinToString(" ")

  private fun piece() {
    destroyRecognizer()
    heardInPiece = false
    val r = try { SpeechRecognizer.createSpeechRecognizer(ctx) } catch (_: Exception) { null }
    if (r == null) { finish("no_service"); return }
    rec = r
    r.setRecognitionListener(listener)
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.packageName)
      // Ask the service to wait out a breath (many services honour it; the restart below covers the rest).
      // Google's service reads these as Integer (a Long is silently ignored — seen on the owner's phone 2026-12-17)
      putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, pauseMs.toInt())
      putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, pauseMs.toInt())
    }
    try { r.startListening(intent) } catch (_: Exception) { finish("no_service") }
  }

  private val listener = object : RecognitionListener {
    override fun onReadyForSpeech(params: Bundle?) {
      emit(mapOf("type" to "ready"))
      // first piece: give him time to start; a later piece: this is the pause that says "I have finished"
      main.removeCallbacks(waitForSpeech)
      main.postDelayed(waitForSpeech, if (said.isEmpty() && partial.isEmpty()) firstWaitMs else pauseMs)
    }

    override fun onBeginningOfSpeech() {
      heardInPiece = true
      main.removeCallbacks(waitForSpeech)
      emit(mapOf("type" to "speech"))
    }

    override fun onRmsChanged(rmsdB: Float) {
      val now = System.currentTimeMillis()
      if (now - lastLevelAt < 60) return
      lastLevelAt = now
      // Higher sensitivity for soft/gentle Sylheti speech so quiet words visibly move the mic orb
      emit(mapOf("type" to "level", "level" to ((rmsdB + 4f) / 10f).coerceIn(0f, 1f).toDouble()))
    }

    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() { emit(mapOf("type" to "pause")) }

    override fun onPartialResults(partialResults: Bundle?) {
      val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
      if (t.isEmpty()) return
      partial = t
      emit(mapOf("type" to "partial", "text" to full()))
    }

    override fun onResults(results: Bundle?) {
      val t = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
      if (t.isNotEmpty()) { if (said.isNotEmpty()) said.append(' '); said.append(t) }
      partial = ""
      emit(mapOf("type" to "partial", "text" to full()))
      if (done != null) piece() // a breath, not the end: keep listening
    }

    override fun onError(error: Int) {
      if (done == null) return
      when (error) {
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
          if (partial.isNotEmpty()) { if (said.isNotEmpty()) said.append(' '); said.append(partial); partial = "" }
          val waited = System.currentTimeMillis() - startedAt
          if (said.isEmpty() && waited < firstWaitMs) piece() else finish(null)
        }
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
          if (busyRetries++ < 3) main.postDelayed({ if (done != null) piece() }, 350L) else finish("busy")
        }
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> finish("no_permission")
        // 12 = language not supported, 13 = language unavailable (API 31+): this phone cannot do Bangla inside the app → pop-up
        12, 13 -> finish(if (full().isEmpty()) "no_service" else null)
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> finish(if (full().isEmpty()) "network" else null)
        else -> finish(if (full().isEmpty()) "error_$error" else null)
      }
    }

    override fun onEvent(eventType: Int, params: Bundle?) {}
  }

  private fun destroyRecognizer() {
    val r = rec ?: return
    rec = null
    try { r.cancel() } catch (_: Exception) {}
    try { r.destroy() } catch (_: Exception) {}
  }

  private fun finish(error: String?) {
    val cb = done ?: return
    done = null
    main.removeCallbacks(waitForSpeech)
    main.removeCallbacks(hardStop)
    val text = full()
    destroyRecognizer()
    emit(mapOf("type" to "end"))
    if (error == null && text.isNotEmpty()) cb(mapOf("ok" to true, "text" to text))
    else cb(mapOf("ok" to false, "error" to (error ?: "nothing_heard"), "text" to text))
  }
}
