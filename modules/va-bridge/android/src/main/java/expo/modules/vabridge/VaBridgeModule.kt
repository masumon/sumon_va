package expo.modules.vabridge

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

/**
 * The only door between the app screens and the phone/server plumbing.
 * `request` is the ONLY way JavaScript talks to the server: the device token stays in encrypted native storage, and the
 * paths are limited to the owner's own inbox endpoints, so even a compromised screen cannot reach anything else.
 */
class VaBridgeModule : Module() {
  private val ctx: Context get() = appContext.reactContext ?: throw IllegalStateException("no context")
  private val io = java.util.concurrent.Executors.newFixedThreadPool(6)
  @Volatile private var voicePromise: Promise? = null
  private val VOICE_REQ_CODE = 7421
  private val audioExec = java.util.concurrent.Executors.newSingleThreadExecutor()
  private val audioLock = Any()
  @Volatile private var audioPlayer: android.media.MediaPlayer? = null
  @Volatile private var audioFile: java.io.File? = null
  @Volatile private var activeTts: android.speech.tts.TextToSpeech? = null
  @Volatile private var activeTtsSco: Boolean = false
  private var liveVoice: LiveVoice? = null
  private var pcmDuplex: PcmDuplex? = null
  @Volatile private var speechGender: String = "female"

  /** The phone's own Bangla voice in the gender the owner chose (Google's voice names carry it: …-bnf-… / …-bnm-…). */
  private fun pickBanglaVoice(tts: android.speech.tts.TextToSpeech): android.speech.tts.Voice? {
    val all = try { tts.voices?.toList().orEmpty() } catch (_: Exception) { emptyList() }
    val bn = all.filter { it.locale.language == "bn" && !it.features.orEmpty().contains("notInstalled") }
    if (bn.isEmpty()) return null
    android.util.Log.i("VaVoice", "bangla voices: " + bn.joinToString { it.name })
    val wantF = speechGender != "male"
    fun genderHit(n: String): Boolean {
      val x = n.lowercase()
      return if (wantF) Regex("(^|[-_])(bnf|f|female)([-_]|$)|bnf").containsMatchIn(x) else Regex("(^|[-_])(bnm|m|male)([-_]|$)|bnm").containsMatchIn(x)
    }
    fun score(v: android.speech.tts.Voice): Int =
      (if (genderHit(v.name)) 100 else 0) + (if (v.locale.country.equals("BD", true)) 20 else 0) +
        (if (!v.isNetworkConnectionRequired) 5 else 0) + v.quality / 100
    return bn.maxByOrNull { score(it) }
  }

  private fun live(): LiveVoice = liveVoice ?: LiveVoice(ctx.applicationContext) { ev ->
    try { sendEvent("voiceLive", ev) } catch (_: Exception) {}
  }.also { liveVoice = it }

  private fun duplex(): PcmDuplex = pcmDuplex ?: PcmDuplex { b64 ->
    try { sendEvent("pcmChunk", mapOf("data" to b64)) } catch (_: Exception) {}
  }.also { pcmDuplex = it }

  private fun emitAudioState(playing: Boolean) {
    try { sendEvent("audioState", mapOf("playing" to playing, "at" to System.currentTimeMillis())) } catch (_: Exception) {}
  }

  private fun optJson(raw: String): org.json.JSONObject? = try { org.json.JSONObject(raw) } catch (_: Exception) { null }

  private fun stopTtsLocked(c: Context?) {
    try { activeTts?.stop() } catch (_: Exception) {}
    try { activeTts?.shutdown() } catch (_: Exception) {}
    activeTts = null
    if (activeTtsSco) {
      val am = c?.getSystemService(Context.AUDIO_SERVICE) as? android.media.AudioManager
      @Suppress("DEPRECATION")
      try { am?.stopBluetoothSco() } catch (_: Exception) {}
      activeTtsSco = false
    }
  }

  private fun stopAudioPlayer() {
    var hadPlayer = false
    val c = appContext.reactContext?.applicationContext
    synchronized(audioLock) {
      hadPlayer = audioPlayer != null || audioFile != null || activeTts != null
      try { audioPlayer?.stop() } catch (_: Exception) {}
      try { audioPlayer?.release() } catch (_: Exception) {}
      audioPlayer = null
      try { audioFile?.delete() } catch (_: Exception) {}
      audioFile = null
      stopTtsLocked(c)
    }
    if (hadPlayer) emitAudioState(false)
  }

  private fun granted(permission: String) = ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED

  /** Start a settings page. Returns true only when some page actually opened: the
   *  requested intent first, else this app's App-info page as fallback, else false.
   *  Callers must not claim success from the return value alone — the UI re-reads
   *  getStatus() when the owner comes back — but a false means "nothing opened". */
  /** Android 13+: বাইরে থেকে বসানো অ্যাপে "সীমাবদ্ধ সেটিংস" — তখন নোটিফিকেশন-পড়া আর
   *  Accessibility সুইচ ধূসর (চাপা যায় না)। অ্যাপের তথ্য → ⋮ → অনুমোদন করলে খোলে। */
  private fun restrictedBlocked(c: android.content.Context): Boolean {
    if (Build.VERSION.SDK_INT < 33) return false
    return try {
      val ops = c.getSystemService(android.content.Context.APP_OPS_SERVICE) as android.app.AppOpsManager
      val mode = ops.unsafeCheckOpNoThrow("android:access_restricted_settings", c.applicationInfo.uid, c.packageName)
      mode == android.app.AppOpsManager.MODE_ERRORED || mode == android.app.AppOpsManager.MODE_IGNORED
    } catch (_: Exception) { false }
  }

  private fun open(intent: Intent): Boolean {
    try {
      ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      return true
    } catch (_: Exception) {
      try {
        ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return true
      } catch (_: Exception) { return false }
    }
  }

  /** Try one explicit (undocumented, OEM-specific) settings component. Returns true
   *  only when that exact component resolved and started — guarded by resolveActivity
   *  so a missing/renamed component on another ROM can never crash or mislead. */
  private fun tryOpenComponent(pkg: String, cls: String): Boolean {
    return try {
      val intent = Intent().setClassName(pkg, cls).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      if (ctx.packageManager.resolveActivity(intent, 0) == null) false
      else { ctx.startActivity(intent); true }
    } catch (_: Exception) { false }
  }

  /** Try OEM components in order; fall back to [fallback] (usually App info) and
   *  return true only when a precise OEM page actually opened. */
  private fun openFirst(candidates: List<Pair<String, String>>, fallback: Intent): Boolean {
    for ((pkg, cls) in candidates) if (tryOpenComponent(pkg, cls)) return true
    open(fallback)
    return false
  }

  /** This app's own battery page ("Allow background usage"). On Android 14+ — Vivo Funtouch 15
   *  included, checked on V2317 — this is where background running is switched on; Vivo's own
   *  "high background power" screen needs a permission only Vivo's apps hold. */
  private fun openOwnBatteryPage(): Boolean {
    return try {
      val i = Intent("android.settings.VIEW_ADVANCED_POWER_USAGE_DETAIL", Uri.parse("package:" + ctx.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      if (ctx.packageManager.resolveActivity(i, 0) == null) false else { ctx.startActivity(i); true }
    } catch (_: Exception) { false }
  }

  override fun definition() = ModuleDefinition {
    Name("VaBridge")

    Events("inboxChanged", "audioState", "voiceLive", "pcmChunk")

    // চ্যাটের ভেতরে ভিডিও (VaVideoView.kt) — Android-এর নিজের player, নতুন library নয়।
    View(VaVideoView::class) {
      Events("onVideoError", "onVideoEnd")
      Prop("uri") { view: VaVideoView, uri: String? -> view.setUri(uri) }
      Prop("playing") { view: VaVideoView, playing: Boolean -> view.setPlaying(playing) }
      OnViewDestroys { view: VaVideoView -> view.release() }
    }
    OnStartObserving { Bus.listener = { sendEvent("inboxChanged", mapOf("at" to System.currentTimeMillis())) } }
    OnStopObserving { Bus.listener = null }

    Function("getStatus") {
      val c = ctx
      val power = c.getSystemService(Context.POWER_SERVICE) as? PowerManager
      val nm = c.getSystemService(NotificationManager::class.java)
      mapOf(
        "paired" to Store.paired(c),
        "notificationAccess" to NotificationManagerCompat.getEnabledListenerPackages(c).contains(c.packageName),
        "allFilesAccess" to VoiceNotes.allowed(),
        // Listener health (see ListenerHealth in Receivers.kt). "listenerConnected" is the live truth for
        // this process — the system binds the listener here (no android:process in the manifest), so a
        // non-null instance means bound right now; a persisted flag alone could lie after a force-stop.
        // The timestamps/kind are persisted, so they still tell the story after a restart. 0/null = never.
        "listenerConnected" to (VaNotificationListener.instance != null),
        "listenerConnectedAt" to Store.prefs(c).getLong(ListenerHealth.K_CONNECTED_AT, 0L).toDouble(),
        "listenerDisconnectedAt" to Store.prefs(c).getLong(ListenerHealth.K_DISCONNECTED_AT, 0L).toDouble(),
        "listenerLastEventAt" to Store.prefs(c).getLong(ListenerHealth.K_LAST_EVENT_AT, 0L).toDouble(),
        "listenerLastEvent" to Store.prefs(c).getString(ListenerHealth.K_LAST_EVENT, null),
        "smsReceive" to granted(Manifest.permission.RECEIVE_SMS),
        "smsSend" to granted(Manifest.permission.SEND_SMS),
        "phoneState" to granted(Manifest.permission.READ_PHONE_STATE),
        "callLog" to granted(Manifest.permission.READ_CALL_LOG),
        "postNotifications" to (Build.VERSION.SDK_INT < 33 || granted(Manifest.permission.POST_NOTIFICATIONS)),
        "batteryExempt" to (power?.isIgnoringBatteryOptimizations(c.packageName) ?: false),
        "accessibilityOn" to VaAutoSendService.isEnabled(c),
        "restrictedBlocked" to restrictedBlocked(c),
        "dndAccess" to (nm?.isNotificationPolicyAccessGranted ?: false),
        "activity" to (Build.VERSION.SDK_INT < 29 || granted(Manifest.permission.ACTIVITY_RECOGNITION)),
        "alertUrgent" to Store.level(c, "p1", 3), "alertImportant" to Store.level(c, "p2", 2), "alertNormal" to Store.level(c, "other", 1), "alertVolume" to Store.prefs(c).getInt("alert_vol", 3),
        "location" to (granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)),
        "contacts" to granted(Manifest.permission.READ_CONTACTS),
        // No "storage" entry (surgical audit, 2026-12-11): READ_MEDIA_IMAGES / READ_EXTERNAL_STORAGE
        // is declared in no manifest and nothing reads the shared store through it (shared media
        // arrives via granted content:// URIs), so the entry could only ever report a false
        // "permission missing" — same reason the "microphone" entry below was removed (audit K3).
        // No "microphone" entry (audit K3, 2026-12-06): RECORD_AUDIO is not declared in any
        // manifest and nothing records audio (voice input goes through RecognizerIntent, which
        // needs no permission), so the entry could only ever report a false "permission missing".
        // The app side removed its entry earlier (see src/va/permissions.ts); this completes it.
        "exactAlarm" to (if (Build.VERSION.SDK_INT >= 31) (c.getSystemService(android.app.AlarmManager::class.java)?.canScheduleExactAlarms() ?: false) else true),
        "smsRead" to granted(Manifest.permission.READ_SMS),
        // Honest capture truth for call/SMS records (health screen can show these as-is):
        // outgoing SMS needs READ_SMS (sent box), outgoing SIM calls need READ_CALL_LOG,
        // WhatsApp answered/outgoing calls need notification access. The owner's own sent
        // WhatsApp messages produce no notification, so they can only be seen when a chat
        // notification happens to show them — never claim otherwise.
        "captureOutgoingSms" to granted(Manifest.permission.READ_SMS),
        "captureOutgoingCall" to granted(Manifest.permission.READ_CALL_LOG),
        "captureWhatsAppCall" to NotificationManagerCompat.getEnabledListenerPackages(c).contains(c.packageName),
        "captureOwnWhatsAppSent" to false,
        "callPhone" to granted(Manifest.permission.CALL_PHONE),
        "bluetooth" to (Build.VERSION.SDK_INT < 31 || granted(Manifest.permission.BLUETOOTH_CONNECT)),
        "deviceAdmin" to Guard.active(c),
        "fullScreen" to (if (Build.VERSION.SDK_INT >= 34) (nm?.canUseFullScreenIntent() ?: false) else true),
        "serviceAlive" to PollService.alive,
        "queued" to Outbox.size(c),
        "biometricStrong" to (if (Build.VERSION.SDK_INT >= 30) {
          val bm = c.getSystemService(android.hardware.biometrics.BiometricManager::class.java)
          bm?.canAuthenticate(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG) == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS
        } else false),
        "strongBox" to (Build.VERSION.SDK_INT >= 28 && c.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)),
        "lastOk" to Store.prefs(c).getLong("last_ok", 0L).toDouble(),
        "lastError" to Store.prefs(c).getString("last_error", null),
        "pollSeconds" to Store.pollSeconds(c),
        "packages" to Store.packages(c).sorted(),
        "accountName" to Store.prefs(c).getString("account_name", null),
        "accountEmail" to Store.prefs(c).getString("account_email", null),
      )
    }

    /** Exchange the one-time code the owner created in the admin for this phone's own token. */
    AsyncFunction("pair") { base: String, code: String, name: String ->
      val c = ctx
      if (!base.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "error" to "https ঠিকানা লাগবে")
      // Remember the session we already had: a failed pairing attempt must not sign the owner out of a working one.
      val previousBase = Store.baseUrl(c)
      fun restoreBase() { val e = Store.prefs(c).edit(); if (previousBase.isNullOrEmpty()) e.remove("base") else e.putString("base", previousBase); e.apply() }
      // The new address is used only for this one call (baseOverride); it is stored only after the server accepts the code,
      // so an already-working session keeps talking to its own server meanwhile.
      val body = JSONObject().put("code", code.trim().uppercase()).put("name", name.take(80)).put("app_version", appVersion(c)).toString()
      val r = Http.call(c, "POST", "/device/pair", body, auth = false, baseOverride = base.trimEnd('/'))
      if (r.code in 200..299) {
        val json = optJson(r.body)
        val token = json?.optString("token").orEmpty()
        if (token.isEmpty()) {
          restoreBase()
          return@AsyncFunction mapOf("ok" to false, "error" to "সার্ভার ভুল উত্তর দিয়েছে")
        }
        Store.setPaired(c, base.trimEnd('/'), token)
        PollService.start(c)
        mapOf("ok" to true)
      } else {
        restoreBase()
        val why = try { JSONObject(r.body).optString("detail") } catch (_: Exception) { "" }
        mapOf("ok" to false, "error" to (why.ifEmpty { "জোড়া লাগেনি (${r.code})" }))
      }
    }

    /** Sign in with the admin e-mail and password (+ authenticator code when the account uses one). The phone is remembered after this. */
    AsyncFunction("loginPassword") { base: String, email: String, password: String, totp: String?, name: String ->
      val c = ctx
      val clean = base.trimEnd('/')
      if (!clean.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "error" to "https ঠিকানা লাগবে")
      val body = JSONObject().put("email", email.trim()).put("password", password).put("name", name.take(80)).put("app_version", appVersion(c))
      if (!totp.isNullOrBlank()) body.put("totp_code", totp.trim())
      val r = Http.call(c, "POST", "/device/login", body.toString(), auth = false, baseOverride = clean)
      val detail = try { JSONObject(r.body).optString("detail") } catch (_: Exception) { "" }
      when {
        r.code in 200..299 -> {
          val json = optJson(r.body)
          val token = json?.optString("token").orEmpty()
          if (token.isEmpty() || json == null) return@AsyncFunction mapOf("ok" to false, "error" to "সার্ভার ভুল উত্তর দিয়েছে")
          Store.setPaired(c, clean, token)
          Store.setAccount(c, json.optString("name"), email.trim())
          PollService.start(c)
          mapOf("ok" to true, "name" to json.optString("name"))
        }
        r.code == 401 && detail == "totp_required" -> mapOf("ok" to false, "needTotp" to true)
        r.code == 0 -> mapOf("ok" to false, "error" to "ইন্টারনেট নেই বা সার্ভারে পৌঁছানো যাচ্ছে না (${r.body.take(40)})")
        else -> mapOf("ok" to false, "error" to detail.ifEmpty { "লগইন হয়নি (${r.code})" })
      }
    }

    /** Step 1 of e-mail sign-in: the server mails a 6-digit code to the owner (the answer never reveals who is an admin). */
    AsyncFunction("loginRequest") { base: String, email: String ->
      if (!base.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "error" to "https ঠিকানা লাগবে")
      val r = Http.call(ctx, "POST", "/device/otp/request", JSONObject().put("email", email.trim()).toString(), auth = false, baseOverride = base.trimEnd('/'))
      if (r.code in 200..299) mapOf("ok" to true)
      else mapOf("ok" to false, "error" to (try { JSONObject(r.body).optString("detail") } catch (_: Exception) { "" }).ifEmpty { "কোড পাঠানো যায়নি (${r.code})" })
    }

    /** Step 2: code (and the authenticator code, if the admin uses one) for this phone's own token. */
    AsyncFunction("loginVerify") { base: String, email: String, code: String, totp: String?, name: String ->
      val c = ctx
      val clean = base.trimEnd('/')
      if (!clean.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "error" to "https ঠিকানা লাগবে")
      val body = JSONObject().put("email", email.trim()).put("code", code.trim()).put("name", name.take(80)).put("app_version", appVersion(c))
      if (!totp.isNullOrBlank()) body.put("totp_code", totp.trim())
      val r = Http.call(c, "POST", "/device/otp/verify", body.toString(), auth = false, baseOverride = clean)
      val detail = try { JSONObject(r.body).optString("detail") } catch (_: Exception) { "" }
      when {
        r.code in 200..299 -> {
          val json = optJson(r.body)
          val token = json?.optString("token").orEmpty()
          if (token.isEmpty() || json == null) return@AsyncFunction mapOf("ok" to false, "error" to "সার্ভার ভুল উত্তর দিয়েছে")
          Store.setPaired(c, clean, token)
          Store.setAccount(c, json.optString("name"), email.trim())
          PollService.start(c)
          mapOf("ok" to true, "name" to json.optString("name"))
        }
        r.code == 401 && detail == "totp_required" -> mapOf("ok" to false, "needTotp" to true)
        else -> mapOf("ok" to false, "error" to detail.ifEmpty { "লগইন হয়নি (${r.code})" })
      }
    }

    /** Sign in without a password, step 1: the server sends the owner a message with a code and two buttons in his own Telegram bot. */
    AsyncFunction("loginTelegramRequest") { base: String, name: String ->
      val clean = base.trimEnd('/')
      if (!clean.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "error" to "https ঠিকানা লাগবে")
      val r = Http.call(ctx, "POST", "/device/login-telegram/request", JSONObject().put("name", "${name.take(60)} (${Build.MODEL})").toString(), auth = false, baseOverride = clean)
      val detail = try { JSONObject(r.body).optString("detail") } catch (_: Exception) { "" }
      when {
        r.code in 200..299 -> {
          val json = optJson(r.body) ?: return@AsyncFunction mapOf("ok" to false, "error" to "সার্ভার ভুল উত্তর দিয়েছে")
          mapOf("ok" to true, "requestId" to json.optString("request_id"), "code" to json.optString("code"), "expiresIn" to json.optInt("expires_in", 120))
        }
        r.code == 0 -> mapOf("ok" to false, "error" to "ইন্টারনেট নেই বা সার্ভারে পৌঁছানো যাচ্ছে না")
        else -> mapOf("ok" to false, "error" to detail.ifEmpty { "অনুরোধ যায়নি (${r.code})" })
      }
    }

    /** Step 2: has the owner answered? On approval the phone keeps its OWN token (same as every other sign-in) and starts syncing. */
    AsyncFunction("loginTelegramPoll") { base: String, requestId: String ->
      val c = ctx
      val clean = base.trimEnd('/')
      if (!clean.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "status" to "error")
      val r = Http.call(c, "GET", "/device/login-telegram/status?request_id=" + Uri.encode(requestId) + "&app_version=" + Uri.encode(appVersion(c)), null, auth = false, baseOverride = clean)
      if (r.code !in 200..299) return@AsyncFunction mapOf("ok" to false, "status" to "error")
      val json = optJson(r.body) ?: return@AsyncFunction mapOf("ok" to false, "status" to "error")
      val status = json.optString("status", "error")
      if (status == "approved") {
        val token = json.optString("token")
        if (token.isEmpty()) return@AsyncFunction mapOf("ok" to false, "status" to "error")
        Store.setPaired(c, clean, token)
        Store.setAccount(c, json.optString("name"), null)
        PollService.start(c)
        mapOf("ok" to true, "status" to "approved", "name" to json.optString("name"))
      } else mapOf("ok" to true, "status" to status)
    }

    /** Sign in with a passkey (Google Password Manager). Returns ok/name/error/cancelled; the token stays native. */
    AsyncFunction("passkeyLogin") { base: String, name: String ->
      val act = appContext.currentActivity ?: return@AsyncFunction mapOf("ok" to false, "error" to "অ্যাপটি সামনে খুলে আবার চেষ্টা করুন")
      if (!base.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "error" to "https ঠিকানা লাগবে")
      PasskeyHelper.login(ctx, act, base, name)
    }

    /** Create a passkey for this account (needs an existing sign-in). */
    AsyncFunction("passkeyRegister") { base: String ->
      val act = appContext.currentActivity ?: return@AsyncFunction mapOf("ok" to false, "error" to "অ্যাপটি সামনে খুলে আবার চেষ্টা করুন")
      if (!base.startsWith("https://")) return@AsyncFunction mapOf("ok" to false, "error" to "https ঠিকানা লাগবে")
      PasskeyHelper.register(ctx, act, base)
    }

    /** The apps on this phone that have an icon (so the owner can add any chat app as a new platform). */
    Function("installedApps") {
      val pm = ctx.packageManager
      pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
        .filter { it.first != ctx.packageName }.distinctBy { it.first }.sortedBy { it.second.lowercase() }
        .map { mapOf("pkg" to it.first, "label" to it.second) }
    }

    /** "Reply any time": open this person's chat (or the app's share screen) in the given chat app with the answer ready. Sends nothing itself. */
    Function("openChat") { pkg: String, name: String, text: String ->
      if (!Store.packages(ctx).contains(pkg) && pkg !in Store.DEFAULT_PACKAGES) return@Function mapOf("how" to "none", "hasNumber" to false)
      val (how, hasNumber) = ChatOpener.open(ctx, pkg, name, text.take(4000))
      mapOf("how" to how, "hasNumber" to hasNumber)
    }

    /** True if the notification reply box for this chat is currently alive on the phone. */
    Function("hasReplyBox") { key: String -> ReplyBoxes.hasOrRescan(key) }

    /** Best normalized phone number for a contact name or raw number (for SMS fallback). */
    Function("phoneNumberFor") { name: String -> ChatOpener.numberFor(ctx, name) ?: "" }

    /** Solution 2: Direct SMS fallback from the phone (uses SEND_SMS permission). */
    Function("sendDirectSms") { phoneOrName: String, text: String ->
      val granted = androidx.core.content.ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.SEND_SMS) == android.content.pm.PackageManager.PERMISSION_GRANTED
      if (!granted) return@Function mapOf("ok" to false, "error" to "SMS পাঠানোর অনুমতি চালু নেই")
      val num = ChatOpener.numberFor(ctx, phoneOrName)
      if (num.isNullOrEmpty()) return@Function mapOf("ok" to false, "error" to "এই মানুষের ফোন নম্বর পাওয়া যায়নি")
      val body = text.trim().take(1500)
      if (body.isEmpty()) return@Function mapOf("ok" to false, "error" to "বার্তা ফাঁকা")
      // Same guard as the server-command path (audit K5, 2026-12-06): a normal-looking number
      // only, at most 30 SMS an hour, counted in the same shared ledger — one rule, both paths.
      val dialNum = if (phoneOrName.trim().startsWith("+") || num.startsWith("880")) "+$num" else num
      val guard = PollService.smsGuard(ctx, dialNum)
      if (guard != null) return@Function mapOf("ok" to false, "error" to guard)
      try {
        val mgr = if (android.os.Build.VERSION.SDK_INT >= 31) ctx.getSystemService(android.telephony.SmsManager::class.java) else @Suppress("DEPRECATION") android.telephony.SmsManager.getDefault()
        val parts = mgr.divideMessage(body)
        if (parts.size > 1) mgr.sendMultipartTextMessage(dialNum, null, parts, null, null)
        else mgr.sendTextMessage(dialNum, null, body, null, null)
        mapOf("ok" to true, "number" to dialNum)
      } catch (e: Exception) {
        mapOf("ok" to false, "error" to "SMS পাঠানো যায়নি: ${e.javaClass.simpleName}")
      }
    }

    /** Direct cellular phone call via SIM (requires CALL_PHONE permission). */
    Function("callDirect") { phoneOrName: String ->
      val (ok, num, err) = ChatOpener.placeCall(ctx, phoneOrName)
      if (ok) mapOf("ok" to true, "number" to num) else mapOf("ok" to false, "number" to num, "error" to err)
    }

    /** Solution 3: Opt-in Accessibility auto-send helpers. */
    Function("isAccessibilityEnabled") { VaAutoSendService.isEnabled(ctx) }
    Function("openAccessibilitySettings") {
      // সরাসরি এই অ্যাপের নিজের সার্ভিসের সুইচ-পাতায় যাওয়ার চেষ্টা: AOSP Settings
      // ACTION_ACCESSIBILITY_SETTINGS-এর সাথে fragment-args-এ সার্ভিসের component
      // নাম পেলে সেই সার্ভিসের পাতাই খোলে। কিছু ROM (Vivo সহ) extra উপেক্ষা করে
      // সাধারণ Accessibility তালিকা খুলতে পারে — তাই UI দুই ক্ষেত্রেরই নির্দেশ
      // দেয় ("তালিকা এলে SUMONIX AI (অটো-পাঠানো) চাপুন"), ভান করে না।
      val comp = android.content.ComponentName(ctx, VaAutoSendService::class.java).flattenToString()
      val args = android.os.Bundle().apply { putString(":settings:fragment_args_key", comp) }
      // Android 13+: এই সার্ভিসের নিজের পাতা সরাসরি খোলার সরকারি পথ।
      if (Build.VERSION.SDK_INT >= 33) {
        val d = Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS")
          .putExtra(Intent.EXTRA_COMPONENT_NAME, android.content.ComponentName(ctx, VaAutoSendService::class.java))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { if (ctx.packageManager.resolveActivity(d, 0) != null) { ctx.startActivity(d); return@Function true } } catch (_: Exception) {}
      }
      val deep = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        .putExtra(":settings:fragment_args_key", comp)
        .putExtra(":settings:show_fragment_args", args)
      try {
        ctx.startActivity(deep.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
      } catch (_: Exception) {
        // গভীর লিংক ব্যর্থ হলে সাধারণ Accessibility তালিকা; তাও না হলে open()
        // অ্যাপ-তথ্যের পাতায় পড়ে, কিছুই না খুললে false।
        open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
      }
    }
    Function("autoSendInApp") { pkg: String, name: String, text: String ->
      if (!Store.packages(ctx).contains(pkg) && pkg !in Store.DEFAULT_PACKAGES) return@Function mapOf("armed" to false, "how" to "none", "reason" to "unsupported")
      if (!VaAutoSendService.isEnabled(ctx)) return@Function mapOf("armed" to false, "how" to "none", "reason" to "accessibility_off")
      val (how, hasNumber) = ChatOpener.open(ctx, pkg, name, text.take(4000))
      val armed = how == "chat"
      if (armed) AutoSendQueue.arm(pkg, name) else AutoSendQueue.disarm()
      mapOf("armed" to armed, "how" to how, "hasNumber" to hasNumber, "reason" to if (armed) "" else "no_direct_chat")
    }

    /** Plan §11.3: Speak an urgent briefing in Bangla over Bluetooth SCO/earbuds or speaker. */
    AsyncFunction("speakBriefing") { text: String, preferBluetooth: Boolean, promise: Promise ->
      val msg = text.trim().take(600)
      if (msg.isEmpty()) { promise.resolve(false); return@AsyncFunction }
      val c = ctx.applicationContext
      synchronized(audioLock) { stopTtsLocked(c) }
      val ttsHolder = arrayOfNulls<android.speech.tts.TextToSpeech>(1)
      val settled = java.util.concurrent.atomic.AtomicBoolean(false)
      val am = c.getSystemService(Context.AUDIO_SERVICE) as? android.media.AudioManager
      fun resolveOnce(ok: Boolean) {
        if (settled.compareAndSet(false, true)) promise.resolve(ok)
      }
      fun cleanup() {
        val mine = ttsHolder[0]
        synchronized(audioLock) {
          if (mine != null && activeTts === mine) {
            stopTtsLocked(c)
          } else {
            try { mine?.stop() } catch (_: Exception) {}
            try { mine?.shutdown() } catch (_: Exception) {}
          }
        }
      }
      synchronized(audioLock) {
        val created = android.speech.tts.TextToSpeech(c) { status ->
          val mine = ttsHolder[0]
          if (status != android.speech.tts.TextToSpeech.SUCCESS || mine == null) {
            cleanup()
            resolveOnce(false)
            return@TextToSpeech
          }
          synchronized(audioLock) {
            if (activeTts !== mine) {
              try { mine.shutdown() } catch (_: Exception) {}
              resolveOnce(false)
              return@TextToSpeech
            }
          }
          try {
            if (preferBluetooth) {
              val btOk = Build.VERSION.SDK_INT < 31 || androidx.core.content.ContextCompat.checkSelfPermission(c, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
              if (btOk && am != null) {
                // SCO connect can fail (no headset, SCO busy, old phone): that must never kill the
                // briefing itself — fall back to the speaker and keep speaking.
                try {
                  @Suppress("DEPRECATION")
                  am.startBluetoothSco()
                  synchronized(audioLock) { activeTtsSco = true }
                } catch (_: Exception) {}
              }
            }
            mine.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
              override fun onStart(utteranceId: String?) {}
              override fun onDone(utteranceId: String?) { cleanup() }
              @Deprecated("Deprecated in Java")
              override fun onError(utteranceId: String?) { cleanup() }
              override fun onError(utteranceId: String?, errorCode: Int) { cleanup() }
            })
            val res = mine.setLanguage(java.util.Locale.forLanguageTag("bn-BD"))
            if (res < 0) mine.setLanguage(java.util.Locale.ENGLISH)
            else pickBanglaVoice(mine)?.let { v -> try { mine.setVoice(v) } catch (_: Exception) {} }
            mine.setSpeechRate(0.97f)
            val rc = mine.speak(msg, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "va-brief-" + System.currentTimeMillis())
            if (rc == android.speech.tts.TextToSpeech.ERROR) {
              cleanup()
              resolveOnce(false)
            } else {
              resolveOnce(true)
            }
          } catch (_: Exception) {
            cleanup()
            resolveOnce(false)
          }
        }
        ttsHolder[0] = created
        activeTts = created
      }
    }

    Function("unpair") { Store.clear(ctx); PollService.stop(ctx); true }

    /** Private screen: Android's own FLAG_SECURE on the app window (no screenshots, blank recent-apps thumbnail). Our own call, so it
     *  cannot silently vanish the way a stripped third-party module can. Returns false when no activity is in front yet. */
    Function("setSecure") { on: Boolean ->
      val act = appContext.currentActivity ?: return@Function false
      act.runOnUiThread {
        val flag = android.view.WindowManager.LayoutParams.FLAG_SECURE
        if (on) act.window.addFlags(flag) else act.window.clearFlags(flag)
      }
      true
    }

    /** Server call with the device token. Only the owner's inbox endpoints are reachable from the screens. */
    // Every server call runs on its own worker thread. Before, all calls shared Expo's ONE async queue, so a single slow call
    // (an AI test can take 90 s) made every other screen wait behind it: endless "loading", tests that never seemed to finish.
    AsyncFunction("request") { method: String, path: String, body: String?, promise: Promise ->
      val m = method.uppercase()
      val cleanPath = path.substringBefore('?')
      val hasTraversal = cleanPath.split('/').any { it == ".." || it == "." }
      val allowedPath = cleanPath.startsWith("/admin/wa/") || cleanPath.startsWith("/admin/inbox/") ||
        cleanPath == "/admin/ai-hub" || cleanPath.startsWith("/admin/ai-hub/") || cleanPath == "/device/logout" ||
        cleanPath == "/device/pair-code" || cleanPath.startsWith("/admin/pc/")  // Phase 3a: "আমার পিসি"
      if (m !in setOf("GET", "POST", "PUT", "PATCH", "DELETE") || !allowedPath || hasTraversal) {
        promise.resolve(mapOf("status" to 0, "body" to "path not allowed"))
        return@AsyncFunction
      }
      val c = ctx
      io.execute {
        // Testing an AI key asks an outside company and can take a while (and a sleeping free server needs ~30 s to wake): wait longer there.
        val r = try { Http.call(c, m, path, body, readMs = if (path.startsWith("/admin/ai-hub") || path.contains("/learn") || path.contains("/import-history")) 90000 else 20000) } catch (e: Exception) { Http.Resp(0, e.javaClass.simpleName) }
        promise.resolve(mapOf("status" to r.code, "body" to r.body))
      }
    }

    AsyncFunction("flush") { promise: Promise -> val c = ctx; io.execute { promise.resolve(try { Outbox.flush(c) } catch (_: Exception) { false }) } }
    Function("startService") { if (Store.paired(ctx)) PollService.start(ctx); true }
    Function("stillFor") { Presence.start(ctx); Presence.stillForSeconds().toInt() }
    Function("stopService") { PollService.stop(ctx); true }
    Function("setPackages") { list: List<String> -> Store.setPackages(ctx, list.filter { it.length in 3..120 }.toSet()); true }
    Function("setPollSeconds") { s: Int -> Store.setPollSeconds(ctx, s); true }
    /** A plain notification from the app itself (used for "a problem needs you"). target p1 = loud alarm, anything else = normal. */
    Function("notify") { target: String, body: String, id: String -> PollService.showAlert(ctx, target, body, id); true }
    Function("setAlertLevels") { urgent: Int, important: Int, normal: Int, volume: Int -> Store.setLevels(ctx, urgent, important, normal, volume); true }
    /** Settings test buttons: feel/hear exactly this strength (level 1–3) and loudness (1–3). */
    Function("testAlertLevel") { level: Int, volume: Int -> PollService.test(ctx, level, volume); true }
    /** Lightweight in-app UI & alert sound effects (tap, type, send, normal, success, warn, urgent). Respects silent mode except urgent. */
    Function("playSound") { kind: String ->
      try {
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as? android.media.AudioManager
        val silent = am != null && am.ringerMode != android.media.AudioManager.RINGER_MODE_NORMAL
        if (silent && kind != "urgent") {
          false
        } else {
          when (kind) {
            "tap" -> { am?.playSoundEffect(android.media.AudioManager.FX_KEY_CLICK, 0.35f); true }
            "type" -> { am?.playSoundEffect(android.media.AudioManager.FX_KEYPRESS_STANDARD, 0.22f); true }
            else -> {
              val (tone, vol, ms) = when (kind) {
                "send" -> Triple(android.media.ToneGenerator.TONE_PROP_ACK, 42, 75)
                "success" -> Triple(android.media.ToneGenerator.TONE_PROP_BEEP2, 48, 110)
                "warn" -> Triple(android.media.ToneGenerator.TONE_PROP_NACK, 52, 130)
                "urgent" -> Triple(android.media.ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 85, 240)
                else -> Triple(android.media.ToneGenerator.TONE_PROP_BEEP, 40, 85) // normal / receive
              }
              val stream = if (kind == "urgent") android.media.AudioManager.STREAM_ALARM else android.media.AudioManager.STREAM_NOTIFICATION
              val tg = android.media.ToneGenerator(stream, vol)
              tg.startTone(tone, ms)
              android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ try { tg.release() } catch (_: Exception) {} }, (ms + 120).toLong())
              true
            }
          }
        }
      } catch (_: Exception) { false }
    }
    /** Is this app installed on the phone? (Only the chat apps listed in the manifest's <queries> can be asked about.) */
    Function("isInstalled") { pkg: String -> try { val info = ctx.packageManager.getApplicationInfo(pkg, 0); info.enabled && (info.flags and android.content.pm.ApplicationInfo.FLAG_INSTALLED) != 0 && ctx.packageManager.getLaunchIntentForPackage(pkg) != null } catch (_: Exception) { false } }
    Function("testAlert") { PollService.showAlert(ctx, "p1", "পরীক্ষা: এভাবেই জরুরি বার্তা বাজবে", "test-" + System.currentTimeMillis()); true }

    /** Alerts this app showed, newest first (for the in-app notification centre). */
    Function("alertHistory") {
      PollService.history(ctx).reversed().map {
        mapOf("id" to it.optString("id"), "title" to it.optString("title"), "text" to it.optString("text"), "sub" to it.optString("sub"),
          "target" to it.optString("target"), "open" to it.optString("open"), "zone" to it.optString("zone", "info"), "at" to it.optDouble("at", 0.0))
      }
    }
    Function("clearAlertHistory") { PollService.clearHistory(ctx); true }

    // Android 11+: সরাসরি এই অ্যাপের নিজের সুইচের পাতা (তালিকা নয়); না মিললে তালিকা।
    Function("openNotificationAccess") {
      if (Build.VERSION.SDK_INT >= 30) {
        val comp = android.content.ComponentName(ctx, VaNotificationListener::class.java).flattenToString()
        val d = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
          .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, comp).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { if (ctx.packageManager.resolveActivity(d, 0) != null) { ctx.startActivity(d); return@Function true } } catch (_: Exception) {}
      }
      open(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
    }
    Function("openDndAccess") { open(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)) }
    // 2026-12-16: "All files access" — so a WhatsApp voice note can be read and turned into text (VoiceNotes.kt).
    Function("openAllFilesAccess") {
      if (Build.VERSION.SDK_INT >= 30) {
        try { open(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + ctx.packageName))) }
        catch (_: Exception) { open(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) }
      } else open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName)))
    }
    Function("openBatterySettings") {
      val i = if (Build.VERSION.SDK_INT >= 23) Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.packageName)) else Intent(Settings.ACTION_SETTINGS)
      open(i)
    }
    /** Vivo "High background power" পাতা: ব্যাটারি-ছাড়ের অনুরোধ (openBatterySettings) এখানে ভুল
     *  পাতা খোলে। ব্যাটারি ব্যবহারের পাতা (ACTION_POWER_USAGE_SUMMARY) খুলুন — সেখানে মালিক
     *  এই অ্যাপটি খুঁজে High background power চালু করবেন। না খুললে অ্যাপের তথ্যের পাতায় পড়ুন। */
    Function("openBatteryUsageSettings") {
      try {
        ctx.startActivity(Intent(Intent.ACTION_POWER_USAGE_SUMMARY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
      } catch (_: Exception) {
        open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName)))
      }
    }
    /** Vivo "High background power" (Settings → Battery → Background power consumption
     *  management) — AOSP-এর কোনো intent এই পাতা খোলে না। Vivo-র নিজের কম্পোনেন্টগুলো
     *  চেষ্টা করুন (undocumented, ROM ভেদে বদলাতে পারে — resolveActivity দিয়ে যাচাই করা
     *  হয়, না মিললে কিছুই ভাঙে না); না মিললে ব্যাটারি ব্যবহারের পাতায় পড়ুন এবং false
     *  ফেরান, যাতে UI সৎভাবে বলে সঠিক পাতা সরাসরি খোলা যায়নি। */
    Function("openVivoBackgroundPowerSettings") {
      if (Build.VERSION.SDK_INT >= 34 && openOwnBatteryPage()) return@Function true
      openFirst(
        listOf(
          "com.vivo.abe" to "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity",
          "com.vivo.abe" to "com.vivo.abe.ui.ExcessivePowerManagerActivity",
          "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity",
          "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
        ),
        Intent(Intent.ACTION_POWER_USAGE_SUMMARY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      )
    }
    /** Vivo অটোস্টার্ট পাতা (Settings → Applications → Autostart / iManager → Autostart) —
     *  App info-তে এই সুইচ নেই, তাই সেখানে পাঠানো ভুল। Vivo-র নিজের কম্পোনেন্ট চেষ্টা করুন;
     *  না মিললে অ্যাপের তথ্যের পাতায় পড়ুন এবং false ফেরান। */
    Function("openAutostartSettings") {
      // Funtouch 15 has no separate autostart page any more: it is part of background power.
      if (Build.VERSION.SDK_INT >= 34 && openOwnBatteryPage()) return@Function true
      openFirst(
        listOf(
          "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
          "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.BgStartUpManagerActivity",
          "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.PurviewTabActivity",
        ),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      )
    }
    /** আঙুলের ছাপ/মুখ সেট করা (Biometric enroll, API 30+): না থাকলে ফোনের নিরাপত্তা
     *  সেটিংসে পড়ুন। false মানে কোনো পাতাই খোলা যায়নি। */
    Function("openBiometricEnroll") {
      if (Build.VERSION.SDK_INT >= 30) {
        val authenticators = android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG or android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
        open(Intent(Settings.ACTION_BIOMETRIC_ENROLL).putExtra(Settings.EXTRA_BIOMETRIC_AUTHENTICATORS_ALLOWED, authenticators))
      } else {
        open(Intent(Settings.ACTION_SECURITY_SETTINGS))
      }
    }
    /** এই অ্যাপের নিজের নোটিফিকেশন সেটিংস (API 26+): POST_NOTIFICATIONS স্থায়ীভাবে
     *  বন্ধ হলে এখান থেকে চালু করতে হয়। না থাকলে অ্যাপের তথ্যের পাতায় পড়ুন। */
    Function("openAppNotificationSettings") {
      if (Build.VERSION.SDK_INT >= 26) {
        open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName))
      } else {
        open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName)))
      }
    }
    /** Phase 5 — ফোনের তাপমাত্রা (Android PowerManager thermal status, API 29+): 0=none, 1=light,
        2=moderate, 3=severe, 4=critical, 5=emergency, 6=shutdown. -1 = এই ফোনে মাপা যায় না।
        ৩+ হলে ফোনের ছোট মডেল থামে (onDevice.ts HEAT_THERMAL_STOP)। */
    Function("thermalStatus") {
      if (Build.VERSION.SDK_INT < 29) -1
      else try {
        (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).currentThermalStatus
      } catch (_: Exception) { -1 }
    }
    /** Phase 5 — llama.rn নেটিভ মডিউল এই বিল্ডে আছে কি না (best-effort: ক্লাসের নামে ধরা হয়)।
        না থাকলে ফোনের ছোট মডেলের সব পথ "এই ফোনে নেই" বলে — কখনো ভান করে না। */
    Function("isLlamaAvailable") {
      try {
        Class.forName("com.rnllama.RNLlamaModule")
        true
      } catch (_: Exception) {
        try { Class.forName("com.rnllama.LlamaModule"); true } catch (_: Exception) { false }
      }
    }
    /** Phase 10 — FCM জাগানো: Firebase (firebase-messaging) এই বিল্ডে আছে কি না। না থাকলে সুইচ কিছু করে না। */
    Function("isFcmWakeAvailable") {
      try { Class.forName("com.google.firebase.messaging.FirebaseMessagingService"); true } catch (_: Exception) { false }
    }
    /** Phase 10 — FcmWakeReceiver চালু/বন্ধ। Firebase না থাকলে সবসময় বন্ধ থাকে — সুইচ যতই চালু থাকুক, কিছু বদলায় না। */
    Function("setFcmWake") { on: Boolean ->
      try {
        val available = try { Class.forName("com.google.firebase.messaging.FirebaseMessagingService"); true } catch (_: Exception) { false }
        val enable = on && available
        val comp = android.content.ComponentName(ctx, FcmWakeReceiver::class.java)
        ctx.packageManager.setComponentEnabledSetting(
          comp,
          if (enable) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
          PackageManager.DONT_KILL_APP,
        )
        enable
      } catch (_: Exception) { false }
    }
    Function("openExactAlarmSettings") {
      val i = if (Build.VERSION.SDK_INT >= 31) Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + ctx.packageName)) else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))
      open(i)
    }
    Function("openFullScreenSettings") {
      val i = if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + ctx.packageName)) else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))
      open(i)
    }
    // Old SMS from the phone's own store (READ_SMS, owner decision): newest first, at most `limit`, only the last `days` (0 = all).
    AsyncFunction("smsHistory") { days: Int, limit: Int, promise: Promise ->
      val c = ctx
      io.execute {
        val out = org.json.JSONArray()
        try {
          val from = if (days > 0) System.currentTimeMillis() - days * 86_400_000L else 0L
          c.contentResolver.query(android.provider.Telephony.Sms.CONTENT_URI, arrayOf("address", "body", "date", "type"),
            "date >= ? AND (type = 1 OR type = 2)", arrayOf(from.toString()), "date DESC")?.use { cur ->
            while (cur.moveToNext() && out.length() < limit.coerceIn(1, 3000)) {
              val a = cur.getString(0) ?: continue
              out.put(org.json.JSONObject().put("a", a.take(40)).put("b", (cur.getString(1) ?: "").take(4000)).put("t", cur.getLong(2)).put("k", cur.getInt(3)))
            }
          }
          promise.resolve(out.toString())
        } catch (e: Exception) { promise.resolve("ERR:" + e.javaClass.simpleName) }
      }
    }
    Function("requestDeviceAdmin") {
      open(Intent(android.app.admin.DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
        .putExtra(android.app.admin.DevicePolicyManager.EXTRA_DEVICE_ADMIN, Guard.component(ctx))
        .putExtra(android.app.admin.DevicePolicyManager.EXTRA_ADD_EXPLANATION, "চালু থাকলে কেউ SUMONIX AI মুছতে বা সুরক্ষা বন্ধ করতে চাইলে আপনার Telegram-এ সঙ্গে সঙ্গে খবর যাবে। এটি কখনো ফোনের কিছু মোছে না।"))
    }
    Function("openAppSettings") { open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))) }
    Function("hasSharedMedia") {
      val intent = appContext.currentActivity?.intent
      intent != null && intent.action == Intent.ACTION_SEND
    }
    AsyncFunction("readSharedMedia") { promise: Promise ->
      val act = appContext.currentActivity
      val intent = act?.intent
      if (intent == null || intent.action != Intent.ACTION_SEND) { promise.resolve(null); return@AsyncFunction }
      @Suppress("DEPRECATION")
      val uri = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
      val mimeHint = intent.type ?: ""
      intent.action = null
      intent.removeExtra(Intent.EXTRA_STREAM)
      if (uri == null) { promise.resolve(null); return@AsyncFunction }
      val c = ctx
      io.execute { promise.resolve(readUriMedia(c, uri, mimeHint)) }
    }
    AsyncFunction("readMediaUri") { uriStr: String, mimeHint: String, promise: Promise ->
      val c = ctx
      val uri = Uri.parse(uriStr)
      if (!isAllowedReadUri(c, uri)) { promise.resolve(mapOf("ok" to false, "error" to "অননুমোদিত ফাইল পথ")); return@AsyncFunction }
      io.execute { promise.resolve(readUriMedia(c, uri, mimeHint)) }
    }
    AsyncFunction("readChatFile") { uriStr: String, promise: Promise ->
      val c = ctx
      val uri = Uri.parse(uriStr)
      if (!isAllowedReadUri(c, uri)) { promise.resolve(mapOf("ok" to false, "error" to "অননুমোদিত ফাইল পথ")); return@AsyncFunction }
      io.execute { promise.resolve(readChatText(c, uri)) }
    }
    /** Streaming SHA-256 of a whole file (e.g. verifying a downloaded model): read in chunks on a worker
     *  thread, never loaded into memory. Accepts a content:// URI (grant-checked by Android), a file:// URI,
     *  or a bare absolute path — file paths only inside this app's own private/cache/external-app dirs. */
    AsyncFunction("hashFileSha256") { path: String, promise: Promise ->
      val c = ctx
      io.execute { promise.resolve(streamSha256(c, path)) }
    }
    /** RAM + free space of this phone, for choosing an on-phone model that fits (bytes, as doubles). */
    Function("deviceMemory") {
      val c = ctx
      val mi = android.app.ActivityManager.MemoryInfo()
      try { (c.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager).getMemoryInfo(mi) } catch (_: Exception) {}
      val free = try { c.filesDir.usableSpace.toDouble() } catch (_: Exception) { 0.0 }
      // Max clock of each core (kHz) — "fast cores" (>= 2.0 GHz) decide whether a big model is quick enough.
      val n = Runtime.getRuntime().availableProcessors()
      val freqs = (0 until n).mapNotNull { i ->
        try { java.io.File("/sys/devices/system/cpu/cpu$i/cpufreq/cpuinfo_max_freq").readText().trim().toLongOrNull() } catch (_: Exception) { null }
      }
      val fastCores = if (freqs.isEmpty()) -1 else freqs.count { it >= 2_000_000L }
      val maxMhz = if (freqs.isEmpty()) -1 else (freqs.maxOrNull()!! / 1000L).toInt()
      mapOf(
        "fastCores" to fastCores, "maxMhz" to maxMhz,
        "totalRam" to mi.totalMem.toDouble(), "availRam" to mi.availMem.toDouble(), "lowRam" to mi.lowMemory,
        "freeStorage" to free, "cores" to Runtime.getRuntime().availableProcessors(),
        "abi" to (android.os.Build.SUPPORTED_ABIS.firstOrNull() ?: ""),
      )
    }
    AsyncFunction("startVoiceInput") { lang: String, promise: Promise ->
      val act = appContext.currentActivity
      if (act == null) {
        promise.resolve(mapOf("ok" to false, "error" to "অ্যাক্টিভিটি পাওয়া যায়নি"))
        return@AsyncFunction
      }
      try {
        voicePromise?.resolve(mapOf("ok" to false, "error" to "বাতিল হয়েছে"))
        voicePromise = promise
        val intent = Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
          putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
          putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE, if (lang.isNotBlank()) lang else "bn-BD")
          putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT, "বলুন, সহকারী শুনছে...")
          putExtra(android.speech.RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
          // Owner 2026-12-14: he speaks with pauses — wait longer before deciding he has finished.
          putExtra(android.speech.RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 4000L)
          putExtra(android.speech.RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3500L)
          putExtra(android.speech.RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 3500L)
        }
        act.startActivityForResult(intent, VOICE_REQ_CODE)
      } catch (e: Exception) {
        voicePromise = null
        promise.resolve(mapOf("ok" to false, "error" to "এই ফোনে ভয়েস ইনপুট চালু করা যায়নি"))
      }
    }
    /** Live voice talk: words while he speaks, the mic follows his voice, a breath never ends the turn (LiveVoice.kt). */
    AsyncFunction("startLiveListen") { lang: String, pauseMs: Double, promise: Promise ->
      if (!granted(Manifest.permission.RECORD_AUDIO)) {
        promise.resolve(mapOf("ok" to false, "error" to "no_permission")); return@AsyncFunction
      }
      stopAudioPlayer() // never listen to our own voice
      live().start(lang, pauseMs.toLong()) { promise.resolve(it) }
    }
    Function("stopLiveListen") { liveVoice?.stop(); true }
    Function("setSpeechVoice") { gender: String -> speechGender = if (gender == "male") "male" else "female"; true }
    Function("cancelLiveListen") { liveVoice?.cancel(); true }
    /** GAP-06: Optional full-duplex PCM audio streaming for Gemini 4 Live (PcmDuplex.kt). */
    Function("startPcmDuplex") {
      if (!granted(Manifest.permission.RECORD_AUDIO)) false else duplex().start()
    }
    Function("stopPcmDuplex") { pcmDuplex?.stop(); true }
    Function("playPcmChunk") { b64: String -> pcmDuplex?.playChunk(b64) ?: false }
    Function("stopPcmPlayback") { pcmDuplex?.stopPlayback(); true }
    OnActivityResult { _, payload ->
      if (payload.requestCode == VOICE_REQ_CODE) {
        val p = voicePromise
        voicePromise = null
        if (p != null) {
          val matches = payload.data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)
          val text = matches?.firstOrNull()?.trim().orEmpty()
          if (text.isNotEmpty()) p.resolve(mapOf("ok" to true, "text" to text))
          else p.resolve(mapOf("ok" to false, "error" to "কোনো কথা শোনা যায়নি"))
        }
      }
    }
    AsyncFunction("playAudioBase64") { dataB64: String, mime: String, promise: Promise ->
      val c = ctx
      audioExec.execute {
        try {
          stopAudioPlayer()
          val bytes = android.util.Base64.decode(dataB64, android.util.Base64.DEFAULT)
          if (bytes.isEmpty() || bytes.size > 8_000_000) {
            promise.resolve(mapOf("ok" to false, "error" to "অডিও ফাইলটি পড়া যায়নি"))
            return@execute
          }
          val ext = when {
            mime.contains("ogg", ignoreCase = true) || mime.contains("opus", ignoreCase = true) -> ".ogg"
            mime.contains("mp4", ignoreCase = true) || mime.contains("m4a", ignoreCase = true) -> ".m4a"
            mime.contains("wav", ignoreCase = true) -> ".wav"
            else -> ".mp3"
          }
          val tmp = java.io.File.createTempFile("va_voice_", ext, c.cacheDir)
          tmp.writeBytes(bytes)
          val mp = android.media.MediaPlayer()
          try {
            mp.setAudioAttributes(
              android.media.AudioAttributes.Builder()
                .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
            )
            mp.setDataSource(tmp.absolutePath)
            mp.setOnCompletionListener { stopAudioPlayer() }
            mp.setOnErrorListener { _, _, _ -> stopAudioPlayer(); true }
            mp.prepare()
          } catch (e: Exception) {
            // prepare()/setDataSource() failed before the player was handed to audioPlayer: it is
            // ours to release, or every corrupt voice file leaks a native MediaPlayer.
            try { mp.release() } catch (_: Exception) {}
            throw e
          }
          synchronized(audioLock) {
            audioPlayer = mp
            audioFile = tmp
          }
          mp.start()
          emitAudioState(true)
          promise.resolve(mapOf("ok" to true, "durationMs" to mp.duration))
        } catch (e: Exception) {
          stopAudioPlayer()
          promise.resolve(mapOf("ok" to false, "error" to (e.message ?: "ভয়েস চালানো যায়নি")))
        }
      }
    }
    Function("stopAudio") {
      stopAudioPlayer()
      true
    }
    OnDestroy {
      liveVoice?.cancel()
      pcmDuplex?.stop()
      stopAudioPlayer()
      try { audioExec.shutdownNow() } catch (_: Exception) {}
      try { io.shutdownNow() } catch (_: Exception) {}
    }
  }

  /**
   * Own streaming SHA-256 (java.security.MessageDigest over 64 KiB chunks): the file is never held in
   * memory, so a several-hundred-MB model hashes in constant space. Returns {ok, sha256 (lower-case hex),
   * bytes} or {ok:false, error:<stable code>} — codes, not prose, because callers branch on them.
   * File paths are confined to this app's own directories (canonicalised, so ".." and symlinks cannot
   * escape); content:// URIs rely on Android's per-URI grant, as readMediaUri already does.
   */
  private fun streamSha256(c: Context, rawPath: String): Map<String, Any> {
    val raw = rawPath.trim()
    if (raw.isEmpty()) return mapOf("ok" to false, "error" to "empty-path")
    return try {
      val stream: java.io.InputStream = when {
        raw.startsWith("content://", ignoreCase = true) ->
          c.contentResolver.openInputStream(Uri.parse(raw)) ?: return mapOf("ok" to false, "error" to "open-failed")
        else -> {
          val path = if (raw.startsWith("file://", ignoreCase = true)) Uri.parse(raw).path ?: return mapOf("ok" to false, "error" to "unsupported-path") else raw
          val file = java.io.File(path)
          if (!file.isAbsolute) return mapOf("ok" to false, "error" to "unsupported-path")
          val target = file.canonicalPath
          val roots = listOfNotNull(c.filesDir, c.cacheDir, c.getExternalFilesDir(null), c.externalCacheDir)
            .mapNotNull { try { it.canonicalPath } catch (_: Exception) { null } }
          if (roots.none { target.startsWith(it + java.io.File.separator) }) return mapOf("ok" to false, "error" to "unsupported-path")
          if (!file.isFile) return mapOf("ok" to false, "error" to "file-not-found")
          java.io.FileInputStream(file)
        }
      }
      val digest = java.security.MessageDigest.getInstance("SHA-256")
      var bytes = 0L
      stream.use { s ->
        val buf = ByteArray(64 * 1024)
        while (true) {
          val n = s.read(buf)
          if (n < 0) break
          if (n == 0) continue  // a 0-byte read is not EOF; stopping here would hash only a prefix and call it done
          digest.update(buf, 0, n)
          bytes += n
        }
      }
      val hex = digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
      mapOf("ok" to true, "sha256" to hex, "bytes" to bytes.toDouble())
    } catch (e: SecurityException) {
      mapOf("ok" to false, "error" to "unsupported-path")
    } catch (e: java.io.FileNotFoundException) {
      mapOf("ok" to false, "error" to "file-not-found")
    } catch (e: Exception) {
      mapOf("ok" to false, "error" to "read-failed:${e.javaClass.simpleName}")
    }
  }

  private fun isAllowedReadUri(c: Context, uri: Uri): Boolean {
    val scheme = uri.scheme?.lowercase() ?: return false
    if (scheme == "content") return true
    if (scheme == "file") {
      val path = uri.path ?: return false
      return try {
        val target = java.io.File(path).canonicalPath
        val cache = c.cacheDir.canonicalPath
        target.startsWith(cache + java.io.File.separator)
      } catch (_: Exception) { false }
    }
    return false
  }

  private fun readChatText(c: Context, uri: Uri): Map<String, Any> {
    return try {
      val stream = c.contentResolver.openInputStream(uri) ?: return mapOf("ok" to false, "error" to "ফাইল খোলা যায়নি")
      val raw = stream.use { s ->
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(16384)
        var total = 0
        while (true) {
          val n = s.read(buf)
          if (n <= 0) break
          total += n
          if (total > 12_000_000) return mapOf("ok" to false, "error" to "ফাইলটি ১২ MB-এর বেশি; ছোট অংশ বাছুন")
          out.write(buf, 0, n)
        }
        out.toByteArray()
      }
      if (raw.size >= 4 && raw[0] == 0x50.toByte() && raw[1] == 0x4B.toByte()) {
        var bestText: String? = null
        java.util.zip.ZipInputStream(java.io.ByteArrayInputStream(raw)).use { zis ->
          var entry = zis.nextEntry
          while (entry != null) {
            if (!entry.isDirectory && !entry.name.startsWith("__MACOSX") && entry.name.endsWith(".txt", ignoreCase = true)) {
              val txtOut = java.io.ByteArrayOutputStream()
              val buf = ByteArray(16384)
              var total = 0
              while (true) {
                val n = zis.read(buf)
                if (n <= 0) break
                total += n
                if (total > 4_000_000) break
                txtOut.write(buf, 0, n)
              }
              val candidate = txtOut.toString("UTF-8")
              if (bestText == null || candidate.length > bestText!!.length) bestText = candidate
            }
            zis.closeEntry()
            entry = zis.nextEntry
          }
        }
        val found = bestText ?: return mapOf("ok" to false, "error" to "এই ZIP ফাইলের ভেতরে কোনো .txt চ্যাট ফাইল পাওয়া যায়নি")
        return mapOf("ok" to true, "text" to found)
      }
      val limit = minOf(raw.size, 4_000_000)
      mapOf("ok" to true, "text" to String(raw, 0, limit, Charsets.UTF_8))
    } catch (e: Exception) {
      mapOf("ok" to false, "error" to (e.message ?: "ফাইল পড়া যায়নি"))
    }
  }

  private fun readUriMedia(c: Context, uri: Uri, mimeHint: String): Map<String, Any>? {
    return try {
      val mime = (c.contentResolver.getType(uri) ?: mimeHint).ifBlank { "application/octet-stream" }
      val stream = c.contentResolver.openInputStream(uri) ?: return mapOf("ok" to false, "error" to "ফাইল খোলা যায়নি")
      val buf = java.io.ByteArrayOutputStream()
      val tmp = ByteArray(16384)
      var total = 0
      stream.use { s ->
        while (true) {
          val n = s.read(tmp)
          if (n <= 0) break
          total += n
          if (total > 5_000_000) return mapOf("ok" to false, "error" to "ফাইলটি ৫ MB-এর বেশি")
          buf.write(tmp, 0, n)
        }
      }
      val b64 = android.util.Base64.encodeToString(buf.toByteArray(), android.util.Base64.NO_WRAP)
      val name = uri.lastPathSegment?.substringAfterLast('/') ?: ""
      mapOf("ok" to true, "mime" to mime, "name" to name.take(80), "dataB64" to b64)
    } catch (e: Exception) {
      mapOf("ok" to false, "error" to (e.message ?: "ফাইল পড়া যায়নি"))
    }
  }
}
