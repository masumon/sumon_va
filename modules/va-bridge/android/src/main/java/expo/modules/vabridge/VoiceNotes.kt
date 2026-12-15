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

  // ── Photos, videos, documents (owner wish 2026-12-16: "সব বুঝতে পারবে") ──────────────────────────────────
  private val PHOTO = Regex("^(?:.{1,60}:\\s*)?(?:(?:📷|🖼️?|🌄)\\s*)?(?:Photo|ছবি)(?:\\s*[·\\-–—:]\\s*.*)?$", RegexOption.IGNORE_CASE)
  private val VIDEO = Regex("^(?:.{1,60}:\\s*)?(?:(?:🎥|📹|🎬)\\s*)?(?:Video|ভিডিও)(?:\\s*\\(.*?\\))?(?:\\s*[·\\-–—:]\\s*.*)?$", RegexOption.IGNORE_CASE)
  private val DOC = Regex("^(?:.{1,60}:\\s*)?(?:📄|📎|📁)\\s*.+$")

  /** "image" / "video" / "doc" for a media-placeholder notification line, else null. */
  fun mediaKind(line: String): String? = when {
    PHOTO.matches(line.trim()) -> "image"
    VIDEO.matches(line.trim()) -> "video"
    DOC.matches(line.trim()) -> "doc"
    else -> null
  }

  private fun mediaDirs(pkg: String, kind: String): List<File> {
    val root = Environment.getExternalStorageDirectory()
    val biz = pkg == "com.whatsapp.w4b"
    val app = if (biz) "WhatsApp Business" else "WhatsApp"
    val sub = when (kind) { "image" -> "$app Images"; "video" -> "$app Video"; else -> "$app Documents" }
    val media = if (biz) "Android/media/com.whatsapp.w4b" else "Android/media/com.whatsapp"
    return listOf(File(root, "$media/$app/Media/$sub"), File(root, "$app/Media/$sub"))
  }

  /** Newest received file of that kind written around the notification (top folder only: "Sent" is the owner's own). */
  fun findMedia(pkg: String, kind: String, atMs: Long): File? {
    val since = atMs - 120_000L
    val cands = ArrayList<File>()
    for (d in mediaDirs(pkg, kind)) d.listFiles { f -> f.isFile && f.lastModified() >= since && f.length() > 0 && !f.name.startsWith(".") }?.let { cands.addAll(it) }
    synchronized(used) { cands.removeAll { used.containsKey(it.absolutePath) } }
    val pick = cands.minByOrNull { kotlin.math.abs(it.lastModified() - atMs) } ?: return null
    synchronized(used) { used[pick.absolutePath] = System.currentTimeMillis() }
    return pick
  }

  private fun jpeg(bmp: android.graphics.Bitmap, out: File): Boolean = try {
    val max = 1600
    val scale = minOf(1f, max.toFloat() / maxOf(bmp.width, bmp.height))
    val b = if (scale < 1f) android.graphics.Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true) else bmp
    out.outputStream().use { b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, it) }
  } catch (_: Exception) { false }

  /** Make the upload copy: photo → small JPEG, video → one frame (JPEG), document → as is (≤2 MB). */
  private fun prepare(ctx: Context, kind: String, f: File): Triple<File, String, String>? {
    val dir = File(ctx.cacheDir, "voice").apply { mkdirs() }
    val out = File(dir, "m${System.currentTimeMillis()}")
    return when (kind) {
      "image" -> {
        val o = android.graphics.BitmapFactory.Options().apply { inSampleSize = if (f.length() > 1_500_000) 2 else 1 }
        val bmp = android.graphics.BitmapFactory.decodeFile(f.absolutePath, o) ?: return null
        if (jpeg(bmp, out)) Triple(out, "image/jpeg", f.name) else null
      }
      "video" -> {
        val r = android.media.MediaMetadataRetriever()
        try {
          r.setDataSource(f.absolutePath)
          val bmp = r.getFrameAtTime(1_000_000L, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: return null
          if (jpeg(bmp, out)) Triple(out, "image/jpeg", f.name) else null
        } catch (_: Exception) { null } finally { try { r.release() } catch (_: Exception) {} }
      }
      else -> {
        val name = f.name.lowercase()
        val mime = when {
          name.endsWith(".pdf") -> "application/pdf"
          name.endsWith(".docx") -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          name.endsWith(".txt") || name.endsWith(".csv") -> "text/plain"
          name.endsWith(".jpg") || name.endsWith(".jpeg") -> "image/jpeg"
          name.endsWith(".png") -> "image/png"
          else -> return null
        }
        if (f.length() > MAX_BYTES) return null
        f.copyTo(out, overwrite = true)
        Triple(out, mime, f.name)
      }
    }
  }

  /** The picture some apps put inside the notification itself (works for any app, e.g. Messenger/Telegram photos). */
  fun notificationPicture(ctx: Context, extras: android.os.Bundle): Triple<File, String, String>? = try {
    @Suppress("DEPRECATION")
    val bmp = extras.getParcelable<android.graphics.Bitmap>(android.app.Notification.EXTRA_PICTURE)
      ?: if (Build.VERSION.SDK_INT >= 31) (extras.getParcelable<android.graphics.drawable.Icon>(android.app.Notification.EXTRA_PICTURE_ICON)?.loadDrawable(ctx) as? android.graphics.drawable.BitmapDrawable)?.bitmap else null
    if (bmp == null) null else {
      val out = File(File(ctx.cacheDir, "voice").apply { mkdirs() }, "p${System.currentTimeMillis()}.jpg")
      if (jpeg(bmp, out)) Triple(out, "image/jpeg", "photo.jpg") else null
    }
  } catch (_: Exception) { null }

  fun putMedia(item: JSONObject, kind: String, prepared: Triple<File, String, String>) {
    item.put("media_path", prepared.first.absolutePath).put("media_mime", prepared.second).put("media_name", prepared.third.take(120))
    item.put("kind", when (kind) { "image" -> "photo"; "doc" -> "document"; else -> kind })
  }

  /** Like attachThenQueue, for a photo / video / document from WhatsApp's own folders. */
  fun attachMediaThenQueue(ctx: Context, pkg: String, kind: String, atMs: Long, item: JSONObject, queue: (JSONObject) -> Unit) {
    val delays = longArrayOf(2_000, 4_000, 8_000, 15_000)
    fun attempt(i: Int) {
      val f = try { findMedia(pkg, kind, atMs) } catch (_: Exception) { null }
      if (f != null) {
        try { prepare(ctx, kind, f)?.let { putMedia(item, kind, it) } } catch (_: Exception) {}
        queue(item)
      } else if (i < delays.size) {
        scheduler.schedule({ attempt(i + 1) }, delays[i], java.util.concurrent.TimeUnit.MILLISECONDS)
      } else queue(item)
    }
    scheduler.schedule({ attempt(0) }, 1_000, java.util.concurrent.TimeUnit.MILLISECONDS)
  }

  /** For upload: a copy of the item with the audio / file inside (base64), or the item unchanged. */
  fun withAudio(item: JSONObject): Pair<JSONObject, Long> {
    val vPath = item.optString("voice_path", "")
    val mPath = item.optString("media_path", "")
    if (vPath.isEmpty() && mPath.isEmpty()) return item to 0L
    val out = JSONObject(item.toString()).apply { remove("voice_path"); remove("media_path") }
    return try {
      val f = File(if (vPath.isNotEmpty()) vPath else mPath)
      if (!f.isFile || f.length() > MAX_BYTES) return out to 0L
      val bytes = f.readBytes()
      val b64 = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
      if (vPath.isNotEmpty()) out.put("audio_b64", b64).put("audio_mime", "audio/ogg") else out.put("media_b64", b64)
      out to bytes.size.toLong()
    } catch (_: Exception) { out to 0L }
  }

  fun cleanup(item: JSONObject) {
    for (k in arrayOf("voice_path", "media_path")) {
      val p = item.optString(k, "")
      if (p.isNotEmpty()) try { File(p).delete() } catch (_: Exception) {}
    }
  }
}
