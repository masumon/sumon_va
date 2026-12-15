package expo.modules.vabridge

import android.content.Context
import android.os.Build
import android.os.Environment
import org.json.JSONObject
import java.io.File

/**
 * WhatsApp / WhatsApp Business voice notes (owner decision 2026-12-16, personal phone).
 *
 * A chat notification only says "🎤 Voice message (0:12)". WhatsApp itself saves every received voice note in its own
 * media folder right away, so with "All files access" the app can find that file (newest .opus written around the
 * notification time, same length when the length is known) and send it with the message, to be turned into text.
 * Only reads; never writes, moves or deletes anything of WhatsApp. Without the permission nothing changes.
 */
object VoiceNotes {
  private val VOICE = Regex("^(?:(.{1,60}):\\s*)?(?:🎤\\s*)?(?:Voice message|ভয়েস মেসেজ|ভয়েস নোট)\\s*\\(\\s*(\\d+)\\s*:\\s*(\\d{1,2})\\s*\\)\\s*$", RegexOption.IGNORE_CASE)
  private const val MAX_BYTES = 2_000_000L
  private val used = LinkedHashMap<String, Long>()
  private val scheduler = java.util.concurrent.Executors.newSingleThreadScheduledExecutor()

  fun allowed(): Boolean = Build.VERSION.SDK_INT >= 30 && try { Environment.isExternalStorageManager() } catch (_: Exception) { false }

  /** Seconds of a voice-note notification line, or null when the line is not one. */
  fun seconds(line: String): Int? {
    val m = VOICE.find(line.trim().map { c -> if (c in '০'..'৯') ('0' + (c - '০')) else c }.joinToString("")) ?: return null
    return (m.groupValues[2].toIntOrNull() ?: return null) * 60 + (m.groupValues[3].toIntOrNull() ?: 0)
  }

  private fun dirs(pkg: String): List<File> {
    val root = Environment.getExternalStorageDirectory()
    return if (pkg == "com.whatsapp.w4b") listOf(
      File(root, "Android/media/com.whatsapp.w4b/WhatsApp Business/Media/WhatsApp Business Voice Notes"),
      File(root, "WhatsApp Business/Media/WhatsApp Business Voice Notes"))
    else listOf(
      File(root, "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes"),
      File(root, "WhatsApp/Media/WhatsApp Voice Notes"))
  }

  private fun durationSec(f: File): Int? = try {
    val r = android.media.MediaMetadataRetriever()
    try { r.setDataSource(f.absolutePath); r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?.let { ((it + 500) / 1000).toInt() } }
    finally { try { r.release() } catch (_: Exception) {} }
  } catch (_: Exception) { null }

  /** The received voice-note file for a notification posted at [atMs] with length [secs] (null if not found yet). */
  fun find(pkg: String, atMs: Long, secs: Int?): File? {
    val since = atMs - 120_000L
    val cands = ArrayList<File>()
    for (d in dirs(pkg)) {
      val weeks = d.listFiles { f -> f.isDirectory }?.sortedByDescending { it.lastModified() }?.take(2) ?: continue
      for (w in weeks) w.listFiles { f -> f.isFile && f.name.endsWith(".opus", true) && f.lastModified() >= since && f.length() in 1..MAX_BYTES }?.let { cands.addAll(it) }
    }
    synchronized(used) { cands.removeAll { used.containsKey(it.absolutePath) } }
    if (cands.isEmpty()) return null
    val fit = if (secs != null) cands.filter { f -> durationSec(f)?.let { kotlin.math.abs(it - secs) <= 2 } ?: false } else cands
    val pick = (fit.ifEmpty { if (secs == null) cands else emptyList() }).minByOrNull { kotlin.math.abs(it.lastModified() - atMs) } ?: return null
    synchronized(used) {
      used[pick.absolutePath] = System.currentTimeMillis()
      while (used.size > 200) used.remove(used.keys.first())
    }
    return pick
  }

  /**
   * Look for the file a few times (WhatsApp may still be downloading it), copy it into the app's own cache, then queue
   * the item with "voice_path". After ~40 s without a file the item goes as before (text only) — never lost.
   */
  fun attachThenQueue(ctx: Context, pkg: String, atMs: Long, secs: Int?, item: JSONObject, queue: (JSONObject) -> Unit) {
    val delays = longArrayOf(1_500, 3_000, 5_000, 10_000, 20_000)
    fun attempt(i: Int) {
      val f = try { find(pkg, atMs, secs) } catch (_: Exception) { null }
      if (f != null) {
        try {
          val dir = File(ctx.cacheDir, "voice").apply { mkdirs() }
          val copy = File(dir, "v${System.currentTimeMillis()}.opus")
          f.copyTo(copy, overwrite = true)
          item.put("voice_path", copy.absolutePath)
          item.put("kind", "voice")
        } catch (_: Exception) {}
        queue(item)
      } else if (i < delays.size) {
        scheduler.schedule({ attempt(i + 1) }, delays[i], java.util.concurrent.TimeUnit.MILLISECONDS)
      } else queue(item)
    }
    scheduler.schedule({ attempt(0) }, 800, java.util.concurrent.TimeUnit.MILLISECONDS)
  }

  /** For upload: a copy of the item with the audio inside (base64), or the item unchanged. */
  fun withAudio(item: JSONObject): Pair<JSONObject, Long> {
    val path = item.optString("voice_path", "")
    if (path.isEmpty()) return item to 0L
    val out = JSONObject(item.toString()).apply { remove("voice_path") }
    return try {
      val f = File(path)
      if (!f.isFile || f.length() > MAX_BYTES) return out to 0L
      val bytes = f.readBytes()
      out.put("audio_b64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)).put("audio_mime", "audio/ogg")
      out to bytes.size.toLong()
    } catch (_: Exception) { out to 0L }
  }

  fun cleanup(item: JSONObject) {
    val p = item.optString("voice_path", "")
    if (p.isNotEmpty()) try { File(p).delete() } catch (_: Exception) {}
  }
}
