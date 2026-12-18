package expo.modules.vabridge

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Everything the phone side shares: encrypted storage, the HTTP helper, the offline queue and the list of chat apps.
 * The device token lives only in `Store` (Android Keystore backed). JavaScript asks `request()` to call the server and
 * never receives the token itself.
 */
object Store {
  @Volatile private var cached: SharedPreferences? = null

  fun prefs(context: Context): SharedPreferences {
    cached?.let { return it }
    synchronized(this) {
      cached?.let { return it }
      val app = context.applicationContext
      val key = MasterKey.Builder(app).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
      fun open() = EncryptedSharedPreferences.create(
        app, "va_secure", key,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
      )
      // A restored backup (or a lost Keystore key) leaves a file nobody can decrypt. Start clean = "not paired" instead of a dead app.
      // One short retry first (the Keystore is sometimes briefly busy right after boot); only a second failure wipes the file.
      // The very last open() may still throw if the device is truly broken; callers are wrapped, and we never loop.
      val p = try { open() } catch (e: Exception) {
        try { Thread.sleep(300) } catch (_: InterruptedException) { Thread.currentThread().interrupt() }  // an interrupt must never wipe the pairing
        try { open() } catch (e2: Exception) {
          val um = app.getSystemService(Context.USER_SERVICE) as? android.os.UserManager
          val unlocked = android.os.Build.VERSION.SDK_INT < 24 || um?.isUserUnlocked != false
          val corrupt = e2 is javax.crypto.AEADBadTagException || e2 is java.security.GeneralSecurityException ||
            e2.javaClass.name.contains("InvalidProtocolBufferException")
          if (!unlocked || !corrupt) throw e2
          app.deleteSharedPreferences("va_secure")
          open()
        }
      }
      cached = p
      return p
    }
  }

  fun baseUrl(c: Context) = prefs(c).getString("base", null)
  fun token(c: Context) = prefs(c).getString("token", null)
  fun paired(c: Context) = !baseUrl(c).isNullOrEmpty() && !token(c).isNullOrEmpty()
  // A new sign-in starts with a clean health record: an old "signed out / revoked" note must not scare the owner after logging in again.
  fun setPaired(c: Context, base: String, token: String) = prefs(c).edit().putString("base", base).putString("token", token)
    .remove("last_error").remove("last_401_notice").putLong("last_ok", System.currentTimeMillis()).apply()
  fun clear(c: Context) = prefs(c).edit().remove("token").remove("queue").remove("account_name").remove("account_email")
    .remove("last_error").remove("last_ok").remove("last_401_notice").apply()
  fun setAccount(c: Context, name: String?, email: String?) = prefs(c).edit().putString("account_name", name).putString("account_email", email).apply()

  fun note(c: Context, error: String?) {
    val p = prefs(c)
    val e = p.edit().putLong("last_try", System.currentTimeMillis())
    if (error == null) {
      e.putLong("last_ok", System.currentTimeMillis()).putInt("error_streak", 0).remove("last_error")
    } else {
      val streak = p.getInt("error_streak", 0) + 1
      e.putInt("error_streak", streak)
      // Require 3 consecutive failures (or a real 401/403 auth error) before showing a persistent "problem" notice,
      // so 1-second Wi-Fi/4G handoffs never trigger false "app problem" alerts.
      if (streak >= 3 || error.contains("401") || error.contains("403")) {
        e.putString("last_error", error.take(200))
      }
    }
    e.apply()
  }

  /** The apps whose notifications are read. The owner can change this list in Settings. */
  val DEFAULT_PACKAGES = setOf(
    "com.whatsapp", "com.whatsapp.w4b", "com.facebook.orca", "com.facebook.mlite", "com.instagram.android",
    "org.telegram.messenger", "org.thunderdog.challegram", "com.imo.android.imoim", "com.viber.voip",
    "org.thoughtcrime.securesms", "jp.naver.line.android", "com.tencent.mm", "com.imo.android.imous", "com.google.android.gm",
    "com.linkedin.android", "com.zhiliaoapp.musically", "com.ss.android.ugc.trill", "com.facebook.katana", "com.facebook.lite",
  )

  // Owner 2026-12-17: ONLY WhatsApp Business is read — every other app is ignored whatever an old saved list says.
  fun packages(@Suppress("UNUSED_PARAMETER") c: Context): Set<String> = ONLY_PACKAGES
  val ONLY_PACKAGES = setOf("com.whatsapp.w4b")
  fun setPackages(c: Context, list: Set<String>) = prefs(c).edit().putStringSet("packages", list).apply()
  /** How strongly each kind of alert vibrates/rings: 0 off, 1 soft, 2 medium, 3 strong. Chosen by the owner in Settings. */
  fun level(c: Context, key: String, def: Int) = prefs(c).getInt("alert_$key", def).coerceIn(0, 3)
  fun setLevels(c: Context, urgent: Int, important: Int, normal: Int, volume: Int) =
    prefs(c).edit().putInt("alert_p1", urgent.coerceIn(0, 3)).putInt("alert_p2", important.coerceIn(0, 3)).putInt("alert_other", normal.coerceIn(0, 3)).putInt("alert_vol", volume.coerceIn(1, 3)).apply()
  fun pollSeconds(c: Context) = prefs(c).getInt("poll_s", 20).coerceIn(10, 300)
  fun setPollSeconds(c: Context, s: Int) = prefs(c).edit().putInt("poll_s", s.coerceIn(10, 300)).apply()
}

/** Tells the open app screens "something changed, reload now" — the real-time link between the service and the screens. */
object Bus {
  @Volatile var listener: (() -> Unit)? = null
  fun fire() { try { listener?.invoke() } catch (_: Exception) {} }
}

object Http {
  class Resp(val code: Int, val body: String)

  /** Calls `<base>/api/v1<path>` with the device token. https only. Never throws: failures come back as code 0. */
  fun call(c: Context, method: String, path: String, body: String? = null, auth: Boolean = true, baseOverride: String? = null, readMs: Int = 20000): Resp {
    val base = baseOverride ?: Store.baseUrl(c) ?: return Resp(0, "not paired")
    if (!base.startsWith("https://")) return Resp(0, "https required")
    return try {
      val conn = (URL("$base/api/v1$path").openConnection() as HttpURLConnection).apply {
        requestMethod = method
        connectTimeout = 15000
        // Before sign-in the free server may be asleep (a cold start can take about a minute): wait for it instead of failing.
        readTimeout = if (auth) readMs else maxOf(readMs, 75000)
        setRequestProperty("Accept", "application/json")
        if (auth) setRequestProperty("Authorization", "Bearer " + (Store.token(c) ?: ""))
        if (body != null) {
          doOutput = true
          setRequestProperty("Content-Type", "application/json; charset=utf-8")
          outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
      }
      val code = conn.responseCode
      val stream = if (code in 200..399) conn.inputStream else conn.errorStream
      Resp(code, stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "")
    } catch (e: Exception) {
      Resp(0, e.javaClass.simpleName)
    }
  }
}

/** Messages that could not be uploaded yet (no internet): kept encrypted and sent later, oldest first. */
object Outbox {
  private const val MAX = 500
  private val lock = Any()
  private val recent = LinkedHashMap<String, Long>()

  /** True when the same text from the same sender was just seen (chat apps re-post one notification several times). */
  fun duplicate(key: String): Boolean = synchronized(recent) {
    val now = System.currentTimeMillis()
    recent.entries.removeAll { now - it.value > 10 * 60_000 }
    if (recent.containsKey(key)) true else { recent[key] = now; false }
  }

  fun add(c: Context, item: JSONObject) = synchronized(lock) {
    val arr = load(c)
    arr.put(item)
    while (arr.length() > MAX) arr.remove(0)
    Store.prefs(c).edit().putString("queue", arr.toString()).apply()
  }

  private fun load(c: Context): JSONArray = try { JSONArray(Store.prefs(c).getString("queue", "[]")) } catch (_: Exception) { JSONArray() }

  fun size(c: Context) = synchronized(lock) { load(c).length() }

  /** Upload up to 3 batches (150 items) in one wake window. A rejected token pauses everything and tells the owner to pair again. */
  fun flush(c: Context): Boolean {
    var uploadedAny = false
    var ok = true
    synchronized(lock) {
      if (!Store.paired(c)) return false
      repeat(3) {
        val arr = load(c)
        if (arr.length() == 0) return@repeat
        val batch = JSONArray()
        var audioBytes = 0L
        for (i in 0 until minOf(50, arr.length())) {
          // A voice note travels with its audio (VoiceNotes): at most ~3 MB of audio per upload, the rest waits its turn.
          val (one, n) = VoiceNotes.withAudio(arr.getJSONObject(i))
          if (n > 0 && batch.length() > 0 && audioBytes + n > 3_000_000L) break
          audioBytes += n
          batch.put(one)
        }
        val r = Http.call(c, "POST", "/device/ingest", JSONObject().put("items", batch).toString())
        when {
          r.code in 200..299 -> {
            save(c, arr, batch.length())
            Store.note(c, null)
            uploadedAny = true
          }
          r.code == 401 -> {
            Store.note(c, "ফোনের অনুমতি বাতিল বা মেয়াদ শেষ — আবার জোড়া লাগান")
            ok = false
            return@synchronized
          }
          isRejection(r.code) && batch.length() == 1 -> {
            // The server will never accept this one message: drop it, or it would block everything behind it forever.
            save(c, arr, 1)
            Store.note(c, "১টি বার্তা সার্ভার নেয়নি, বাদ দেওয়া হয়েছে")
          }
          isRejection(r.code) -> {
            // One bad message in a batch: retry them one by one. 5xx / no network / timeout keeps the message for later.
            var consumed = 0
            var dropped = 0
            var stopped = false
            for (i in 0 until batch.length()) {
              val one = Http.call(c, "POST", "/device/ingest", JSONObject().put("items", JSONArray().put(batch.get(i))).toString())
              if (one.code in 200..299) consumed++
              else if (isRejection(one.code)) { consumed++; dropped++ }
              else { stopped = true; break }
            }
            save(c, arr, consumed)
            if (consumed > dropped) uploadedAny = true
            if (dropped > 0) Store.note(c, bnDigits(dropped) + "টি বার্তা সার্ভার নেয়নি, বাদ দেওয়া হয়েছে")
            else if (stopped) Store.note(c, "সার্ভারে পৌঁছানো যায়নি (${r.code})") else Store.note(c, null)
            if (stopped) {
              ok = false
              return@synchronized
            }
          }
          else -> {
            Store.note(c, "সার্ভারে পৌঁছানো যায়নি (${r.code})")
            ok = false
            return@synchronized
          }
        }
      }
    }
    if (uploadedAny) Bus.fire()
    return ok
  }

  private fun bnDigits(n: Int): String = n.toString().map { if (it in '0'..'9') ('০'.code + (it - '0')).toChar() else it }.joinToString("")

  /** A 4xx that means "this content is refused" (not: sign-in problem, timeout, too many requests). */
  // Only the answers our own server gives for a message it cannot accept (bad request / too large / validation) drop a message.
  // A 403/404/405 from a proxy, Cloudflare or a wrong address must never make the phone throw queued messages away.
  private fun isRejection(code: Int) = code == 400 || code == 413 || code == 422

  /** Removes the first `count` items from the stored queue. */
  private fun save(c: Context, arr: JSONArray, count: Int) {
    for (k in 0 until minOf(count, arr.length())) try { VoiceNotes.cleanup(arr.getJSONObject(k)) } catch (_: Exception) {}
    val rest = JSONArray()
    for (i in count until arr.length()) rest.put(arr.get(i))
    Store.prefs(c).edit().putString("queue", rest.toString()).apply()
  }
}

/**
 * Commands the phone already carried out. The server repeats a command until it hears "done"; if that "done" got lost
 * (bad network, or two sync threads for a moment after signing in again) the same reply/SMS must never go out twice.
 */
object DoneCommands {
  private const val MAX = 300
  private val inFlight = HashSet<String>()
  @Synchronized fun has(c: Context, id: String): Boolean = list(c).contains(id)
  /** True only for the one caller that may run this command now (not already done, not being run by another thread). */
  @Synchronized fun begin(c: Context, id: String): Boolean = if (list(c).contains(id) || inFlight.contains(id)) false else { inFlight.add(id); true }
  @Synchronized fun finish(id: String) { inFlight.remove(id) }
  @Synchronized fun add(c: Context, id: String) {
    val l = list(c).apply { remove(id); add(id) }
    while (l.size > MAX) l.removeAt(0)
    Store.prefs(c).edit().putString("done_cmds", l.joinToString(",")).apply()
  }
  private fun list(c: Context): MutableList<String> = (Store.prefs(c).getString("done_cmds", "") ?: "").split(',').filter { it.isNotBlank() }.toMutableList()
}

/** Keeps the CPU awake for a short, capped time so a sync started while the screen is off really finishes. */
object Awake {
  fun <T> hold(c: Context, ms: Long, tag: String, block: () -> T): T {
    val pm = c.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
    val wl = pm.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "sumonva:$tag").apply { setReferenceCounted(false) }
    try { wl.acquire(ms) } catch (_: Exception) {}
    try { return block() } finally { try { if (wl.isHeld) wl.release() } catch (_: Exception) {} }
  }
}

/** The real installed version (sent to the server instead of a hard-coded number). */
fun appVersion(c: Context): String = try { c.packageManager.getPackageInfo(c.packageName, 0).versionName ?: "1.0.0" } catch (_: Exception) { "1.0.0" }

/** Removes NUL and other control characters (keeps new line and tab): the server database rejects them with a 4xx. */
fun cleanText(s: String): String = s.filter { !it.isISOControl() || it == '\n' || it == '\t' }

fun sha(text: String): String = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }.take(24)

/**
 * One message for the server. `sender` is a phone number (SMS/call) or the name the chat app shows.
 * Optional honesty fields, only sent when the phone really knows them: `direction` (in/out/unknown),
 * `kind` (text/call/photo/video/…), `durationSec` (call/voice/video length), `atMs` (when it really
 * happened — a synced record keeps its own time, not the upload time).
 */
fun item(type: String, channel: String, sender: String, app: String?, body: String, ext: String, name: String? = null, group: Boolean = false,
         direction: String? = null, kind: String? = null, durationSec: Long? = null, atMs: Long? = null): JSONObject =
  JSONObject().put("type", type).put("channel", channel).put("sender", cleanText(sender).take(60)).put("body", cleanText(body).take(4000))
    .put("ext_id", cleanText(ext).take(80)).put("at", atMs ?: System.currentTimeMillis()).apply {
      if (app != null) put("app", cleanText(app).take(60))
      if (!name.isNullOrBlank()) put("name", cleanText(name).take(120))
      if (group) put("group", true)
      if (direction != null) put("direction", direction)
      if (kind != null) put("kind", kind)
      if (durationSec != null && durationSec >= 0) put("duration_sec", durationSec)
    }

/** The name saved for this number in the phone's contacts (needs the Contacts permission; null otherwise). */
fun contactName(c: Context, number: String): String? {
  if (androidx.core.content.ContextCompat.checkSelfPermission(c, android.Manifest.permission.READ_CONTACTS) != android.content.pm.PackageManager.PERMISSION_GRANTED) return null
  return try {
    val uri = android.net.Uri.withAppendedPath(android.provider.ContactsContract.PhoneLookup.CONTENT_FILTER_URI, android.net.Uri.encode(number))
    c.contentResolver.query(uri, arrayOf(android.provider.ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
  } catch (_: Exception) { null }
}
