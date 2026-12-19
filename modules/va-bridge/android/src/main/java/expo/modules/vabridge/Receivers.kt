package expo.modules.vabridge

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Telephony
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.telephony.TelephonyManager

/** Bangla digits for owner-visible call labels ("২ মিনিট ৮ সেকেন্ড"); the server reads both kinds. */
private fun bn(v: Long): String = v.toString().map { if (it in '0'..'9') ('০'.code + (it - '0')).toChar() else it }.joinToString("")

/**
 * Listener health bookkeeping: when the system bound/unbound the notification listener and when it last
 * delivered an event, persisted in the same encrypted prefs as everything else so the facts survive a
 * process restart. Only a timestamp and an event kind are stored — never notification content or the
 * posting app. Bookkeeping must never break the listener, so every write is best-effort.
 */
object ListenerHealth {
  const val K_CONNECTED = "listener_connected"
  const val K_CONNECTED_AT = "listener_connected_at"
  const val K_DISCONNECTED_AT = "listener_disconnected_at"
  const val K_LAST_EVENT_AT = "listener_last_event_at"
  const val K_LAST_EVENT = "listener_last_event"
  // Posted/removed can fire many times a minute; persisting each one would churn encrypted storage for
  // no extra truth. One write a minute still proves the listener is alive; connect/disconnect always write.
  private const val EVENT_PERSIST_MIN_MS = 60_000L
  @Volatile private var lastEventPersistedAt = 0L

  fun connected(ctx: Context) {
    val now = System.currentTimeMillis()
    lastEventPersistedAt = now
    persist(ctx) {
      it.putBoolean(K_CONNECTED, true).putLong(K_CONNECTED_AT, now)
        .putLong(K_LAST_EVENT_AT, now).putString(K_LAST_EVENT, "connected")
    }
  }

  fun disconnected(ctx: Context) {
    val now = System.currentTimeMillis()
    lastEventPersistedAt = now
    persist(ctx) {
      it.putBoolean(K_CONNECTED, false).putLong(K_DISCONNECTED_AT, now)
        .putLong(K_LAST_EVENT_AT, now).putString(K_LAST_EVENT, "disconnected")
    }
  }

  /** A notification was posted/removed: proof the listener is receiving, whatever the filters later decide. */
  fun event(ctx: Context, kind: String) {
    val now = System.currentTimeMillis()
    if (now - lastEventPersistedAt < EVENT_PERSIST_MIN_MS) return
    lastEventPersistedAt = now
    persist(ctx) { it.putLong(K_LAST_EVENT_AT, now).putString(K_LAST_EVENT, kind) }
  }

  private fun persist(ctx: Context, edit: (android.content.SharedPreferences.Editor) -> Unit) {
    try {
      val e = Store.prefs(ctx.applicationContext).edit()
      edit(e)
      e.apply()
    } catch (_: Exception) {}
  }
}

/**
 * Reads the notifications of the chosen chat apps. Read-only: nothing here answers anybody.
 * The one thing it remembers is each chat's reply box, so that a reply the OWNER approves in the app can be sent through
 * it with one tap — the assistant never uses it on its own.
 */
class VaNotificationListener : NotificationListenerService() {
  // The reply boxes live only in memory. When the phone restarts the app, rebuild them from the chats still in the shade,
  // so an approved reply can still go out instead of "no reply box".
  override fun onListenerConnected() { instance = this; ListenerHealth.connected(applicationContext); ensureSync(); rescan() }

  // vivo (and other brands) silently drop BOOT_COMPLETED for apps without "auto-start", so after a restart sync never began
  // until the app was opened. The system itself binds this listener at boot, so it starts the sync service instead.
  private fun ensureSync() {
    try { if (Store.paired(applicationContext) && !PollService.alive) PollService.start(applicationContext) } catch (_: Exception) {}
  }
  // Android sometimes unbinds the listener on its own; ask to be bound again at once instead of silently missing messages.
  override fun onListenerDisconnected() {
    if (instance === this) instance = null
    ListenerHealth.disconnected(applicationContext)
    // Turned off in Settings (not just a restart): chat messages stop arriving, so the owner is told.
    try { if (!androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(applicationContext).contains(applicationContext.packageName)) Guard.report(applicationContext, "listener_off") } catch (_: Exception) {}
    try { NotificationListenerService.requestRebind(android.content.ComponentName(this, VaNotificationListener::class.java)) } catch (_: Exception) {}
  }

  fun rescan() {
    try {
      val ctx = applicationContext
      for (sbn in activeNotifications ?: return) {
        if (sbn.packageName !in Store.packages(ctx)) continue
        val n = sbn.notification ?: continue
        val (chat, group) = chatOf(n.extras ?: continue)
        if (chat.isNotEmpty()) rememberReplyBox(sbn.packageName, chat, n, group)
      }
    } catch (_: Exception) {}
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    ListenerHealth.event(applicationContext, "posted")
    val ctx = applicationContext
    try {
      if (!Store.paired(ctx) || sbn.packageName == ctx.packageName || sbn.packageName !in Store.packages(ctx)) return
      ensureSync()  // the phone killed the sync service? a new chat message brings it back
      val n = sbn.notification ?: return
      if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
      val extras = n.extras ?: return
      if (extras.getInt(Notification.EXTRA_PROGRESS_MAX, 0) > 0 || extras.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE, false)) return
      val rawTitle = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
      var text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim().orEmpty()
      // A photo notification sometimes carries only the picture, no words: still a photo from that person.
      if (text.isEmpty() && extras.containsKey(Notification.EXTRA_PICTURE)) text = "📷 Photo"
      // WhatsApp answered/outgoing calls: the ongoing call notification is the only trace Android
      // gives another app. Remember the session now; when that notification ends, WaCallTracker
      // queues an honest record (direction only when the text really said incoming/calling).
      if (sbn.packageName == "com.whatsapp" || sbn.packageName == "com.whatsapp.w4b") {
        val (waChat, waGroup) = chatOf(extras)
        WaCallTracker.posted(ctx, sbn, waChat, waGroup, text)
      }
      // Native replacement for MacroDroid: capture WhatsApp / Messenger missed call notifications before CATEGORY_CALL filter skips them.
      // (Was `(category == CALL || regex) && regex` — the category half could never change the
      // outcome, so it is dropped; the text itself must say "missed call". Category CALL alone
      // is NOT enough: a ringing/in-progress call would be misfiled as missed.)
      // N6 (2026-12-17): a CHAT that merely says "missed call" is not a call. Chat notifications carry
      // the conversation (MessagingStyle EXTRA_MESSAGES); a missed-call notice does not. Also the call
      // words must START the text and the text must be short (e.g. "Missed voice call at 10:30").
      val isChatStyle = (extras.getParcelableArray(Notification.EXTRA_MESSAGES)?.isNotEmpty() == true)
      val looksLikeCall = !isChatStyle && text.length <= 80 && MISSED_CALL_START.containsMatchIn(text)
      if (rawTitle.isNotEmpty() && text.isNotEmpty() && !MISSED_SUMMARY.containsMatchIn(rawTitle) && looksLikeCall && MISSED_CALL_NOTIF.containsMatchIn(text)) {
        val (callChat, _) = chatOf(extras)
        if (callChat.isNotEmpty() && callChat.lowercase() !in SELF_NAMES) {
          val mcKey = "${sbn.packageName}|$callChat|${sbn.postTime / 60000}"
          if (!Outbox.duplicate("mc|$mcKey")) {
            // Keep voice vs video honest: the notification text is the only place that says which.
            val mcLabel = if (text.contains("video", ignoreCase = true) || text.contains("ভিডিও")) "[মিসড ভিডিও কল]" else "[মিসড কল]"
            val mcItem = item("call", "notif", callChat, sbn.packageName, mcLabel, "mc:" + sha(mcKey), null, false,
              direction = "in", kind = "call", atMs = sbn.postTime)
            persistExec.execute {
              try {
                Outbox.add(ctx, mcItem)
                flushExec.execute { Awake.hold(ctx, 30_000, "call") { Outbox.flush(ctx) } }
              } catch (_: Exception) {}
            }
          }
        }
        return
      }
      // Not a message: a running/ongoing notification (backups, calls in progress, music, downloads) or one with a progress bar.
      if (n.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_FOREGROUND_SERVICE or Notification.FLAG_NO_CLEAR) != 0) return
      if (n.category in NOT_MESSAGE_CATEGORIES) return
      if (rawTitle.isEmpty() || text.isEmpty() || SUMMARY.matches(text) || SYSTEM_TEXT.containsMatchIn(text)) return  // "3 new messages", "Preparing backup" are not messages
      if (MISSED_SUMMARY.containsMatchIn(rawTitle)) return  // "3 missed voice calls" is a count, not a person
      if (rawTitle.equals(appLabel(ctx, sbn.packageName), ignoreCase = true) && text.length < 40) return  // the app talking about itself

      val (chat, group) = chatOf(extras)
      if (chat.isEmpty() || chat.lowercase() in SELF_NAMES || rawTitle.lowercase() in SELF_NAMES) return
      rememberReplyBox(sbn.packageName, chat, n, group)

      // Check if the owner himself just replied in this chat app (so server clears urgent alerts & marks handled)
      val selfMsg = lastSelfMessageOf(extras)
      if (selfMsg != null && !ReplyBoxes.wasJustSent(selfMsg.first)) {
        val selfKey = "${sbn.packageName}|$chat|self|${selfMsg.first}|${selfMsg.second / 60000}"
        if (!Outbox.duplicate(selfKey)) {
          val extSelf = "sr:" + sha(selfKey)
          val selfItem = item("self_replied", "notif", chat, sbn.packageName, selfMsg.first, extSelf, null, group)
          persistExec.execute {
            try {
              Outbox.add(ctx, selfItem)
              flushExec.execute { Awake.hold(ctx, 30_000, "notif") { Outbox.flush(ctx) } }
            } catch (_: Exception) {}
          }
        }
      }

      // Several messages often arrive in ONE notification: read each of them, not only the last line.
      val list = messagesOf(extras)
      val items = if (list.isNotEmpty()) list else listOf(Triple(if (group) rawTitle.substringAfter(": ", "") else "", text, sbn.postTime))
      val toAdd = ArrayList<org.json.JSONObject>()
      for ((who, body, at) in items) {
        if (who.trim().lowercase() in SELF_NAMES || ReplyBoxes.wasJustSent(body)) continue
        val line = if (group && who.isNotBlank() && !body.startsWith(who)) "$who: $body" else body
        if (line.isBlank() || SYSTEM_TEXT.containsMatchIn(line) || ReplyBoxes.wasJustSent(line)) continue
        if (Outbox.duplicate("${sbn.packageName}|$chat|$line|${at / 60000}")) continue
        val ext = "n:" + sha("${sbn.packageName}|$chat|$line|${at / 60000}")
        val msgItem = item("msg", "notif", chat, sbn.packageName, line, ext, null, group)
        // A WhatsApp voice note: wait a few seconds for WhatsApp to save the audio, send it along to be turned into text.
        val vSecs = if ((sbn.packageName == "com.whatsapp" || sbn.packageName == "com.whatsapp.w4b") && VoiceNotes.allowed()) VoiceNotes.seconds(body) else null
        if (vSecs != null) {
          VoiceNotes.attachThenQueue(ctx, sbn.packageName, at, vSecs, msgItem) { ready ->
            persistExec.execute {
              try {
                Outbox.add(ctx, ready)
                flushExec.execute { Awake.hold(ctx, 30_000, "notif") { Outbox.flush(ctx) } }
              } catch (_: Exception) {}
            }
          }
          continue
        }
        // A photo / video / document: the picture inside the notification (any app), or WhatsApp's own saved file.
        val mKind = VoiceNotes.mediaKind(body) ?: if (text == "📷 Photo") "image" else null
        if (mKind != null) {
          val pic = if (mKind == "image") VoiceNotes.notificationPicture(ctx, extras) else null
          if (pic != null) {
            VoiceNotes.putMedia(msgItem, mKind, pic)
          } else if ((sbn.packageName == "com.whatsapp" || sbn.packageName == "com.whatsapp.w4b") && VoiceNotes.allowed()) {
            VoiceNotes.attachMediaThenQueue(ctx, sbn.packageName, mKind, at, msgItem) { ready ->
              persistExec.execute {
                try {
                  Outbox.add(ctx, ready)
                  flushExec.execute { Awake.hold(ctx, 30_000, "notif") { Outbox.flush(ctx) } }
                } catch (_: Exception) {}
              }
            }
            continue
          }
        }
        toAdd.add(msgItem)
      }
      // Storing and uploading can wait for the disk/network: do it on one ordered background thread so this callback returns at once.
      if (toAdd.isNotEmpty()) persistExec.execute {
        try {
          for (it in toAdd) Outbox.add(ctx, it)
          flushExec.execute { Awake.hold(ctx, 30_000, "notif") { Outbox.flush(ctx) } }  // upload at once, even if the screen is off
        } catch (_: Exception) {}
      }
    } catch (_: Exception) {
      // A broken notification must never crash the listener.
    }
  }

  /**
   * A chat notification was dismissed (swiped away, or the chat was opened). This is NOT proof that the message was read,
   * only a hint, so the server gets a "seen" item and decides what it means. Same filters as onNotificationPosted.
   */
  override fun onNotificationRemoved(sbn: StatusBarNotification) {
    ListenerHealth.event(applicationContext, "removed")
    val ctx = applicationContext
    try {
      if (!Store.paired(ctx) || sbn.packageName == ctx.packageName || sbn.packageName !in Store.packages(ctx)) return
      val n = sbn.notification ?: return
      // A WhatsApp call notification ending = the call ended (or never connected).
      // This must run before the ongoing-notification filter below drops it.
      if (sbn.packageName == "com.whatsapp" || sbn.packageName == "com.whatsapp.w4b") {
        val callText = (n.extras?.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: n.extras?.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim().orEmpty()
        WaCallTracker.removed(ctx, sbn, callText)
      }
      if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
      if (n.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_FOREGROUND_SERVICE or Notification.FLAG_NO_CLEAR) != 0) return
      val extras = n.extras ?: return
      if (extras.getInt(Notification.EXTRA_PROGRESS_MAX, 0) > 0 || extras.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE, false)) return
      if (n.category in NOT_MESSAGE_CATEGORIES) return
      val rawTitle = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
      val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim().orEmpty()
      if (rawTitle.isEmpty() || text.isEmpty() || SUMMARY.matches(text) || SYSTEM_TEXT.containsMatchIn(text)) return
      if (MISSED_SUMMARY.containsMatchIn(rawTitle)) return
      if (rawTitle.equals(appLabel(ctx, sbn.packageName), ignoreCase = true) && text.length < 40) return

      val (chat, _) = chatOf(extras)
      if (chat.isEmpty()) return
      val minute = System.currentTimeMillis() / 60000
      val key = "${sbn.packageName}|$chat|$minute"
      if (Outbox.duplicate("seen|$key")) return  // one "seen" per chat per minute
      val seen = item("seen", "notif", chat, sbn.packageName, "", "s:" + sha(key), null, false)
      persistExec.execute {
        try {
          Outbox.add(ctx, seen)
          flushExec.execute { Awake.hold(ctx, 30_000, "notif") { Outbox.flush(ctx) } }
        } catch (_: Exception) {}
      }
    } catch (_: Exception) {
      // A broken notification must never crash the listener.
    }
  }

  private fun rememberReplyBox(pkg: String, sender: String, n: Notification, group: Boolean = false) {
    val action = n.actions?.firstOrNull { a -> a.remoteInputs?.isNotEmpty() == true } ?: return
    ReplyBoxes.put("notif:${pkg.take(30)}:$sender", action.actionIntent, action.remoteInputs, group)
  }

  /** Returns (text, time) of the newest message sent by the owner ("You" / selfPerson) inside this chat notification, if any. */
  private fun lastSelfMessageOf(extras: Bundle): Pair<String, Long>? = try {
    @Suppress("DEPRECATION") val arr = extras.getParcelableArray(Notification.EXTRA_MESSAGES) ?: return null
    val since = System.currentTimeMillis() - 10 * 60_000L
    @Suppress("DEPRECATION")
    val selfPerson = if (Build.VERSION.SDK_INT >= 28) extras.getParcelable<android.app.Person>(Notification.EXTRA_MESSAGING_PERSON)?.name?.toString()?.trim()?.lowercase().orEmpty() else ""
    Notification.MessagingStyle.Message.getMessagesFromBundleArray(arr)
      .filter {
        val s = it.senderPerson?.name?.toString()?.trim()?.lowercase().orEmpty()
        it.timestamp >= since && !it.text.isNullOrBlank() && (s in SELF_NAMES || (selfPerson.isNotEmpty() && s == selfPerson))
      }
      .maxByOrNull { it.timestamp }
      ?.let { it.text.toString().trim() to it.timestamp }
  } catch (_: Exception) { null }

  /** (sender, text, time) of every message inside a chat notification, newest last; only today's, so old ones are not re-sent. */
  private fun messagesOf(extras: Bundle): List<Triple<String, String, Long>> = try {
    @Suppress("DEPRECATION") val arr = extras.getParcelableArray(Notification.EXTRA_MESSAGES) ?: emptyArray()
    val since = System.currentTimeMillis() - 24 * 3600_000L
    @Suppress("DEPRECATION")
    val selfPerson = if (Build.VERSION.SDK_INT >= 28) extras.getParcelable<android.app.Person>(Notification.EXTRA_MESSAGING_PERSON)?.name?.toString()?.trim()?.lowercase().orEmpty() else ""
    Notification.MessagingStyle.Message.getMessagesFromBundleArray(arr)
      .filter {
        val s = it.senderPerson?.name?.toString()?.trim()?.lowercase().orEmpty()
        it.timestamp >= since && !it.text.isNullOrBlank() && s !in SELF_NAMES && (selfPerson.isEmpty() || s != selfPerson)
      }
      .map { Triple(it.senderPerson?.name?.toString() ?: "", it.text.toString().trim(), it.timestamp) }
      .takeLast(20)
  } catch (_: Exception) { emptyList() }

  /** One stable name per chat (and whether it is a group): "Team (2 messages): ~ Rahim" must stay "Team", or every new count becomes a new person. */
  private fun chatOf(extras: Bundle): Pair<String, Boolean> {
    val raw = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val convo = if (Build.VERSION.SDK_INT >= 28) extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()?.trim().orEmpty() else ""
    val group = Build.VERSION.SDK_INT >= 28 && (extras.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false) || convo.isNotBlank())
    val name = (if (convo.isNotBlank()) convo else raw).replace(COUNT, "").trim().take(60)
    return name to group
  }

  private fun appLabel(ctx: Context, pkg: String): String = try { ctx.packageManager.getApplicationLabel(ctx.packageManager.getApplicationInfo(pkg, 0)).toString() } catch (_: Exception) { "" }

  companion object {
    @Volatile var instance: VaNotificationListener? = null
    private val persistExec = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val flushExec = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val SELF_NAMES = setOf("you", "আপনি", "me", "আমি")
    private val NOT_MESSAGE_CATEGORIES = setOf(Notification.CATEGORY_PROGRESS, Notification.CATEGORY_SERVICE, Notification.CATEGORY_SYSTEM, Notification.CATEGORY_STATUS,
      Notification.CATEGORY_TRANSPORT, Notification.CATEGORY_CALL, Notification.CATEGORY_ALARM, Notification.CATEGORY_RECOMMENDATION, Notification.CATEGORY_PROMO, Notification.CATEGORY_NAVIGATION)
    private val SYSTEM_TEXT = Regex("(preparing|creating|restoring|uploading|backup|checking for new messages|waiting for network|connecting|syncing|end-to-end encrypted|\\d+%|ব্যাকআপ)", RegexOption.IGNORE_CASE)
    private val MISSED_SUMMARY = Regex("^\\d+\\s+missed\\s+(voice\\s+|video\\s+|audio\\s+)?calls?", RegexOption.IGNORE_CASE)
    private val MISSED_CALL_NOTIF = Regex("(missed\\s+(?:voice\\s+|video\\s+|audio\\s+|group\\s+)?call|মিসড\\s*(?:অডিও|ভয়েস|ভয়েস|ভিডিও)?\\s*কল)", RegexOption.IGNORE_CASE)
    private val MISSED_CALL_START = Regex("^\\s*(?:\\d+\\s+)?(missed\\s+(?:voice\\s+|video\\s+|audio\\s+|group\\s+)?call|মিসড\\s*(?:অডিও|ভয়েস|ভয়েস|ভিডিও)?\\s*কল)", RegexOption.IGNORE_CASE)
    private val COUNT = Regex("\\s*\\(\\d+\\s+[^)]*\\)(:.*)?$")  // " (2 messages): ~ Rahim" -> ""
    private val SUMMARY = Regex("^\\d+\\s+(new\\s+)?(messages?|chats?|conversations?).*", RegexOption.IGNORE_CASE)
  }
}

/**
 * WhatsApp answered/outgoing call records from notifications — the only trace Android
 * allows another app to see. A call session is remembered (encrypted prefs, so a process
 * kill mid-call keeps it) from the ringing/ongoing call notification; when that exact
 * notification is removed the call is over and one honest record is queued:
 * direction "in" only if the text said incoming, "out" only if it said calling,
 * otherwise "unknown" (joined mid-call). Duration is approximate (notification
 * lifetime), and the label says প্রায়. An incoming ring that never connected queues
 * nothing here — the missed-call notification path already covers it.
 * Limit, honestly: if WhatsApp shows no call notification (owner turned them off,
 * or the call happened on another linked device), there is nothing to record.
 */
object WaCallTracker {
  private const val KEY = "wa_call_sessions"
  private val MISSED = Regex("(missed\\s+(?:voice\\s+|video\\s+|audio\\s+|group\\s+)?call|মিসড\\s*(?:অডিও|ভয়েস|ভয়েস|ভিডিও)?\\s*কল)", RegexOption.IGNORE_CASE)
  private val CALL_WORDS = Regex("(voice call|video call|incoming call|ongoing call|calling|ভয়েস কল|ভিডিও কল|কল আসছে|কল করা হচ্ছে)", RegexOption.IGNORE_CASE)
  private val INCOMING = Regex("(incoming|কল আসছে|ইনকামিং)", RegexOption.IGNORE_CASE)
  private val CALLING = Regex("(calling|dialing|কল করা হচ্ছে|রিং হচ্ছে)", RegexOption.IGNORE_CASE)
  private val ONGOING = Regex("(ongoing|চলমান)", RegexOption.IGNORE_CASE)
  private val CLOCK = Regex("\\b\\d{1,2}:\\d{2}(?::\\d{2})?\\b")
  private val SELF = setOf("you", "আপনি", "me", "আমি", "whatsapp", "whatsapp business")

  private fun keyOf(sbn: StatusBarNotification): String = sbn.key ?: "${sbn.packageName}|${sbn.id}|${sbn.tag}"

  @Synchronized
  fun posted(ctx: Context, sbn: StatusBarNotification, chat: String, group: Boolean, text: String) {
    try {
      val n = sbn.notification ?: return
      if (chat.isBlank() || chat.lowercase() in SELF || text.isBlank() || MISSED.containsMatchIn(text)) return
      val extras = n.extras ?: return
      val chronometer = extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER, false)
      // Strict on purpose: a chat message saying "calling you later" must never become a call.
      // A real WhatsApp call notification is category CALL, has a chronometer, or is ongoing.
      val ongoingFlag = n.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_NO_CLEAR) != 0
      val isCall = n.category == Notification.CATEGORY_CALL || chronometer || (ongoingFlag && CALL_WORDS.containsMatchIn(text))
      if (!isCall) return
      val ongoing = chronometer || ONGOING.containsMatchIn(text) || (CALL_WORDS.containsMatchIn(text) && CLOCK.containsMatchIn(text))
      val dir = when {
        INCOMING.containsMatchIn(text) -> "in"
        CALLING.containsMatchIn(text) -> "out"
        else -> "unknown"
      }
      val all = load(ctx)
      prune(all)
      val k = keyOf(sbn)
      val s = all.optJSONObject(k) ?: org.json.JSONObject()
        .put("pkg", sbn.packageName).put("chat", chat.take(60)).put("group", group)
        .put("firstAt", sbn.postTime).put("dir", "unknown").put("ongoingAt", 0L).put("video", false)
      if (s.optString("dir", "unknown") == "unknown" && dir != "unknown") s.put("dir", dir)
      if (text.contains("video", ignoreCase = true) || text.contains("ভিডিও")) s.put("video", true)
      if (ongoing && s.optLong("ongoingAt", 0L) == 0L) {
        // The notification's own "when" is the call start on WhatsApp; trust it only when sane.
        val whenMs = n.`when`
        s.put("ongoingAt", if (whenMs in (sbn.postTime - 4 * 3600_000L)..sbn.postTime) whenMs else sbn.postTime)
      }
      all.put(k, s)
      save(ctx, all)
    } catch (_: Exception) {}
  }

  @Synchronized
  fun removed(ctx: Context, sbn: StatusBarNotification, text: String) {
    try {
      val all = load(ctx)
      val k = keyOf(sbn)
      val s = all.optJSONObject(k) ?: return
      all.remove(k)
      save(ctx, all)
      val chat = s.optString("chat")
      val pkg = s.optString("pkg", sbn.packageName)
      val dir = s.optString("dir", "unknown")
      val firstAt = s.optLong("firstAt", sbn.postTime)
      val ongoingAt = s.optLong("ongoingAt", 0L)
      val video = s.optBoolean("video", false) || text.contains("video", ignoreCase = true) || text.contains("ভিডিও")
      val now = System.currentTimeMillis()
      if (chat.isBlank() || now - firstAt > 6 * 3600_000L) return  // too old to trust
      val kindWord = if (video) "ভিডিও কল" else "কল"
      val (label, durSec) = when {
        ongoingAt > 0L -> {
          val dur = ((now - ongoingAt) / 1000).coerceIn(0L, 4 * 3600L)
          val who = when (dir) {
            "in" -> "WhatsApp $kindWord ধরেছিলেন"
            "out" -> "আপনি WhatsApp $kindWord করেছেন"
            else -> "WhatsApp $kindWord হয়েছে"
          }
          "[$who · কথা: প্রায় ${durLabel(dur)}]" to dur
        }
        dir == "out" -> "[আপনি WhatsApp $kindWord করেছেন · কথা হয়নি]" to 0L
        else -> return  // incoming ring, never connected: the missed-call path covers it
      }
      val ext = "wc:" + sha("$pkg|$chat|${firstAt / 60000}")
      val record = item("record", "notif", chat, pkg, label, ext, null, s.optBoolean("group", false),
        direction = dir, kind = "call", durationSec = durSec, atMs = firstAt)
      Thread {
        try {
          Outbox.add(ctx, record)
          Awake.hold(ctx, 25_000, "wa-call") { Outbox.flush(ctx) }
        } catch (_: Exception) {}
      }.start()
    } catch (_: Exception) {}
  }

  private fun durLabel(sec: Long): String {
    val m = sec / 60
    val s = sec % 60
    return when {
      m > 0 && s > 0 -> "${bn(m)} মিনিট ${bn(s)} সেকেন্ড"
      m > 0 -> "${bn(m)} মিনিট"
      else -> "${bn(s)} সেকেন্ড"
    }
  }

  private fun load(ctx: Context): org.json.JSONObject =
    try { org.json.JSONObject(Store.prefs(ctx).getString(KEY, "{}") ?: "{}") } catch (_: Exception) { org.json.JSONObject() }

  private fun save(ctx: Context, all: org.json.JSONObject) {
    try { Store.prefs(ctx).edit().putString(KEY, all.toString()).apply() } catch (_: Exception) {}
  }

  private fun prune(all: org.json.JSONObject) {
    val cutoff = System.currentTimeMillis() - 6 * 3600_000L
    val dead = ArrayList<String>()
    val keys = all.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      if ((all.optJSONObject(k)?.optLong("firstAt", 0L) ?: 0L) < cutoff) dead.add(k)
    }
    for (k in dead) all.remove(k)
  }
}

object ReplyBoxes {
  private class Box(val intent: PendingIntent, val inputs: Array<RemoteInput>, val group: Boolean = false)

  private val boxes = LinkedHashMap<String, Box>()  // oldest first, so the 200-box limit drops the oldest chat
  private val recentSent = ArrayDeque<Pair<String, Long>>()

  @Synchronized fun wasJustSent(text: String): Boolean {
    val clean = text.trim()
    if (clean.isEmpty()) return false
    val cutoff = System.currentTimeMillis() - 60_000L
    while (recentSent.isNotEmpty() && recentSent.first().second < cutoff) recentSent.removeFirst()
    return recentSent.any { (sent, _) -> clean == sent || (clean.length >= 16 && (sent.contains(clean) || clean.contains(sent))) }
  }

  // The server knows a chat as "notif:<app>:<name>" cut to 80 characters (and trimmed); the phone must use exactly the same key,
  // or a long chat name never finds its reply box again.
  private fun norm(key: String) = key.trim().take(80).trim()

  @Synchronized fun put(key: String, intent: PendingIntent, inputs: Array<RemoteInput>, group: Boolean = false) { val k = norm(key); boxes.remove(k); boxes[k] = Box(intent, inputs, group); if (boxes.size > 200) boxes.remove(boxes.keys.first()) }

  /** The app part of a reply-box key ("notif:<app>:<name>"). */
  fun pkgOf(key: String): String = key.removePrefix("notif:").substringBefore(':')

  /**
   * Live reply boxes for one person's chat (never a group chat), for answering
   * straight from our own note. The name must match the chat name; a phone
   * number also matches the same number written another way (+880… / 01…).
   */
  @Synchronized fun keysFor(who: String): List<String> {
    val want = who.trim()
    if (want.isEmpty()) return emptyList()
    val wantDigits = want.filter { it.isDigit() }
    return boxes.entries.filter { (key, box) ->
      if (box.group) return@filter false
      val name = key.removePrefix("notif:").substringAfter(':', "")
      if (name.equals(want, ignoreCase = true)) return@filter true
      val digits = name.filter { it.isDigit() }
      wantDigits.length >= 10 && digits.length >= 10 && digits.takeLast(10) == wantDigits.takeLast(10)
    }.map { it.key }
  }

  /** True if this chat currently has a live notification reply box (rescans active notifications once if needed). */
  fun hasOrRescan(key: String): Boolean {
    if (!has(key)) VaNotificationListener.instance?.rescan()
    return has(key)
  }

  /** Sends text through the chat app's own reply box. False when that chat has no reply box right now. */
  fun send(ctx: Context, key: String, text: String): Boolean {
    if (!has(key)) VaNotificationListener.instance?.rescan()  // not in memory: look at the chats in the shade once more
    return sendNow(ctx, key, text)
  }

  @Synchronized private fun has(key: String) = boxes.containsKey(norm(key))

  @Synchronized private fun sendNow(ctx: Context, key: String, text: String): Boolean {
    val box = boxes[norm(key)] ?: return false
    return try {
      val data = Bundle()
      for (input in box.inputs) data.putCharSequence(input.resultKey, text)
      val fill = Intent()
      RemoteInput.addResultsToIntent(box.inputs, fill, data)
      box.intent.send(ctx, 0, fill)
      val clean = text.trim()
      if (clean.isNotEmpty()) {
        recentSent.addLast(clean to System.currentTimeMillis())
        if (recentSent.size > 12) recentSent.removeFirst()
      }
      true
    } catch (_: Exception) { false }
  }
}

private const val SMS_OFF = true

class SmsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (SMS_OFF || !Store.paired(context)) return  // owner 2026-12-17: only WhatsApp Business — SMS is not read
    val pending = goAsync()
    Thread {
      try {
        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return@Thread
        parts.groupBy { it.originatingAddress ?: "অজানা" }.forEach { (from, msgs) ->
          val body = msgs.joinToString("") { it.messageBody ?: "" }
          val at = msgs.first().timestampMillis
          Outbox.add(context, item("msg", "sms", from, null, body, "s:" + sha("$from|$at|$body"), contactName(context, from)))
        }
        Outbox.flush(context)
      } catch (_: Exception) {
      } finally { pending.finish() }
    }.start()
  }
}

/** A call that rang and was never answered becomes a "missed call" message from that number. */
class CallReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED || !Store.paired(context)) return
    // The ring state is kept in the encrypted prefs too, so a process kill between "ringing" and "hung up" does not lose the missed call.
    val p = Store.prefs(context)
    val now = System.currentTimeMillis()
    var since = p.getLong(K_SINCE, 0L)
    val wasAnsweredPrev = p.getBoolean(K_ANSWERED, false)
    val staleLimit = if (wasAnsweredPrev) 4 * 60 * 60_000L else 2 * 60_000L
    if (since != 0L && now - since > staleLimit) { since = 0L; p.edit().remove(K_SINCE).remove(K_NUMBER).remove(K_ANSWERED).apply() }  // too old to trust
    when (intent.getStringExtra(TelephonyManager.EXTRA_STATE)) {
      TelephonyManager.EXTRA_STATE_RINGING -> {
        val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
        val e = p.edit()
        if (!number.isNullOrEmpty()) e.putString(K_NUMBER, number)
        if (since == 0L) e.putLong(K_SINCE, now)
        e.putBoolean(K_ANSWERED, false).apply()
      }
      TelephonyManager.EXTRA_STATE_OFFHOOK -> {
        val e = p.edit().putBoolean(K_ANSWERED, true)
        if (since == 0L) e.putLong(K_SINCE, now)
        e.apply()
      }
      TelephonyManager.EXTRA_STATE_IDLE -> {
        if (since != 0L) {
          val wasAnswered = p.getBoolean(K_ANSWERED, false)
          val guess = p.getString(K_NUMBER, null)
          val ctx = context.applicationContext
          val pending = goAsync()
          Thread {
            try {
              // The phone's own call log is the truth: it knows the number, whether missed/rejected, and exact talk duration.
              Thread.sleep(2500)  // the call log is written a moment after the line goes idle
              var log = lastCallSince(ctx, since - 30_000L)
              val canRead = androidx.core.content.ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.READ_CALL_LOG) ==
                android.content.pm.PackageManager.PERMISSION_GRANTED
              if ((log == null || log.type == UNREADABLE) && canRead) { Thread.sleep(3000); log = lastCallSince(ctx, since - 30_000L) }  // slow phones write it late
              val missed = when {
                log == null -> !wasAnswered && !canRead
                log.type == UNREADABLE -> !wasAnswered
                else -> log.type == android.provider.CallLog.Calls.MISSED_TYPE || log.type == android.provider.CallLog.Calls.REJECTED_TYPE
              }
              val durSec = log?.durSec ?: 0L
              var queued = false
              val logNumber = log?.number?.takeIf { it.isNotBlank() }?.trim()
              when {
                missed -> {
                  val from = logNumber ?: guess ?: "অজানা নম্বর"
                  Outbox.add(ctx, item("call", "sms", from, null, "", "c:" + sha("$from|$since"), contactName(ctx, from),
                    direction = "in", kind = "call", durationSec = 0L, atMs = log?.dateMs ?: since))
                  queued = true
                }
                // The owner's own outgoing SIM call: a record, never filed as an incoming talked call.
                log != null && log.type == android.provider.CallLog.Calls.OUTGOING_TYPE && logNumber != null -> {
                  val label = if (durSec > 0L) "[আপনি কল করেছেন · কথা: ${durLabel(durSec)}]" else "[আপনি কল করেছেন · কথা হয়নি]"
                  Outbox.add(ctx, item("record", "sms", logNumber, null, label,
                    "oc:" + sha("$logNumber|${log.dateMs}"), contactName(ctx, logNumber),
                    direction = "out", kind = "call", durationSec = durSec, atMs = log.dateMs))
                  queued = true
                }
                log != null && log.type == android.provider.CallLog.Calls.BLOCKED_TYPE && logNumber != null -> {
                  Outbox.add(ctx, item("record", "sms", logNumber, null, "[ব্লক করা কল]",
                    "bc:" + sha("$logNumber|${log.dateMs}"), contactName(ctx, logNumber),
                    direction = "in", kind = "call", durationSec = 0L, atMs = log.dateMs))
                  queued = true
                }
                durSec > 0L && logNumber != null -> {
                  // Incoming call the owner answered (or answered on another device).
                  Outbox.add(ctx, item("call", "sms", logNumber, null, "[কল ধরেছিলেন · কথা: ${durLabel(durSec)}]",
                    "cd:" + sha("$logNumber|$since|$durSec"), contactName(ctx, logNumber),
                    direction = "in", kind = "call", durationSec = durSec, atMs = log?.dateMs ?: since))
                  queued = true
                }
              }
              if (queued) {
                Awake.hold(ctx, 25_000, "call-flush") { Outbox.flush(ctx) }
              }
            } catch (_: Exception) {
            } finally { pending.finish() }
          }.start()
        }
        p.edit().remove(K_SINCE).remove(K_NUMBER).remove(K_ANSWERED).apply()
      }
    }
  }

  companion object {
    /** One call-log row: who, which kind (incoming/outgoing/missed/…), talk seconds, and when it started. */
    class LogEntry(val number: String?, val type: Int, val durSec: Long, val dateMs: Long)

    /** Newest call-log entry since `fromMs`, or null when none; type UNREADABLE when the log cannot be read. */
    fun lastCallSince(ctx: Context, fromMs: Long): LogEntry? = try {
      ctx.contentResolver.query(
        android.provider.CallLog.Calls.CONTENT_URI,
        arrayOf(android.provider.CallLog.Calls.NUMBER, android.provider.CallLog.Calls.TYPE,
          android.provider.CallLog.Calls.DURATION, android.provider.CallLog.Calls.DATE),
        "${android.provider.CallLog.Calls.DATE} >= ?", arrayOf(fromMs.toString()), "${android.provider.CallLog.Calls.DATE} DESC"
      )?.use { c ->
        if (c.moveToFirst()) LogEntry(c.getString(0), c.getInt(1), c.getLong(2), c.getLong(3)) else null
      }
    } catch (_: Exception) { LogEntry(null, UNREADABLE, 0L, 0L) }  // a read error is "unknown", never "no call happened"

    fun durLabel(sec: Long): String {
      val m = sec / 60
      val s = sec % 60
      return when {
        m > 0 && s > 0 -> "${bn(m)} মিনিট ${bn(s)} সেকেন্ড"
        m > 0 -> "${bn(m)} মিনিট"
        else -> "${bn(s)} সেকেন্ড"
      }
    }

    const val UNREADABLE = -1
    private const val K_SINCE = "ring_since"
    private const val K_NUMBER = "ring_number"
    private const val K_ANSWERED = "ring_answered"
  }
}

/**
 * Catch-up sync for what no broadcast announces: SMS the owner sent from the phone's
 * own SMS app (there is no "SMS sent" broadcast for other apps — the sent box in the
 * SMS store is the truth, needs READ_SMS) and SIM calls from the call log (needs
 * READ_CALL_LOG), including outgoing calls and any call the receiver missed while
 * the process was dead. Watermarks in encrypted prefs; first run looks back 48 h
 * only, at most 50 rows of each kind per pass, oldest first, so a big store can
 * never flood the queue. Every row carries a hashed ext_id and the server also
 * dedupes twins (receiver vs sync, app-sent SMS vs store), so re-reading the
 * watermark boundary is harmless. Runs from the poll loop about once a minute.
 * Honest limits: no READ_SMS = no outgoing-SMS records; no READ_CALL_LOG = no
 * outgoing-call records (incoming missed/answered still work from the receiver).
 */
object PhoneSync {
  private const val K_SMS_WM = "sync_sms_out_wm"
  private const val K_CALL_WM = "sync_call_wm"
  private const val LOOKBACK_MS = 48 * 3600_000L
  private const val MAX_PER_PASS = 50
  @Volatile private var lastRunAt = 0L

  /** Throttled entry point for the poll loop. Returns how many records were queued. */
  @Synchronized
  fun maybeSync(ctx: Context): Int {
    val now = System.currentTimeMillis()
    if (now - lastRunAt < 60_000L || !Store.paired(ctx)) return 0
    lastRunAt = now
    var queued = 0
    try { queued += syncSentSms(ctx) } catch (_: Exception) {}
    try { queued += syncCallLog(ctx) } catch (_: Exception) {}
    return queued
  }

  private fun granted(ctx: Context, perm: String): Boolean =
    androidx.core.content.ContextCompat.checkSelfPermission(ctx, perm) == android.content.pm.PackageManager.PERMISSION_GRANTED

  private fun watermark(ctx: Context, key: String): Long {
    val wm = Store.prefs(ctx).getLong(key, 0L)
    return if (wm > 0L) wm else System.currentTimeMillis() - LOOKBACK_MS
  }

  private fun syncSentSms(ctx: Context): Int {
    if (!granted(ctx, android.Manifest.permission.READ_SMS)) return 0  // watermark stays: granting later still catches 48 h
    val wm = watermark(ctx, K_SMS_WM)
    var queued = 0
    var newest = wm
    ctx.contentResolver.query(
      android.provider.Telephony.Sms.CONTENT_URI,
      arrayOf(android.provider.Telephony.Sms.ADDRESS, android.provider.Telephony.Sms.BODY, android.provider.Telephony.Sms.DATE),
      "${android.provider.Telephony.Sms.DATE} >= ? AND ${android.provider.Telephony.Sms.TYPE} = ?",
      arrayOf(wm.toString(), android.provider.Telephony.Sms.MESSAGE_TYPE_SENT.toString()),
      "${android.provider.Telephony.Sms.DATE} ASC",
    )?.use { c ->
      while (c.moveToNext() && queued < MAX_PER_PASS) {
        val address = c.getString(0)?.trim().orEmpty()
        val body = c.getString(1).orEmpty()
        val date = c.getLong(2)
        if (date > newest) newest = date
        if (address.isEmpty() || body.isBlank()) continue
        Outbox.add(ctx, item("record", "sms", address, null, body,
          "os:" + sha("$address|$date|$body"), contactName(ctx, address),
          direction = "out", kind = "text", atMs = date))
        queued++
      }
    }
    // Scanned to the end: step past the boundary row so it is not re-uploaded every minute.
    // Stopped at the cap: stay on the boundary (server dedupes it) so nothing after it is lost.
    if (newest > wm) Store.prefs(ctx).edit().putLong(K_SMS_WM, if (queued < MAX_PER_PASS) newest + 1 else newest).apply()
    return queued
  }

  private fun syncCallLog(ctx: Context): Int {
    if (!granted(ctx, android.Manifest.permission.READ_CALL_LOG)) return 0
    val wm = watermark(ctx, K_CALL_WM)
    var queued = 0
    var newest = wm
    val now = System.currentTimeMillis()
    ctx.contentResolver.query(
      android.provider.CallLog.Calls.CONTENT_URI,
      arrayOf(android.provider.CallLog.Calls.NUMBER, android.provider.CallLog.Calls.TYPE,
        android.provider.CallLog.Calls.DURATION, android.provider.CallLog.Calls.DATE),
      "${android.provider.CallLog.Calls.DATE} >= ?", arrayOf(wm.toString()),
      "${android.provider.CallLog.Calls.DATE} ASC",
    )?.use { c ->
      while (c.moveToNext() && queued < MAX_PER_PASS) {
        val number = c.getString(0)?.trim().orEmpty()
        val type = c.getInt(1)
        val dur = c.getLong(2)
        val date = c.getLong(3)
        if (date > newest) newest = date
        if (number.isEmpty()) continue
        val name = contactName(ctx, number)
        val record = when (type) {
          android.provider.CallLog.Calls.OUTGOING_TYPE -> item("record", "sms", number, null,
            if (dur > 0L) "[আপনি কল করেছেন · কথা: ${CallReceiver.durLabel(dur)}]" else "[আপনি কল করেছেন · কথা হয়নি]",
            "oc:" + sha("$number|$date"), name, direction = "out", kind = "call", durationSec = dur, atMs = date)
          android.provider.CallLog.Calls.INCOMING_TYPE,
          android.provider.CallLog.Calls.ANSWERED_EXTERNALLY_TYPE ->
            if (dur > 0L) item("record", "sms", number, null,
              "[কল ধরেছিলেন · কথা: ${CallReceiver.durLabel(dur)}]",
              "ic:" + sha("$number|$date|$dur"), name, direction = "in", kind = "call", durationSec = dur, atMs = date)
            else null
          android.provider.CallLog.Calls.MISSED_TYPE, android.provider.CallLog.Calls.REJECTED_TYPE ->
            // A fresh missed call still alerts (the receiver may have been dead);
            // an old one from the 48 h catch-up is a quiet record, never a late alarm.
            if (now - date <= 15 * 60_000L) item("call", "sms", number, null, "[মিসড কল]",
              "mc2:" + sha("$number|$date"), name, direction = "in", kind = "call", durationSec = 0L, atMs = date)
            else item("record", "sms", number, null, "[মিসড কল]",
              "mc2:" + sha("$number|$date"), name, direction = "in", kind = "call", durationSec = 0L, atMs = date)
          android.provider.CallLog.Calls.BLOCKED_TYPE -> item("record", "sms", number, null, "[ব্লক করা কল]",
            "bc:" + sha("$number|$date"), name, direction = "in", kind = "call", durationSec = 0L, atMs = date)
          else -> null  // voicemail/unknown types: not guessed at
        }
        if (record != null) {
          Outbox.add(ctx, record)
          queued++
        }
      }
    }
    if (newest > wm) Store.prefs(ctx).edit().putLong(K_CALL_WM, if (queued < MAX_PER_PASS) newest + 1 else newest).apply()
    return queued
  }
}

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_BOOT_COMPLETED && Store.paired(context)) PollService.start(context)
  }
}

/** Round 2: a repeat of an unacknowledged urgent alert came due — or the owner dismissed the alert (acknowledged). */
class UrgentRepeatReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra("id") ?: return
    if (intent.action == UrgentRepeat.ACTION_ACK) UrgentRepeat.stop(context, id) else UrgentRepeat.onDue(context, id)
  }
}

/** Round 2: the watchdog's tick — restart the poll service if it died, then re-arm the chain. */
class WatchdogReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    Watchdog.onDue(context)
  }
}

/** The phone's own answer to "did the SMS go out / arrive": passes it to the server, which turns the tick in the app into ✓ / ✓✓ / failed. */
class SmsStatusReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra("cmd") ?: return
    val pending = goAsync()
    val ok = resultCode == android.app.Activity.RESULT_OK
    Thread {
      try {
        val body = when (intent.action) {
          DELIVERED -> if (ok) org.json.JSONObject().put("delivered", org.json.JSONArray().put(id)) else null
          else -> if (ok) null else org.json.JSONObject().put("failed", org.json.JSONArray().put(org.json.JSONObject().put("id", id).put("error", "মোবাইল নেটওয়ার্কে SMS যায়নি (কোড $resultCode) — ব্যালেন্স/সিগন্যাল দেখুন")))
        }
        if (body != null) Http.call(context, "POST", "/device/ack", body.toString())
      } catch (_: Exception) {
      } finally { pending.finish() }
    }.start()
  }

  companion object {
    const val SENT = "expo.modules.vabridge.SMS_SENT"
    const val DELIVERED = "expo.modules.vabridge.SMS_DELIVERED"
  }
}

/**
 * Tells the server whether the owner is using the phone: screen on/off, last touch, significant motion (the low-power system
 * sensor other apps use too) and — only if the owner allowed location — a coarse position. Sent about once a minute, and only
 * when something changed.
 */
object Presence {
  @Volatile private var screenOn = true
  @Volatile private var touchedAt = System.currentTimeMillis()
  @Volatile private var movedAt = 0L
  @Volatile private var started = false
  @Volatile private var lastSteps = -1f
  private var lastSent = 0L
  private var lastKey = ""
  private var screenReceiver: BroadcastReceiver? = null
  private var stepListener: android.hardware.SensorEventListener? = null
  // The one-shot significant-motion listener re-arms itself on every trigger; keep it (and its
  // sensor) so stop() can cancel it — before, it was a local that leaked and kept re-arming
  // forever after the service stopped.
  private var motionListener: android.hardware.TriggerEventListener? = null
  private var motionSensor: android.hardware.Sensor? = null

  @Synchronized
  fun start(ctx: Context) {
    if (started) return
    started = true
    val app = ctx.applicationContext
    val filter = android.content.IntentFilter().apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF); addAction(Intent.ACTION_USER_PRESENT) }
    val rx = object : BroadcastReceiver() {
      override fun onReceive(c: Context, i: Intent) {
        when (i.action) {
          Intent.ACTION_SCREEN_ON -> screenOn = true
          Intent.ACTION_SCREEN_OFF -> { screenOn = false; touchedAt = System.currentTimeMillis() }
          Intent.ACTION_USER_PRESENT -> { screenOn = true; touchedAt = System.currentTimeMillis() }
        }
        if (screenOn) touchedAt = System.currentTimeMillis()
      }
    }
    screenReceiver = rx
    androidx.core.content.ContextCompat.registerReceiver(app, rx, filter, androidx.core.content.ContextCompat.RECEIVER_EXPORTED)
    try {
      val sm0 = app.getSystemService(Context.SENSOR_SERVICE) as android.hardware.SensorManager
      val steps = sm0.getDefaultSensor(android.hardware.Sensor.TYPE_STEP_COUNTER)
      val allowed = Build.VERSION.SDK_INT < 29 || androidx.core.content.ContextCompat.checkSelfPermission(app, android.Manifest.permission.ACTIVITY_RECOGNITION) == android.content.pm.PackageManager.PERMISSION_GRANTED
      if (steps != null && allowed) {
        val sl = object : android.hardware.SensorEventListener {
          override fun onSensorChanged(e: android.hardware.SensorEvent) { val n = e.values[0]; if (lastSteps >= 0 && n > lastSteps) movedAt = System.currentTimeMillis(); lastSteps = n }
          override fun onAccuracyChanged(s: android.hardware.Sensor?, a: Int) {}
        }
        stepListener = sl
        sm0.registerListener(sl, steps, android.hardware.SensorManager.SENSOR_DELAY_NORMAL, 60_000_000)  // up to 60 s batching: almost no battery
      }
    } catch (_: Exception) {}
    try {
      val sm = app.getSystemService(Context.SENSOR_SERVICE) as android.hardware.SensorManager
      val sensor = sm.getDefaultSensor(android.hardware.Sensor.TYPE_SIGNIFICANT_MOTION)
      if (sensor != null) {
        val l = object : android.hardware.TriggerEventListener() {
          override fun onTrigger(e: android.hardware.TriggerEvent?) { movedAt = System.currentTimeMillis(); sm.requestTriggerSensor(this, sensor) }  // one-shot: re-arm
        }
        motionListener = l
        motionSensor = sensor
        sm.requestTriggerSensor(l, sensor)
      }
    } catch (_: Exception) {}
  }

  @Synchronized
  fun stop(ctx: Context) {
    if (!started) return
    started = false
    val app = ctx.applicationContext
    try { screenReceiver?.let { app.unregisterReceiver(it) } } catch (_: Exception) {}
    screenReceiver = null
    try {
      val sm0 = app.getSystemService(Context.SENSOR_SERVICE) as android.hardware.SensorManager
      stepListener?.let { sm0.unregisterListener(it) }
      val ml = motionListener
      val ms = motionSensor
      if (ml != null && ms != null) sm0.cancelTriggerSensor(ml, ms)
    } catch (_: Exception) {}
    stepListener = null
    motionListener = null
    motionSensor = null
  }

  private fun position(ctx: Context): Pair<Double, Double>? {
    val ok = androidx.core.content.ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.ACCESS_COARSE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED ||
      androidx.core.content.ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
    if (!ok) return null
    return try {
      val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as android.location.LocationManager
      val loc = listOf("network", "passive", "gps").mapNotNull { try { lm.getLastKnownLocation(it) } catch (_: SecurityException) { null } }.maxByOrNull { it.time }
      // Keep last known coarse fix up to 6 hours so stationary indoor time does not drop GPS prayer coordinates.
      if (loc != null && System.currentTimeMillis() - loc.time < 6 * 60 * 60_000L) Pair(loc.latitude, loc.longitude) else null
    } catch (_: Exception) { null }
  }

  /** Seconds the phone has been completely still and untouched: nobody is carrying or using it. */
  // While the screen is on the owner is using the phone, so it is never "still"; the count starts from the moment the screen went off.
  fun stillForSeconds(): Long = if (screenOn) 0L else ((System.currentTimeMillis() - maxOf(movedAt, touchedAt)) / 1000).coerceAtLeast(0)

  fun report(ctx: Context) {
    val now = System.currentTimeMillis()
    val touchedAgo = ((now - touchedAt) / 1000).coerceAtLeast(0)
    val movedAgo = if (movedAt == 0L) null else ((now - movedAt) / 1000).coerceAtLeast(0)
    val pos = position(ctx)
    val key = "$screenOn|${touchedAgo / 300}|${(movedAgo ?: -1) / 300}|${pos?.first?.let { "%.2f".format(it) }}|${pos?.second?.let { "%.2f".format(it) }}"
    if (now - lastSent < 60_000 || (key == lastKey && now - lastSent < 5 * 60_000)) return
    lastSent = now; lastKey = key
    val body = org.json.JSONObject().put("screen_on", screenOn).put("interacted_ago_s", touchedAgo)
    if (movedAgo != null) body.put("moved_ago_s", movedAgo)
    if (pos != null) body.put("lat", pos.first).put("lng", pos.second)
    Http.call(ctx, "POST", "/device/presence", body.toString())
  }
}
