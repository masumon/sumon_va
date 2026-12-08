package expo.modules.vabridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Phase 10 — FCM জাগানো রিসিভার (সার্ভার ফোনকে জাগাবে)।
 *
 * Firebase কনফিগ (google-services.json + firebase-messaging লাইব্রেরি) ছাড়া FCM
 * কিছুই পাঠাতে পারে না — সেটা এই বিল্ডে নেই। তাই manifest-এ বন্ধ (enabled=false)
 * আর অ্যাপের সুইচও ডিফল্টে বন্ধ; Firebase বসলে তবেই setFcmWake(true) এটা চালু করে।
 * চালু থাকলে একটাই কাজ: PollService জাগানো — কোনো বার্তা পড়া/পাঠানো নয়।
 */
class FcmWakeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != ACTION_FCM_WAKE || !Store.paired(context)) return
    try { PollService.start(context, fromBackground = true) } catch (_: Exception) { /* ঘুমন্ত ফোনে শুরু না হলে ওয়াচডগই ফেরাবে */ }
  }

  companion object {
    const val ACTION_FCM_WAKE = "expo.modules.vabridge.FCM_WAKE"
  }
}
