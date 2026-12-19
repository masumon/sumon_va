package expo.modules.vabridge

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Person
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Icon
import android.os.Build
import android.telephony.SmsManager

/**
 * How an alert looks and how the owner answers it without opening the app.
 *
 * The look follows WhatsApp: the person's name on top, the whole message in
 * the opened panel (MessagingStyle), a round letter picture in the colour of
 * the app the message came from, and an "উত্তর দিন" box under it. The small
 * icon is the app's own new logo silhouette (notification_icon), tinted with
 * that same app colour; the big picture on the quiet "সহকারী চলছে" note is
 * the full new app logo.
 *
 * A typed answer goes out through the very same path the assistant's own
 * replies use: the chat app's own reply box (ReplyBoxes), or a plain SMS for
 * an SMS chat. It is only offered when that chat's reply box is really on the
 * phone right now, never for a group chat, and never while the owner has
 * turned everything off — then the note honestly says why nothing was sent
 * and keeps the typed words so they are not lost.
 */
object NotifUi {
  const val ACTION_REPLY = "expo.modules.vabridge.NOTIF_REPLY"
  const val KEY_REPLY = "va_reply_text"

  // Nocturne context colours (design handbook §01): Emerald personal, Crimson only for P1, Amber for problems.
  val BRAND = 0xFF10B981.toInt()
  val URGENT_RED = 0xFFF87171.toInt()
  val PROBLEM_AMBER = 0xFFF59E0B.toInt()

  /** One colour per app, so the owner knows where a message came from at a glance. */
  private val PKG_COLORS = mapOf(
    "com.whatsapp.w4b" to 0xFF075E54.toInt(),        // WhatsApp Business: deep green
    "com.whatsapp" to 0xFF128C7E.toInt(),            // WhatsApp: lighter green
    "com.facebook.orca" to 0xFF006AFF.toInt(),       // Messenger
    "com.facebook.mlite" to 0xFF006AFF.toInt(),
    "com.facebook.katana" to 0xFF1877F2.toInt(),     // Facebook
    "com.facebook.lite" to 0xFF1877F2.toInt(),
    "org.telegram.messenger" to 0xFF229ED9.toInt(),  // Telegram
    "org.thunderdog.challegram" to 0xFF229ED9.toInt(),
    "com.imo.android.imoim" to 0xFF0091D9.toInt(),   // IMO
    "com.imo.android.imous" to 0xFF0091D9.toInt(),
    "com.instagram.android" to 0xFFC13584.toInt(),   // Instagram
    "com.viber.voip" to 0xFF7360F2.toInt(),          // Viber
    "org.thoughtcrime.securesms" to 0xFF3A76F0.toInt(), // Signal
    "jp.naver.line.android" to 0xFF06C755.toInt(),   // LINE
    "com.tencent.mm" to 0xFF07C160.toInt(),          // WeChat
    "com.google.android.gm" to 0xFFD93025.toInt(),   // Gmail
    "com.linkedin.android" to 0xFF0A66C2.toInt(),    // LinkedIn
    "com.zhiliaoapp.musically" to 0xFF161823.toInt(), // TikTok
    "com.ss.android.ugc.trill" to 0xFF161823.toInt(),
  )

  /** Friendly app names for the packages above (shown next to "জরুরি/গুরুত্বপূর্ণ"). */
  private val PKG_NAMES = mapOf(
    "com.whatsapp.w4b" to "WhatsApp Business",
    "com.whatsapp" to "WhatsApp",
    "com.facebook.orca" to "Messenger",
    "com.facebook.mlite" to "Messenger",
    "com.facebook.katana" to "Facebook",
    "com.facebook.lite" to "Facebook",
    "org.telegram.messenger" to "Telegram",
    "org.thunderdog.challegram" to "Telegram",
    "com.imo.android.imoim" to "IMO",
    "com.imo.android.imous" to "IMO",
    "com.instagram.android" to "Instagram",
    "com.viber.voip" to "Viber",
    "org.thoughtcrime.securesms" to "Signal",
    "jp.naver.line.android" to "LINE",
    "com.tencent.mm" to "WeChat",
    "com.google.android.gm" to "ইমেইল",
    "com.linkedin.android" to "LinkedIn",
    "com.zhiliaoapp.musically" to "TikTok",
    "com.ss.android.ugc.trill" to "TikTok",
  )

  fun appName(pkg: String?): String? = pkg?.let { PKG_NAMES[it] }

  /** Colour for an alert: the app's colour when known, else by the words the server sent. */
  fun accent(platformLabel: String, pkg: String?): Int {
    pkg?.let { PKG_COLORS[it]?.let { c -> return c } }
    return when {
      platformLabel.contains("WhatsApp Business") -> 0xFF075E54.toInt()
      platformLabel.contains("WhatsApp") -> 0xFF128C7E.toInt()
      platformLabel.contains("Messenger") -> 0xFF006AFF.toInt()
      platformLabel.contains("Telegram") -> 0xFF229ED9.toInt()
      platformLabel.contains("IMO") -> 0xFF0091D9.toInt()
      platformLabel.contains("Instagram") -> 0xFFC13584.toInt()
      platformLabel.contains("Facebook") -> 0xFF1877F2.toInt()
      platformLabel == "SMS" -> 0xFF2E7D32.toInt()
      platformLabel.contains("ইমেইল") -> 0xFFD93025.toInt()
      platformLabel.contains("পরিবার") -> 0xFFAD1457.toInt()
      else -> BRAND
    }
  }

  /** Which chat apps to look in first for a reply box, by the words the server sent. */
  private fun preferredPkgs(platformLabel: String): List<String> = when {
    platformLabel.contains("WhatsApp") -> listOf("com.whatsapp.w4b", "com.whatsapp")
    platformLabel.contains("Messenger") -> listOf("com.facebook.orca", "com.facebook.mlite")
    platformLabel.contains("Telegram") -> listOf("org.telegram.messenger", "org.thunderdog.challegram")
    platformLabel.contains("IMO") -> listOf("com.imo.android.imoim", "com.imo.android.imous")
    platformLabel.contains("Instagram") -> listOf("com.instagram.android")
    platformLabel.contains("Facebook") -> listOf("com.facebook.katana", "com.facebook.lite")
    else -> emptyList()  // "ফোনের অ্যাপ" / "পরিবার": any app, but only when it is unambiguous
  }

  /**
   * The reply-box key for this chat if answering from the note is really
   * possible right now, else null (no answer box is shown then — never a
   * button that cannot work). Group chats are never offered.
   */
  fun replyKeyFor(who: String, platformLabel: String): String? {
    if (who.isBlank()) return null
    VaNotificationListener.instance?.rescan()
    val keys = ReplyBoxes.keysFor(who)
    if (keys.isEmpty()) return null
    val preferred = preferredPkgs(platformLabel)
    if (preferred.isNotEmpty()) {
      for (pkg in preferred) keys.firstOrNull { ReplyBoxes.pkgOf(it) == pkg }?.let { return it }
      return null  // the box on the phone is some other app's chat with the same name: do not guess
    }
    val pkgs = keys.map { ReplyBoxes.pkgOf(it) }.distinct()
    return if (pkgs.size == 1) keys.first() else null  // same name in two apps: answering the wrong one is worse than no box
  }

  /** True when this is an SMS chat with a plain phone number, so an answer can go as an SMS. */
  fun smsNumberFor(who: String, platformLabel: String): String? {
    if (platformLabel != "SMS") return null
    val number = who.filter { it != ' ' && it != '-' && it != '(' && it != ')' }
    return if (Regex("^\\+?[0-9]{8,15}$").matches(number)) number else null
  }

  // ---- the owner's on/off choice, remembered from the last check-in ----
  // The check-in answer already carries it; keeping it here means a typed
  // answer obeys "সব বন্ধ" even with no internet at that moment.

  fun rememberSwitches(ctx: Context, enabled: Boolean, emergencyStop: Boolean) {
    try {
      Store.prefs(ctx).edit()
        .putBoolean("va_all_on", enabled)
        .putBoolean("va_all_stopped", emergencyStop)
        .putLong("va_all_at", System.currentTimeMillis())
        .apply()
    } catch (_: Exception) {}
  }

  /** True only when the owner is known to have turned everything off. Unknown (never checked in) does not block his own typed answer. */
  fun everythingOff(ctx: Context): Boolean = try {
    val p = Store.prefs(ctx)
    p.contains("va_all_on") && (!p.getBoolean("va_all_on", true) || p.getBoolean("va_all_stopped", false))
  } catch (_: Exception) { false }

  // ---- pictures ----

  @Volatile private var logoCache: Bitmap? = null

  /** The full new app logo as a picture (the same icon the home screen shows). */
  fun logoBitmap(ctx: Context): Bitmap? {
    logoCache?.let { return it }
    val bmp = try {
      val drawable = ctx.packageManager.getApplicationIcon(ctx.packageName)
      if (drawable is BitmapDrawable && drawable.bitmap != null) drawable.bitmap
      else {
        val size = 192
        val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val cv = Canvas(b)
        drawable.setBounds(0, 0, size, size)
        drawable.draw(cv)
        b
      }
    } catch (_: Throwable) { null }
    if (bmp != null) logoCache = bmp
    return bmp
  }

  /** A round picture in the app colour with one white letter (never message words) — like a chat photo. */
  fun letterBitmap(letter: String, color: Int): Bitmap? = try {
    val size = 192
    val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val cv = Canvas(bmp)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = color
    cv.drawCircle(size / 2f, size / 2f, size / 2f, paint)
    paint.color = Color.WHITE
    paint.typeface = Typeface.DEFAULT_BOLD
    paint.textSize = 96f
    paint.textAlign = Paint.Align.CENTER
    val fm = paint.fontMetrics
    cv.drawText(letter, size / 2f, size / 2f - (fm.ascent + fm.descent) / 2f, paint)
    bmp
  } catch (_: Throwable) { null }

  // ---- WhatsApp-style opened panel ----

  /**
   * MessagingStyle: the opened panel shows the whole message as a chat bubble
   * under the person's name, exactly like WhatsApp. [ownText] adds the
   * owner's just-sent answer as his own bubble.
   */
  fun messagingStyle(who: String, letter: String, color: Int, incoming: String, at: Long, ownText: String? = null): Notification.Style {
    if (Build.VERSION.SDK_INT >= 28) {
      val sender = Person.Builder().setName(who).setKey(who).apply {
        letterBitmap(letter, color)?.let { setIcon(Icon.createWithBitmap(it)) }
      }.build()
      val me = Person.Builder().setName("আপনি").build()
      val style = Notification.MessagingStyle(me)
        .addMessage(incoming, at, sender)
      if (!ownText.isNullOrBlank()) style.addMessage(ownText, System.currentTimeMillis(), null as Person?)
      return style
    }
    @Suppress("DEPRECATION")
    val style = Notification.MessagingStyle("আপনি")
      .addMessage(incoming, at, who)
    if (!ownText.isNullOrBlank()) {
      @Suppress("DEPRECATION")
      style.addMessage(ownText, System.currentTimeMillis(), null as CharSequence?)
    }
    return style
  }

  // ---- the "উত্তর দিন" box ----

  /** Everything the answer receiver needs to send and to redraw the note afterwards. */
  class ReplyTarget(
    val alertId: String,
    val who: String,
    val platformLabel: String,
    val pkg: String,
    val mode: String,  // "box" = the chat app's own reply box, "sms" = plain SMS
    val incoming: String,
    val subText: String,
    val color: Int,
    val letter: String,
    val openPath: String,
  )

  fun replyAction(ctx: Context, smallIcon: Int, t: ReplyTarget): Notification.Action? {
    if (Build.VERSION.SDK_INT < 24) return null  // very old phones have no answer box in a note
    return try {
      val intent = Intent(ctx, NotifReplyReceiver::class.java).setAction(ACTION_REPLY)
        .putExtra("alert_id", t.alertId)
        .putExtra("who", t.who)
        .putExtra("platform", t.platformLabel)
        .putExtra("pkg", t.pkg)
        .putExtra("mode", t.mode)
        .putExtra("incoming", t.incoming)
        .putExtra("sub", t.subText)
        .putExtra("color", t.color)
        .putExtra("letter", t.letter)
        .putExtra("open", t.openPath)
      // The answer box fills the typed words into this intent, so it must stay changeable by the system.
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or
        (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
      val pi = PendingIntent.getBroadcast(ctx, ("notif-reply:" + t.alertId).hashCode(), intent, flags)
      val input = RemoteInput.Builder(KEY_REPLY).setLabel("এখানে উত্তর লিখুন").build()
      Notification.Action.Builder(Icon.createWithResource(ctx, smallIcon), "উত্তর দিন", pi)
        .addRemoteInput(input)
        .setAllowGeneratedReplies(false)
        .build()
    } catch (_: Exception) { null }
  }

  // ---- where a tap lands ----
  // One small vocabulary, shared with the server (alerts.OPEN_PAGES) and the
  // app (src/va/deepLink.ts): a bare page name from this allowlist,
  // "inbox?view=…" with a known view, or "contact?id=<uuid>" for that chat.
  // Anything else is invalid and the tap safely opens the app home instead —
  // never a crash, never an arbitrary route from a stray payload.
  private val OPEN_PAGES = setOf(
    "inbox", "alerts", "tasks", "digest", "health", "ai", "call-log",
    "followup", "pending", "tracking", "settings", "setup", "report",
    "login", "channels", "communication", "coex", "memory", "routine",
    "rules", "more", "profile", "about", "master-plan", "pc", "pc-approvals",
  )
  private val OPEN_INBOX_VIEWS = setOf(
    "waiting", "urgent", "held", "drafts", "vip", "family", "business",
    "personal", "social", "failed", "spam", "done", "all",
  )

  /** The path itself when it is a known destination, else null. */
  fun validOpenPath(openPath: String): String? {
    val p = openPath.trim().removePrefix("/")
    return when {
      p in OPEN_PAGES -> p
      Regex("""^contact\?id=[0-9a-fA-F-]{32,36}$""").matches(p) -> p
      p.startsWith("inbox?view=") && p.removePrefix("inbox?view=") in OPEN_INBOX_VIEWS -> p
      else -> null
    }
  }

  /**
   * Opens the alert's own place in the app (its chat, the tasks page, the
   * digest, …) — also when the app was fully closed: the deep-link intent
   * starts MainActivity (singleTask) and expo-router lands on that route.
   * An unknown or empty path just opens the app home. Same rule everywhere:
   * the alert tap, its "খুলুন" button, the group summary, the reply redraw.
   */
  fun openPendingIntent(ctx: Context, openPath: String, code: Int): PendingIntent? = try {
    val dest = validOpenPath(openPath)
    val intent = if (dest != null) {
      Intent(Intent.ACTION_VIEW, android.net.Uri.parse("sumonva://$dest")).setPackage(ctx.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    } else {
      ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
        ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    intent?.let { PendingIntent.getActivity(ctx, code, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
  } catch (_: Exception) { null }
}

/**
 * The owner typed an answer in the note itself. Send it the same way the
 * assistant's replies go (the chat app's own reply box, or SMS), obeying
 * "সব বন্ধ", then redraw the note honestly: his words as a sent bubble when
 * it went, or the plain reason plus his kept words when it did not.
 */
class NotifReplyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val ctx = context.applicationContext
    val typed = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(NotifUi.KEY_REPLY)?.toString()?.trim().orEmpty()
    val alertId = intent.getStringExtra("alert_id") ?: return
    val who = intent.getStringExtra("who") ?: ""
    val platform = intent.getStringExtra("platform") ?: ""
    val mode = intent.getStringExtra("mode") ?: "box"
    val incoming = intent.getStringExtra("incoming") ?: ""
    val sub = intent.getStringExtra("sub") ?: ""
    val color = intent.getIntExtra("color", NotifUi.BRAND)
    val letter = intent.getStringExtra("letter") ?: "ব"
    val openPath = intent.getStringExtra("open") ?: ""

    val pending = goAsync()
    Thread {
      try {
        val failure: String? = when {
          typed.isEmpty() -> "খালি উত্তর পাঠানো হয়নি।"
          NotifUi.everythingOff(ctx) ->
            "সব বন্ধ আছে, তাই উত্তর পাঠানো হয়নি। অ্যাপে গিয়ে সব চালু করে আবার পাঠান।"
          mode == "sms" -> sendSms(ctx, who, typed)
          else -> {
            // Look the chat up again at send time: the note may be old and
            // that chat's reply box may be gone from the phone by now.
            val key = NotifUi.replyKeyFor(who, platform)
            if (key != null && ReplyBoxes.send(ctx, key, typed)) null
            else "এই চ্যাটের উত্তর দেওয়ার জায়গাটা এখন ফোনে নেই, তাই উত্তর যায়নি। ওই অ্যাপটি খুলে নিজে উত্তর দিন, নয়তো তিনি আবার লিখলে এখান থেকে পাঠান।"
          }
        }
        if (failure == null) UrgentRepeat.stop(ctx, alertId)  // answered: the urgent reminder has done its job
        redraw(ctx, alertId, who, platform, mode, incoming, sub, color, letter, openPath, typed, failure)
      } catch (_: Exception) {
        try {
          redraw(ctx, alertId, who, platform, mode, incoming, sub, color, letter, openPath, typed,
            "উত্তর পাঠাতে গিয়ে সমস্যা হয়েছে, উত্তর যায়নি। অ্যাপটি খুলে আবার চেষ্টা করুন।")
        } catch (_: Exception) {}
      } finally { pending.finish() }
    }.start()
  }

  /** SMS answer under the same guard as every other SMS (plain number only, hourly limit). Null = sent. */
  private fun sendSms(ctx: Context, who: String, text: String): String? {
    val number = NotifUi.smsNumberFor(who, "SMS") ?: return "নম্বরটা ঠিকমতো বোঝা যায়নি, তাই SMS পাঠানো হয়নি।"
    PollService.smsGuard(ctx, number)?.let { return it }
    return try {
      val sms = if (Build.VERSION.SDK_INT >= 31) ctx.getSystemService(SmsManager::class.java)
        else @Suppress("DEPRECATION") SmsManager.getDefault()
      sms.sendMultipartTextMessage(number, null, sms.divideMessage(text), null, null)
      null
    } catch (e: Exception) {
      "SMS পাঠানো যায়নি। অ্যাপটি খুলে আবার চেষ্টা করুন।"
    }
  }

  /** Redraw the same note with the honest result. Quiet channel: the answer itself must not ring again. */
  private fun redraw(
    ctx: Context, alertId: String, who: String, platform: String, mode: String,
    incoming: String, sub: String, color: Int, letter: String, openPath: String,
    typed: String, failure: String?,
  ) {
    PollService.channels(ctx)
    val small = PollService.smallIcon(ctx)
    val open = NotifUi.openPendingIntent(ctx, openPath, ("open" + alertId).hashCode())
    val b = Notification.Builder(ctx, PollService.CH_NORMAL)
      .setSmallIcon(small).setColor(color).setShowWhen(true).setWhen(System.currentTimeMillis())
      .setContentTitle(who.ifBlank { "বার্তা" })
      .setSubText(sub)
      .setAutoCancel(true).setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_MESSAGE)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setPublicVersion(
        Notification.Builder(ctx, PollService.CH_NORMAL).setSmallIcon(small).setColor(color)
          .setContentTitle("নতুন বার্তা").build()
      )
    NotifUi.letterBitmap(letter, color)?.let { b.setLargeIcon(it) }
    if (open != null) b.setContentIntent(open)
    if (failure == null) {
      b.setContentText("আপনি: $typed")
      b.setStyle(NotifUi.messagingStyle(who, letter, color, incoming, System.currentTimeMillis(), ownText = typed))
    } else {
      // His words stay visible so nothing he typed is lost.
      val kept = if (typed.isNotBlank()) "\n\nআপনার লেখা উত্তর: $typed" else ""
      b.setContentText(failure)
      b.setStyle(Notification.BigTextStyle().bigText(failure + kept))
    }
    // He can answer again (or retry) from the same note.
    val pkg = if (mode == "box") NotifUi.replyKeyFor(who, platform)?.let { ReplyBoxes.pkgOf(it) } ?: "" else ""
    val canReply = if (mode == "sms") NotifUi.smsNumberFor(who, "SMS") != null else pkg.isNotEmpty()
    if (canReply) {
      NotifUi.replyAction(
        ctx, small,
        NotifUi.ReplyTarget(alertId, who, platform, pkg, mode, incoming, sub, color, letter, openPath)
      )?.let { b.addAction(it) }
    }
    open?.let {
      b.addAction(
        Notification.Action.Builder(Icon.createWithResource(ctx, small), "খুলুন", it).build()
      )
    }
    val nm = ctx.getSystemService(NotificationManager::class.java)
    nm.notify(alertId.hashCode(), b.build())
  }
}
