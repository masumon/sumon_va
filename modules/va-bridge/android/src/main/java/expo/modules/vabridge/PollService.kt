package expo.modules.vabridge

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import android.telephony.SmsManager
import org.json.JSONArray
import org.json.JSONObject

/**
 * Keeps the phone and the server in step while the app is closed: uploads what is waiting, asks the server what to do
 * (show an alert, send an SMS the owner approved, send an approved reply), and tells the server how it went.
 * Alerts for priority 1 use an alarm-style channel so they are heard even in silent mode.
 */
class PollService : Service() {
  @Volatile private var running = false
  private val wakeLock = Object()
  private var netCallback: android.net.ConnectivityManager.NetworkCallback? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      channels(this)
      // The designed note itself from the very first moment (new logo, brand
      // colour, whole words when opened) — a plainer boot note here is what
      // the owner kept seeing, so the redesign looked like it never happened.
      val bootNote = serviceNote(this)
      // Phase 10 (verified 2026-12-08): API 34+ uses FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
      // which is EXEMPT from the Android 15 dataSync/mediaProcessing 6h/24h cap — the poll loop
      // is a messaging service, not a data sync, so the cap cannot kill the 2–3-day run.
      // The manifest declares both types (remoteMessaging|dataSync); onTimeout() already
      // re-arms the watchdog and stops cleanly if the system ever does time us out.
      when {
        Build.VERSION.SDK_INT >= 34 -> startForeground(1, bootNote, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
        Build.VERSION.SDK_INT >= 29 -> startForeground(1, bootNote, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else -> startForeground(1, bootNote)
      }
    } catch (e: Exception) {
      // The phone refused a foreground start (e.g. started from the background): stop quietly instead of crashing the app.
      running = false
      alive = false
      stopSelf()
      return START_NOT_STICKY
    }
    Presence.start(this)
    FcmTokenSync.syncCurrentToken(this)
    if (!running) {
      running = true
      alive = true
      watchNetwork()
      // Only the newest loop may ever work: a loop from an earlier start sees the number change and leaves.
      val mine = synchronized(PollService::class.java) { ++generation }
      Thread { loop(mine) }.start()
    }
    return START_STICKY
  }

  // Safety net: if the phone ever says "time is up" for this service, re-arm Watchdog and stop cleanly instead of crashing.
  override fun onTimeout(startId: Int, fgsType: Int) {
    Watchdog.arm(this)
    VaStatusWidget.refreshAll(this)
    stopSelf()
  }

  override fun onDestroy() {
    running = false
    synchronized(PollService::class.java) { generation++ }
    alive = false
    Presence.stop(this)
    try { netCallback?.let { (getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager).unregisterNetworkCallback(it) } } catch (_: Exception) {}
    synchronized(wakeLock) { wakeLock.notifyAll() }
    VaStatusWidget.refreshAll(this)
    super.onDestroy()
  }

  /** The moment the internet comes back (or changes network), skip any waiting and sync right away, so nothing stays stuck in the queue. */
  private fun watchNetwork() {
    try {
      val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
      val cb = object : android.net.ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: android.net.Network) { nudge = true; synchronized(wakeLock) { wakeLock.notifyAll() } }
      }
      cm.registerDefaultNetworkCallback(cb)
      netCallback = cb
    } catch (_: Exception) { /* without it the normal timer still syncs, just a little later */ }
  }

  private fun loop(mine: Int) {
    val ctx = applicationContext
    var failures = 0
    while (running && mine == generation) {
      if (nudge) { nudge = false; failures = 0 }
      try {
        if (!Store.paired(ctx)) { Thread.sleep(5000); continue }
        // Catch up outgoing SMS / SIM call records (throttled inside to once a minute), then upload.
        try { PhoneSync.maybeSync(ctx) } catch (_: Exception) {}
        // Uploading and reporting run with the CPU held awake (capped), so they finish even with the screen off.
        Awake.hold(ctx, 40_000, "upload") { Outbox.flush(ctx); Presence.report(ctx) }
        failures = if (pollOnce(ctx, mine)) 0 else failures + 1
      } catch (_: InterruptedException) {
        return
      } catch (e: Exception) {
        failures++
        Store.note(ctx, "সিঙ্ক ব্যর্থ: ${e.javaClass.simpleName}")
      }
      // Normal case: the server already held the call for up to 20 s, so a short breath is enough. Trouble: quick retry, bounded backoff.
      val pause = if (failures == 0) 500L else minOf(15_000L, 1_500L * failures)
      // Hold wake lock only for short healthy pauses; never hold a 30s wake lock during offline backoff so Doze & battery stay healthy.
      try {
        if (failures == 0) {
          Awake.hold(ctx, pause + 1_500L, "pause") { if (nudge) nudge = false else synchronized(wakeLock) { wakeLock.wait(pause) } }
        } else {
          if (nudge) nudge = false else synchronized(wakeLock) { wakeLock.wait(pause) }
        }
      } catch (_: InterruptedException) { return }
    }
  }

  /** One long-poll round. True when the server answered. The server holds the call until something arrives, so news is instant. */
  private fun pollOnce(ctx: Context, mine: Int): Boolean {
    val r = Http.call(ctx, "GET", "/device/poll?wait=20", readMs = 26000)
    if (mine != generation) return false  // stopped/restarted while waiting: this answer belongs to a dead loop, never act on it
    if (r.code == 401) {
      Store.note(ctx, "ফোনের অনুমতি বাতিল বা মেয়াদ শেষ — আবার লগইন করুন")
      val last = Store.prefs(ctx).getLong("last_401_notice", 0L)
      if (System.currentTimeMillis() - last > 6 * 3600_000L) {  // tell the owner once in a while, never spam
        Store.prefs(ctx).edit().putLong("last_401_notice", System.currentTimeMillis()).apply()
        showAlert(ctx, "p3", "⚠ এই ফোনের লগইন শেষ — বার্তা আর আসছে না। অ্যাপ খুলে ইমেইল-কোড দিয়ে আবার ঢুকুন।", "problem-401")
      }
      return false
    }
    if (r.code !in 200..299) { Store.note(ctx, if (r.code == 0) "ইন্টারনেট বা সার্ভারে পৌঁছানো যায়নি" else "সার্ভার সাড়া দেয়নি (${r.code})"); return false }
    Store.note(ctx, null)
    // The answer is in: from here on (running commands, telling the server) keep the CPU awake until it is done.
    return Awake.hold(ctx, 60_000, "commands") { handle(ctx, r.body) }
  }

  private fun handle(ctx: Context, body: String): Boolean {
    val json = JSONObject(body)
    val commands = json.optJSONArray("commands")
    val done = JSONArray()
    val failed = JSONArray()
    if (commands != null) {
      for (i in 0 until commands.length()) {
        val c = commands.getJSONObject(i)
        val id = c.getString("id")
        if (DoneCommands.has(ctx, id)) { done.put(id); continue }  // already carried out, only the "done" was lost: never send twice
        if (!DoneCommands.begin(ctx, id)) continue  // another thread is running this very command right now
        try {
          val error = run(ctx, c.optString("kind"), c.optString("target"), c.optString("body"), id, c.optString("open"))
          if (error == null) { DoneCommands.add(ctx, id); done.put(id) } else failed.put(JSONObject().put("id", id).put("error", error))
        } finally { DoneCommands.finish(id) }
      }
      if (done.length() + failed.length() > 0) Http.call(ctx, "POST", "/device/ack", JSONObject().put("done", done).put("failed", failed).toString())
    }
    // The answer carries the owner's on/off choice: remember it so an answer
    // typed in a note obeys "সব বন্ধ" even with no internet at that moment.
    json.optJSONObject("state")?.let { st ->
      NotifUi.rememberSwitches(ctx, st.optBoolean("enabled", true), st.optBoolean("emergency_stop", false))
    }
    if (json.optBoolean("changed")) Bus.fire()
    return true
  }

  /** Runs one command. Returns null on success, or a short reason the owner can read. */
  private fun run(ctx: Context, kind: String, target: String, body: String, id: String, open: String = ""): String? = try {
    if ((kind == "sms" || kind == "reply" || kind == "owner_wa") && (body.isBlank() || body.trimStart().startsWith("enc1:"))) "উত্তরের লেখা খালি বা ভাঙা (সার্ভার থেকে ঠিকমতো আসেনি), তাই পাঠানো হয়নি"
    else when (kind) {
      "alert" -> { showAlert(ctx, target, body, id, open); null }
      "clear_alert" -> {
        UrgentRepeat.stopAll(ctx)  // Round 2: the owner handled it (server said so) — the repeats stop too
        try {
          val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
          for (sbn in nm.activeNotifications) {
            if (sbn.id != 1) nm.cancel(sbn.tag, sbn.id)
          }
        } catch (_: Exception) {}
        null
      }
      "sms" -> { val bad = smsGuard(ctx, target); if (bad != null) bad else {
        val number = target.filter { it != ' ' && it != '-' && it != '(' && it != ')' }
        val sms = if (Build.VERSION.SDK_INT >= 31) ctx.getSystemService(SmsManager::class.java) else @Suppress("DEPRECATION") SmsManager.getDefault()
        val parts = sms.divideMessage(body)
        // Ask the phone for a real "sent" result and a real "delivered" report; SmsStatusReceiver tells the server what happened.
        fun pi(action: String, partIdx: Int) = PendingIntent.getBroadcast(
          ctx, "$id|$action|$partIdx".hashCode(),
          Intent(action).setPackage(ctx.packageName).putExtra("cmd", id),
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val sentIntents = ArrayList<PendingIntent>().apply { repeat(parts.size) { idx -> add(pi(SmsStatusReceiver.SENT, idx)) } }
        val deliveredIntents = ArrayList<PendingIntent>().apply { repeat(parts.size) { idx -> add(pi(SmsStatusReceiver.DELIVERED, idx)) } }
        sms.sendMultipartTextMessage(number, null, parts, sentIntents, deliveredIntents)
        null
      } }
      "reply" -> if (ReplyBoxes.send(ctx, target, body)) null else "এই চ্যাটের নোটিফিকেশন আর ফোনে নেই, তাই উত্তর-বক্স পাওয়া যায়নি। Android শুধু নোটিফিকেশন থাকা অবস্থায় উত্তর পাঠাতে দেয়: ওই মানুষ আবার লিখলে “আবার পাঠান” চাপুন, নয়তো অ্যাপটি খুলে নিজে উত্তর দিন"
      "owner_wa" -> {
        // WhatsApp FIRST, SMS only as an honest last fallback.
        // The report goes TO the owner's other WhatsApp number, so it must be
        // sent FROM the WhatsApp Business app (w4b) first — opening wa.me in
        // the personal WhatsApp (logged in as that same other number) is a
        // chat with oneself and never delivers. The old code tried personal
        // WhatsApp first, marked "sent" as soon as a chat opened (before any
        // Send tap), and otherwise fell back to SMS while reporting success:
        // that is why reports arrived by SMS and never on WhatsApp.
        val clean = target.trim()
        if (clean.isEmpty()) "নম্বর খালি"
        else {
          val digits = clean.filter { it.isDigit() }
          val canonical = when {
            digits.startsWith("880") && digits.length == 13 -> digits
            digits.startsWith("01") && digits.length == 11 -> "88$digits"
            digits.startsWith("1") && digits.length == 10 -> "880$digits"
            else -> digits
          }
          // 1) Live notification reply box, under every number format the
          //    chat title might use (the box key is the chat NAME, so a raw
          //    "017…" key almost never matched).
          val variants = listOf(clean, canonical, "+$canonical",
            if (canonical.startsWith("880")) "0" + canonical.drop(2) else canonical).distinct()
          val keys = if (clean.startsWith("notif:")) listOf(clean)
            else listOf("com.whatsapp.w4b", "com.whatsapp").flatMap { pkg -> variants.map { "notif:$pkg:$it" } }
          var sent = false
          for (k in keys) {
            if (ReplyBoxes.send(ctx, k, body)) { sent = true; break }
          }
          // 2) Open the exact chat (Business app first) and let the opt-in
          //    accessibility helper tap Send — success only when the tap is
          //    CONFIRMED, not merely when the chat opened.
          var waWhy = if (VaAutoSendService.isEnabled(ctx)) "WhatsApp চ্যাট খোলা যায়নি" else "WhatsApp অটো-পাঠানো (Accessibility) চালু নেই"
          if (!sent && VaAutoSendService.isEnabled(ctx)) {
            for (pkg in listOf("com.whatsapp.w4b", "com.whatsapp")) {
              val installed = try { ctx.packageManager.getPackageInfo(pkg, 0); true } catch (_: Exception) { false }
              if (!installed) continue
              AutoSendQueue.arm(pkg, canonical, 15_000L)
              val (how, _) = ChatOpener.open(ctx, pkg, canonical, body)
              if (how == "chat" && AutoSendQueue.awaitTapped(10_000L)) { sent = true; break }
              AutoSendQueue.disarm("not_confirmed")
              waWhy = "WhatsApp চ্যাট খুললেও Send চাপা নিশ্চিত হয়নি"
            }
          }
          if (sent) null
          else {
            // 3) SMS fallback — reported honestly as a WhatsApp failure, so
            //    the owner and the server both know which path it took.
            val guard = smsGuard(ctx, clean)
            if (guard != null) "$waWhy; SMS-ও পাঠানো যায়নি: $guard"
            else try {
              val number = if (canonical.isNotEmpty()) "+$canonical" else clean.filter { it != ' ' && it != '-' && it != '(' && it != ')' }
              val sms = if (Build.VERSION.SDK_INT >= 31) ctx.getSystemService(SmsManager::class.java) else @Suppress("DEPRECATION") SmsManager.getDefault()
              sms.sendMultipartTextMessage(number, null, sms.divideMessage(body), null, null)
              showAlert(ctx, "p3", "⚠ রিপোর্ট WhatsApp-এ যায়নি ($waWhy) — SMS-এ পাঠানো হয়েছে। WhatsApp-এ পেতে Accessibility অটো-পাঠানো চালু করুন।", "owner-wa-sms-$id")
              "$waWhy — তাই রিপোর্ট SMS-এ পাঠানো হয়েছে (WhatsApp-এ নয়)"
            } catch (e: Exception) {
              "$waWhy; SMS-ও পাঠানো যায়নি (${e.javaClass.simpleName})"
            }
          }
        }
      }
      "call" -> {
        val (ok, _, err) = ChatOpener.placeCall(ctx, target)
        if (ok) null else err
      }
      else -> "অজানা নির্দেশ"
    }
  } catch (e: SecurityException) {
    "অনুমতি নেই (${e.message?.take(60)})"
  } catch (e: Exception) {
    e.javaClass.simpleName
  }

  companion object {
    // Channel IDs are versioned on purpose: once a channel exists on the
    // phone its importance/sound/visibility are frozen (the owner's Settings
    // choices win over anything the code later asks for), so a redesign that
    // reuses the old ID is invisible. v3 = the WhatsApp-style design round;
    // channels() deletes every older ID so the new look really shows.
    const val CH_SERVICE = "va_service_v3"
    const val CH_URGENT = "va_urgent_v3"
    const val CH_NORMAL = "va_normal_v3"
    const val CH_PROBLEM = "va_problem_v2"
    private val OLD_CHANNELS = listOf(
      "va_service", "va_service_v2",
      "va_urgent", "va_urgent_v2",
      "va_normal", "va_normal_v2",
      "va_problem", "va_problem_v1",
    )
    @Volatile var alive = false
    @Volatile private var nudge = false
    @Volatile private var generation = 0

    fun start(ctx: Context, fromBackground: Boolean = false) {
      Watchdog.arm(ctx)  // Round 2: keep the watchdog chain alive whenever the service is (re)started
      val i = Intent(ctx, PollService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
      } catch (e: Exception) {
        if (!fromBackground || Build.VERSION.SDK_INT < 31 || e !is android.app.ForegroundServiceStartNotAllowedException) {
          Store.note(ctx, "ব্যাকগ্রাউন্ড সেবা চালু করা যায়নি: ${e.javaClass.simpleName}")
        }
      }
    }

    fun stop(ctx: Context) {
      Watchdog.cancel(ctx)
      ctx.stopService(Intent(ctx, PollService::class.java))
    }

    fun channels(ctx: Context) {
      if (Build.VERSION.SDK_INT < 26) return
      val nm = ctx.getSystemService(NotificationManager::class.java)
      // Remove every older channel: their frozen settings (importance,
      // minimized/silent choices from before the redesign) must not keep
      // hiding the new look. Deleting also clears any note still on them.
      for (old in OLD_CHANNELS) try { nm.deleteNotificationChannel(old) } catch (_: Exception) {}
      // IMPORTANCE_LOW, not MIN: a MIN channel is minimized into the silent
      // pile at the bottom of the shade with no large icon or colour shown —
      // the "সহকারী চলছে" note the owner sees all day looked unchanged.
      // LOW is still silent (no sound, no vibration, no badge).
      nm.createNotificationChannel(NotificationChannel(CH_SERVICE, "সহকারী চলছে", NotificationManager.IMPORTANCE_LOW).apply {
        description = "সহকারী চলছে কিনা সবসময় দেখা যায়"
        setSound(null, null)
        enableVibration(false)
        setShowBadge(false)
      })
      nm.createNotificationChannel(NotificationChannel(CH_NORMAL, "গুরুত্বপূর্ণ ও সাধারণ বার্তা", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "নতুন বার্তা — পরিষ্কার নোটিফিকেশন শব্দ, খুললে পুরো লেখা ও উত্তর দেওয়ার জায়গা"
        setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build())
        enableVibration(false)  // vibration is done by Alert.vibrate at the strength the owner chose
        lockscreenVisibility = Notification.VISIBILITY_PRIVATE
      })
      // The app's own "something is wrong" notes: visible, but never an alarm and never past Do-not-disturb.
      nm.createNotificationChannel(NotificationChannel(CH_PROBLEM, "অ্যাপের সমস্যা", NotificationManager.IMPORTANCE_DEFAULT).apply { enableVibration(false) })
      val urgent = NotificationChannel(CH_URGENT, "জরুরি (অ্যালার্ম)", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "পরিবার ও সবচেয়ে জরুরি বার্তা — সাইলেন্ট মোডেও বাজে"
        setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
        enableVibration(false)  // vibration is done by Alert.vibrate at the strength the owner chose
        setBypassDnd(true)  // honoured only when the owner granted "Do not disturb access" in Settings
        lockscreenVisibility = Notification.VISIBILITY_PRIVATE  // the lock screen shows "urgent", never the words
      }
      nm.createNotificationChannel(urgent)
    }

    /**
     * The new logo's monochrome silhouette (drawable/notification_icon,
     * configured in app.json). Looked up by name because this module cannot
     * see the app module's R class — which is exactly why res/raw/keep.xml
     * must keep it: the release resource shrinker otherwise strips a
     * name-only reference and the shade shows a blank/placeholder icon.
     * The size check catches that stripped placeholder (a 1x1 dummy) and
     * falls back to a visible system icon instead of an invisible one.
     */
    fun smallIcon(ctx: Context): Int {
      val id = try { ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName) } catch (_: Exception) { 0 }
      if (id == 0) return android.R.drawable.stat_notify_chat
      val real = try {
        val d = ctx.getDrawable(id)
        d != null && d.intrinsicWidth > 2 && d.intrinsicHeight > 2
      } catch (_: Exception) { false }
      return if (real) id else android.R.drawable.stat_notify_chat
    }

    private fun openIntent(ctx: Context, code: Int): PendingIntent? {
      val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
      return PendingIntent.getActivity(ctx, code, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** "খুলুন" goes to the very same place as tapping the note itself — never just home. */
    private fun openAction(ctx: Context, open: PendingIntent? = null): Notification.Action? {
      val pi = open ?: openIntent(ctx, 1) ?: return null
      return Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(ctx, smallIcon(ctx)), "খুলুন", pi).build()
    }

    /** The running note: healthy → home, something wrong → the health page that says what. */
    fun serviceOpenIntent(ctx: Context): PendingIntent? =
      if (healthy(ctx)) openIntent(ctx, 0) else NotifUi.openPendingIntent(ctx, "health", 0)

    private fun healthy(ctx: Context) = try {
      val p = Store.prefs(ctx)
      p.getString("last_error", null) == null || p.getInt("error_streak", 0) < 3
    } catch (_: Exception) { true }

    /** The quiet "running" note the service must show: the new logo, brand colour, whole words when opened. */
    fun serviceNote(ctx: Context): Notification {
      val ok = healthy(ctx)
      val line = if (ok) "বার্তার দিকে নজর রাখছি — জরুরি কিছু এলে সঙ্গে সঙ্গে জানাব"
        else "সার্ভারের সাথে সংযোগ বিচ্ছিন্ন — ইন্টারনেট দেখুন বা অ্যাপ খুলুন"
      val b = Notification.Builder(ctx, CH_SERVICE).setContentTitle(if (ok) "SUMONIX AI চালু আছে" else "SUMONIX AI — মনোযোগ দিন")
        .setContentText(line)
        .setSubText(if (ok) "সব ঠিক আছে" else "মনোযোগ দিন")
        .setStyle(Notification.BigTextStyle().bigText(line))
        .setSmallIcon(smallIcon(ctx))
        .setColor(if (ok) NotifUi.BRAND else NotifUi.PROBLEM_AMBER)
        .setOngoing(true).setOnlyAlertOnce(true)
        .setCategory(Notification.CATEGORY_SERVICE)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
      NotifUi.logoBitmap(ctx)?.let { b.setLargeIcon(it) }
      if (Build.VERSION.SDK_INT >= 26) b.setColorized(true)
      val open = serviceOpenIntent(ctx)
      open?.let { b.setContentIntent(it) }
      openAction(ctx, open)?.let { b.addAction(it) }
      return b.build()
    }

    /** What an alert looks like on the phone, taken apart from the server's text. `plain` is the words-free version. */
    class Parsed(val title: String, val text: String, val sub: String, val plain: String, val ok: Boolean, val full: String = text)

    /**
     * Server text: first line "<icon> <platform> · <who> · <priority label>", optional second part after a new line.
     * Family: "👪 পরিবার · <who> — <label> (ভেতরের কথা ...)". App problems start with the warning sign.
     */
    fun parse(urgent: Boolean, text: String): Parsed {
      val fallbackTitle = if (urgent) "জরুরি বার্তা" else "নতুন বার্তা"
      val first = text.lineSequence().first().trim()
      val fb = Parsed(fallbackTitle, first.take(120), "", first.take(120), false)
      try {
        if (text.startsWith("⚠ ")) {
          val whole = text.removePrefix("⚠ ").trim()
          return Parsed("অ্যাপের সমস্যা", whole.take(200), "", whole.take(200), true, whole)
        }
        if (first.startsWith("👪")) {
          val m = Regex("^👪\\s*([^·]+?)\\s*·\\s*(.+?)\\s*—\\s*(.+?)(?:\\s*\\(ভেতরের কথা.*)?$").find(first) ?: return fb
          val platform = m.groupValues[1].trim()
          val who = m.groupValues[2].trim()
          val label = m.groupValues[3].trim()
          if (who.isEmpty()) return fb
          return Parsed(who, label, platform, label, true)
        }
        val parts = first.split(" · ").map { it.trim() }
        if (parts.size < 3) return fb
        val head = parts[0]
        val platform = (if (head.contains(' ') && head.substringBefore(' ').none { it.isLetterOrDigit() }) head.substringAfter(' ') else head).trim()
        val who = parts.subList(1, parts.size - 1).joinToString(" · ")
        val label = parts.last()
        if (who.isEmpty() || label.isEmpty()) return fb
        val summary = text.substringAfter('\n', "").trim()
        val whole = if (summary.isNotEmpty()) summary else label
        return Parsed(who, whole.take(200), platform, label, true, whole)
      } catch (_: Exception) { return fb }
    }

    /**
     * Where tapping this alert lands: the destination the server stamped on it
     * (its chat, tasks, digest, alerts, … — NotifUi.validOpenPath is the gate),
     * else the page a phone-made alert is about, else the notification centre
     * (the alert is listed there), so a tap is never a dead end or just home.
     */
    private fun alertOpenPath(openPath: String, id: String): String =
      NotifUi.validOpenPath(openPath) ?: when {
        id == "problem-401" -> "login"          // "লগইন শেষ — আবার ঢুকুন"
        id.startsWith("problem-") -> "health"   // an app problem: the page that explains it
        id.startsWith("owner-wa-sms-") -> "setup"  // "Accessibility অটো-পাঠানো চালু করুন"
        id.startsWith("test-") -> ""            // the Settings test note: just open the app
        else -> "alerts"
      }

    fun showAlert(ctx: Context, target: String, text: String, id: String, openPath: String = "", repeat: Boolean = false) {
      channels(ctx)
      val urgent = target == "p1"
      val problem = target == "p3" && id.startsWith("problem-")
      val channel = if (urgent) CH_URGENT else if (problem) CH_PROBLEM else CH_NORMAL
      val dest = alertOpenPath(openPath, id)
      val open = NotifUi.openPendingIntent(ctx, dest, ("open" + id).hashCode())
      val p = parse(urgent, text)
      val family = text.startsWith("👪")
      val zone = zoneOf(target, id)
      val plainFamily = if (p.ok) p.plain else "পরিবারের বার্তা"
      val rawShown = if (family) plainFamily else if (p.ok) p.text else text.lineSequence().first().take(120)
      // The opened panel shows the whole message, never cut short.
      val rawBig = if (family) plainFamily else if (p.ok) p.full else text
      val title = if (p.ok) p.title else if (urgent) "জরুরি বার্তা" else "নতুন বার্তা"
      val shownText = when {
        problem || !p.ok || rawShown.startsWith("ভাই,") -> rawShown
        family -> "ভাই, পরিবারের $title জানিয়েছেন: $rawShown"
        else -> "ভাই, $title জানিয়েছেন: $rawShown"
      }
      val bigText = when {
        problem || !p.ok || rawBig.startsWith("ভাই,") -> rawBig
        family -> "ভাই, পরিবারের $title জানিয়েছেন:\n$rawBig"
        else -> "ভাই, $title জানিয়েছেন:\n$rawBig"
      }
      val letter = if (family) "প" else if (problem) "!" else (title.firstOrNull { it.isLetterOrDigit() }?.toString() ?: "ব")

      // Answering straight from the note is offered only when it can really
      // work right now: that chat's own reply box is on the phone (never a
      // group chat), or it is an SMS chat with a plain number. Finding the
      // box also tells us exactly which app it is, for its name and colour.
      val replyKey = if (p.ok && !problem) NotifUi.replyKeyFor(title, p.sub) else null
      val replyPkg = replyKey?.let { ReplyBoxes.pkgOf(it) }
      val smsNumber = if (p.ok && !problem && replyKey == null) NotifUi.smsNumberFor(title, p.sub) else null
      val appLabel = NotifUi.appName(replyPkg) ?: p.sub
      // Colour says which app; the most urgent keeps its red, app problems their amber.
      val color = when {
        urgent -> NotifUi.URGENT_RED
        problem -> NotifUi.PROBLEM_AMBER
        else -> NotifUi.accent(p.sub, replyPkg)
      }
      val chip = zoneWord(zone) + (if (appLabel.isNotEmpty()) " · " + appLabel else "")

      val b = Notification.Builder(ctx, channel)
        .setSmallIcon(smallIcon(ctx)).setColor(color).setShowWhen(true).setWhen(System.currentTimeMillis())
        .setContentTitle(title)
        .setContentText(shownText)
        .setSubText(chip)
        .setAutoCancel(true).setCategory(if (urgent) Notification.CATEGORY_ALARM else Notification.CATEGORY_MESSAGE)
        .setVisibility(Notification.VISIBILITY_PRIVATE)
        .setPublicVersion(Notification.Builder(ctx, channel).setSmallIcon(smallIcon(ctx)).setColor(color).setContentTitle(if (urgent) "SUMONIX AI • জরুরি বার্তা" else if (problem) "SUMONIX AI • অ্যাপে সমস্যা" else "SUMONIX AI • নতুন বার্তা").build())
      // WhatsApp-style opened panel for a person's message; plain whole words for app problems.
      if (p.ok && !problem) b.setStyle(NotifUi.messagingStyle(title, letter, color, bigText, System.currentTimeMillis()))
      else b.setStyle(Notification.BigTextStyle().bigText(bigText))
      NotifUi.letterBitmap(letter, color)?.let { b.setLargeIcon(it) }
      // No manual group + summary: with a summary posted, the shade shows
      // ONLY the plain summary ("WhatsApp Business / নতুন বার্তা") and hides
      // this designed note — MessagingStyle panel, per-app colour and the
      // reply box — inside the collapsed group. That is a big part of why
      // the redesign "did not change anything" on the phone. Each alert now
      // stands alone like a WhatsApp chat note; Android still auto-bundles
      // if many pile up.
      if (open != null) b.setContentIntent(open)
      if (replyKey != null || smsNumber != null) {
        NotifUi.replyAction(
          ctx, smallIcon(ctx),
          NotifUi.ReplyTarget(
            alertId = id, who = title, platformLabel = p.sub, pkg = replyPkg ?: "",
            mode = if (smsNumber != null) "sms" else "box",
            incoming = bigText, subText = chip, color = color, letter = letter, openPath = dest,
          )
        )?.let { b.addAction(it) }
      }
      openAction(ctx, open)?.let { b.addAction(it) }
      if (zone != "info" && dest != "inbox" && !dest.startsWith("inbox?")) inboxAction(ctx)?.let { b.addAction(it) }
      if (urgent && open != null) b.setFullScreenIntent(open, true)
      if (urgent) b.setDeleteIntent(UrgentRepeat.ackIntent(ctx, id))  // Round 2: dismissing the alert acknowledges it — repeats stop
      val nm = ctx.getSystemService(NotificationManager::class.java)
      nm.notify(id.hashCode(), b.build())
      if (!repeat) try { addHistory(ctx, id, p, if (family) plainFamily else p.text, target, zone, dest) } catch (_: Exception) {}
      Alert.fire(ctx, target)
      if (urgent && !repeat) UrgentRepeat.arm(ctx, id, target, text, dest)  // Round 2: keep coming back until acknowledged
    }

    // ---- how serious it is, in plain words (the colour says which app) ----
    private fun zoneOf(target: String, id: String): String =
      if (target == "p1" || id == "problem-401") "danger" else if (target == "p2" || id.startsWith("problem-")) "warning" else "info"
    private fun zoneWord(zone: String) = when (zone) { "danger" -> "🔴 জরুরি"; "warning" -> "🟡 গুরুত্বপূর্ণ"; else -> "🟢 নতুন বার্তা" }

    private fun inboxAction(ctx: Context): Notification.Action? = try {
      val i = Intent(Intent.ACTION_VIEW, android.net.Uri.parse("sumonva://inbox?view=waiting")).setPackage(ctx.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      val pi = PendingIntent.getActivity(ctx, 2, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(ctx, smallIcon(ctx)), "সব বার্তা", pi).build()
    } catch (_: Exception) { null }

    // ---- alert history (for the in-app notification centre) ----
    private val historyLock = Any()

    private fun addHistory(ctx: Context, id: String, p: Parsed, text: String, target: String, zone: String, open: String = "") = synchronized(historyLock) {
      val arr = loadHistory(ctx)
      arr.put(JSONObject().put("id", id.take(80)).put("title", p.title.take(200)).put("text", text.take(200)).put("sub", p.sub.take(200)).put("target", target).put("open", open).put("zone", zone).put("at", System.currentTimeMillis()))
      val out = JSONArray()
      for (i in maxOf(0, arr.length() - 50) until arr.length()) out.put(arr.get(i))
      Store.prefs(ctx).edit().putString("alert_history", out.toString()).apply()
    }

    private fun loadHistory(ctx: Context): JSONArray = try { JSONArray(Store.prefs(ctx).getString("alert_history", "[]")) } catch (_: Exception) { JSONArray() }

    /** Oldest first. */
    fun history(ctx: Context): List<JSONObject> = synchronized(historyLock) {
      val a = loadHistory(ctx)
      (0 until a.length()).mapNotNull { a.optJSONObject(it) }
    }

    fun clearHistory(ctx: Context) = synchronized(historyLock) { Store.prefs(ctx).edit().remove("alert_history").apply() }

    /** Only a normal phone number may receive an SMS, and at most 30 an hour. Returns the Bangla reason when refused, null when allowed. */
    @Synchronized fun smsGuard(ctx: Context, target: String): String? {
      val number = target.filter { it != ' ' && it != '-' && it != '(' && it != ')' }
      if (!Regex("^\\+?[0-9]{8,15}$").matches(number)) return "এটা সাধারণ ফোন নম্বর নয়, তাই SMS পাঠানো হয়নি"
      val p = Store.prefs(ctx)
      val now = System.currentTimeMillis()
      val times = (p.getString("sms_times", "") ?: "").split(',').mapNotNull { it.toLongOrNull() }.filter { now - it < 3600_000L && it <= now }
      if (times.size >= 30) return "ঘণ্টায় ৩০টির বেশি SMS পাঠানো যায় না"
      p.edit().putString("sms_times", (times + now).joinToString(",")).apply()
      return null
    }

    /** For the Settings test buttons: the same alert at an explicit strength. */
    fun test(ctx: Context, level: Int, volume: Int) { Alert.vibrate(ctx, level); Alert.louder(ctx, level, volume) }
  }
}

/** Vibration strength and alarm loudness, by how urgent the message is. */
object Alert {
  private val PATTERNS = arrayOf(
    longArrayOf(0, 120),                                              // 1 soft
    longArrayOf(0, 400, 200, 400),                                    // 2 medium
    longArrayOf(0, 900, 250, 900, 250, 1300, 250, 1300),              // 3 strong
  )
  private val AMPLITUDES = arrayOf(
    intArrayOf(0, 70),
    intArrayOf(0, 160, 0, 160),
    intArrayOf(0, 255, 0, 255, 0, 255, 0, 255),
  )

  /** Danger: SOS-like (three short, three long, three short), twice, at full strength — about 8 seconds. */
  private fun sosTimings(): LongArray {
    val l = ArrayList<Long>()
    l.add(0L)
    repeat(2) {
      repeat(3) { l.add(140L); l.add(100L) }; l[l.size - 1] = 260L
      repeat(3) { l.add(440L); l.add(120L) }; l[l.size - 1] = 260L
      repeat(3) { l.add(140L); l.add(100L) }; l[l.size - 1] = 400L
    }
    return l.toLongArray()
  }

  private fun doVibrate(ctx: Context, effect: android.os.VibrationEffect) {
    val v = if (Build.VERSION.SDK_INT >= 31) (ctx.getSystemService(android.os.VibratorManager::class.java)).defaultVibrator else @Suppress("DEPRECATION") ctx.getSystemService(Context.VIBRATOR_SERVICE) as android.os.Vibrator
    if (!v.hasVibrator()) return
    if (Build.VERSION.SDK_INT >= 33) {
      v.vibrate(effect, android.os.VibrationAttributes.Builder().setUsage(android.os.VibrationAttributes.USAGE_ALARM).build())
    } else {
      @Suppress("DEPRECATION")
      v.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
    }
  }

  private fun vibrateDanger(ctx: Context, level: Int) {
    try {
      val v = if (Build.VERSION.SDK_INT >= 31) (ctx.getSystemService(android.os.VibratorManager::class.java)).defaultVibrator else @Suppress("DEPRECATION") ctx.getSystemService(Context.VIBRATOR_SERVICE) as android.os.Vibrator
      if (!v.hasVibrator()) return
      val t = sosTimings()
      val amp = if (level >= 3) 255 else 200
      val effect = if (v.hasAmplitudeControl()) android.os.VibrationEffect.createWaveform(t, IntArray(t.size) { if (it % 2 == 1) amp else 0 }, -1) else android.os.VibrationEffect.createWaveform(t, -1)
      doVibrate(ctx, effect)
    } catch (_: Exception) {}
  }

  fun fire(ctx: Context, target: String) {
    val key = when (target) { "p1" -> "p1"; "p2" -> "p2"; else -> "other" }
    val level = Store.level(ctx, key, if (key == "p1") 3 else if (key == "p2") 2 else 1).let { if (key == "p1") it.coerceAtLeast(2) else it }
    if (key == "p1") vibrateDanger(ctx, level) else vibrate(ctx, level)
    if (key == "p1") louder(ctx, level, Store.prefs(ctx).getInt("alert_vol", 3))
  }

  fun vibrate(ctx: Context, level: Int) {
    if (level <= 0) return
    try {
      val v = if (Build.VERSION.SDK_INT >= 31) (ctx.getSystemService(android.os.VibratorManager::class.java)).defaultVibrator else @Suppress("DEPRECATION") ctx.getSystemService(Context.VIBRATOR_SERVICE) as android.os.Vibrator
      if (!v.hasVibrator()) return
      val i = (level - 1).coerceIn(0, 2)
      val effect = if (v.hasAmplitudeControl()) android.os.VibrationEffect.createWaveform(PATTERNS[i], AMPLITUDES[i], -1) else android.os.VibrationEffect.createWaveform(PATTERNS[i], -1)
      doVibrate(ctx, effect)
    } catch (_: Exception) {}
  }

  /** Raises the alarm volume for a strong alert (soft = leave it, medium = at least 70 %, strong = full). */
  fun louder(ctx: Context, level: Int, volume: Int) {
    if (level < 2) return
    try {
      val am = ctx.getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
      val max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_ALARM)
      val want = when (volume) { 1 -> 0.5; 2 -> 0.75; else -> 1.0 }
      val target = (max * want).toInt().coerceAtLeast(1)
      val before = am.getStreamVolume(android.media.AudioManager.STREAM_ALARM)
      if (before < target) {
        am.setStreamVolume(android.media.AudioManager.STREAM_ALARM, target, 0)
        // Give the owner's own alarm volume back after the alert, unless he changed it meanwhile.
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
          try { if (am.getStreamVolume(android.media.AudioManager.STREAM_ALARM) == target) am.setStreamVolume(android.media.AudioManager.STREAM_ALARM, before, 0) } catch (_: Exception) {}
        }, 45_000)
      }
    } catch (_: Exception) {}
  }
}

/**
 * Round 2 — repeating urgent alarm. A priority-1 alert comes back every few minutes until the owner
 * acknowledges it: he dismisses the notification (its delete intent), opens the app, or the server
 * sends clear_alert (UrgentRepeat.stopAll in the command runner). AlarmManager-based, so the repeats
 * survive this process being killed; the state lives in prefs and is capped at MAX_REPEATS, so it can
 * never nag forever. Only ONE urgent alert repeats at a time (the newest replaces the older).
 */
object UrgentRepeat {
  const val ACTION = "expo.modules.vabridge.URGENT_REPEAT"
  const val ACTION_ACK = "expo.modules.vabridge.URGENT_ACK"
  private const val EVERY_MS = 3 * 60_000L
  private const val MAX_REPEATS = 10
  private const val KEY = "urgent_repeat"

  private fun pi(ctx: Context, action: String, id: String): PendingIntent {
    val i = Intent(ctx, UrgentRepeatReceiver::class.java).setAction(action).putExtra("id", id)
    return PendingIntent.getBroadcast(ctx, ("repeat:" + action + id).hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  fun ackIntent(ctx: Context, id: String): PendingIntent = pi(ctx, ACTION_ACK, id)

  @Synchronized fun arm(ctx: Context, id: String, target: String, text: String, open: String) {
    try {
      val prev = try { JSONObject(Store.prefs(ctx).getString(KEY, "") ?: "").optString("id") } catch (_: Exception) { "" }
      if (prev.isNotEmpty() && prev != id) stop(ctx, prev)
      val o = JSONObject().put("id", id).put("target", target).put("text", text).put("open", open).put("left", MAX_REPEATS)
      Store.prefs(ctx).edit().putString(KEY, o.toString()).apply()
      schedule(ctx, id)
    } catch (_: Exception) {}
  }

  private fun schedule(ctx: Context, id: String) {
    scheduleWakeAlarm(ctx, EVERY_MS, pi(ctx, ACTION, id))
  }

  @Synchronized fun stop(ctx: Context, id: String) {
    try {
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      am.cancel(pi(ctx, ACTION, id))
      val raw = Store.prefs(ctx).getString(KEY, null)
      if (raw != null && JSONObject(raw).optString("id") == id) Store.prefs(ctx).edit().remove(KEY).apply()
    } catch (_: Exception) {}
  }

  fun stopAll(ctx: Context) {
    try {
      val raw = Store.prefs(ctx).getString(KEY, null) ?: return
      stop(ctx, JSONObject(raw).optString("id"))
    } catch (_: Exception) {}
  }

  /** A repeat came due (UrgentRepeatReceiver): show the same alert once more and schedule the next. */
  @Synchronized fun onDue(ctx: Context, id: String) {
    try {
      val raw = Store.prefs(ctx).getString(KEY, null) ?: return
      val o = JSONObject(raw)
      if (o.optString("id") != id) return
      val left = o.optInt("left", 0)
      if (left <= 0) { stop(ctx, id); return }
      o.put("left", left - 1)
      Store.prefs(ctx).edit().putString(KEY, o.toString()).apply()
      PollService.showAlert(ctx, o.optString("target", "p1"), o.optString("text"), id, o.optString("open"), repeat = true)
      schedule(ctx, id)
    } catch (_: Exception) {}
  }
}

/**
 * Round 2 — watchdog. WorkManager is not a dependency of this module, so an AlarmManager chain does
 * the job instead: every ~15 minutes it checks whether the poll service is alive and restarts it if
 * the phone killed it, then re-arms itself. Armed from PollService.start, boot and its own receiver.
 */
object Watchdog {
  const val ACTION = "expo.modules.vabridge.WATCHDOG"
  private const val EVERY_MS = 15 * 60_000L

  private fun pi(ctx: Context): PendingIntent {
    val i = Intent(ctx, WatchdogReceiver::class.java).setAction(ACTION)
    return PendingIntent.getBroadcast(ctx, 7919, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  fun arm(ctx: Context) {
    scheduleWakeAlarm(ctx, EVERY_MS, pi(ctx))
  }

  fun cancel(ctx: Context) {
    try {
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      am.cancel(pi(ctx))
    } catch (_: Exception) {}
  }

  fun onDue(ctx: Context) {
    if (!Store.paired(ctx)) { cancel(ctx); return }
    try { if (!PollService.alive) PollService.start(ctx, fromBackground = true) } catch (_: Exception) {}
    arm(ctx)
  }
}

private fun scheduleWakeAlarm(ctx: Context, delayMs: Long, pi: PendingIntent) {
  try {
    val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val triggerAt = SystemClock.elapsedRealtime() + delayMs
    if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
      am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
    } else {
      am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
    }
  } catch (_: SecurityException) {
    try {
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + delayMs, pi)
    } catch (_: Exception) {}
  } catch (_: Exception) {}
}

