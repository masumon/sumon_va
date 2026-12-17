package expo.modules.vabridge

import android.content.Context
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Firebase Cloud Messaging service for high-priority push wake.
 * - onNewToken: saves the FCM token locally and uploads it to POST /device/fcm-token so the server can wake this phone.
 * - onMessageReceived: immediately starts PollService (even from Vivo deep sleep / Doze) so alerts arrive in 1-2 s.
 */
class VaFirebaseMessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    super.onNewToken(token)
    FcmTokenSync.saveAndUpload(applicationContext, token)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    super.onMessageReceived(message)
    if (!Store.paired(applicationContext)) return
    try {
      PollService.start(applicationContext, fromBackground = true)
    } catch (_: Exception) {
      // Fallback: Watchdog / next network tick will still recover PollService.
    }
  }
}

object FcmTokenSync {
  private val io = Executors.newSingleThreadExecutor()
  private const val KEY_FCM_TOKEN = "fcm_token"
  private const val KEY_FCM_SENT = "fcm_token_sent"

  fun saveAndUpload(ctx: Context, token: String) {
    val clean = token.trim()
    if (clean.isEmpty()) return
    Store.prefs(ctx).edit().putString(KEY_FCM_TOKEN, clean).apply()
    uploadIfNeeded(ctx, force = true)
  }

  /** Fetch the current Firebase token (if Firebase is initialized) and upload to server once per token. */
  fun syncCurrentToken(ctx: Context) {
    if (!Store.paired(ctx)) return
    try {
      FirebaseMessaging.getInstance().token.addOnSuccessListener { tok ->
        if (!tok.isNullOrBlank()) saveAndUpload(ctx, tok)
      }
    } catch (_: Exception) {
      // Firebase not initialized (e.g. build without google-services.json) — degrade silently.
    }
  }

  fun uploadIfNeeded(ctx: Context, force: Boolean = false) {
    if (!Store.paired(ctx)) return
    val p = Store.prefs(ctx)
    val tok = p.getString(KEY_FCM_TOKEN, null)?.trim().orEmpty()
    if (tok.isEmpty()) return
    if (!force && p.getString(KEY_FCM_SENT, null) == tok) return
    val appCtx = ctx.applicationContext
    io.execute {
      try {
        val r = Http.call(appCtx, "POST", "/device/fcm-token", JSONObject().put("token", tok).toString())
        if (r.code in 200..299) {
          Store.prefs(appCtx).edit().putString(KEY_FCM_SENT, tok).apply()
        }
      } catch (_: Exception) {
        // Retry next time PollService starts.
      }
    }
  }
}
