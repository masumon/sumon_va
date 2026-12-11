package expo.modules.vabridge

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Single-shot, opt-in Accessibility helper for Solution 3 ("অটো-Send"):
 * Only acts for 15 seconds after the owner explicitly triggers `autoSendInApp` AND `ChatOpener` confirmed the exact
 * person's chat opened directly (`how == "chat"`). Taps the Send button ONCE and disarms immediately.
 * Off by default until the owner enables it in Android Accessibility Settings.
 */
object AutoSendQueue {
  private data class Pending(val pkg: String, val targetName: String, val expiresAt: Long)

  @Volatile private var pending: Pending? = null

  // Honest outcome of the last armed attempt, so the caller can tell
  // "WhatsApp really sent" from "chat opened but Send was never tapped"
  // instead of assuming success (that assumption hid the SMS fallback).
  @Volatile var lastResult: String? = null
    private set
  @Volatile var lastResultAt: Long = 0L
    private set

  fun arm(pkg: String, targetName: String = "", ttlMs: Long = 15_000L) {
    lastResult = null
    pending = Pending(pkg, targetName.trim(), System.currentTimeMillis() + ttlMs)
  }

  fun peekTarget(pkg: String?): String? {
    val p = pending ?: return null
    if (System.currentTimeMillis() > p.expiresAt) {
      pending = null
      if (lastResult == null) { lastResult = "expired"; lastResultAt = System.currentTimeMillis() }
      return null
    }
    return if (pkg != null && p.pkg == pkg) p.targetName else null
  }

  fun disarm(reason: String = "disarmed") {
    if (pending != null && lastResult == null) {
      lastResult = reason
      lastResultAt = System.currentTimeMillis()
    }
    pending = null
  }

  fun markTapped() {
    lastResult = "tapped"
    lastResultAt = System.currentTimeMillis()
    pending = null
  }

  /** Waits (on a background thread) for the tap outcome. True only when Send was really tapped. */
  fun awaitTapped(timeoutMs: Long): Boolean {
    val deadline = System.currentTimeMillis() + timeoutMs
    while (System.currentTimeMillis() < deadline) {
      when (lastResult) {
        "tapped" -> return true
        null -> Thread.sleep(200)
        else -> return false
      }
    }
    return lastResult == "tapped"
  }
}

class VaAutoSendService : AccessibilityService() {
  private val blockedPackages = setOf(
    "com.bkash.businessapp", "com.bKash.customerapp", "com.konasl.nagad",
    "com.dbbl.mbs.apps.main", "com.rocket", "com.upay", "com.tap",
  )
  private val pauseWords = listOf(
    "pay", "transfer", "delete", "grant permission", "otp", "password",
    "পে করুন", "মুছুন", "পাসওয়ার্ড", "ওটিপি", "পিন দিন",
  )

  private fun hasSensitiveUi(node: AccessibilityNodeInfo?, depth: Int = 0): Boolean {
    if (node == null || depth > 8) return false
    val txt = ((node.text?.toString() ?: "") + " " + (node.contentDescription?.toString() ?: "")).lowercase()
    if (txt.isNotBlank() && pauseWords.any { txt.contains(it) }) return true
    for (i in 0 until minOf(node.childCount, 24)) {
      if (hasSensitiveUi(node.getChild(i), depth + 1)) return true
    }
    return false
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val pkg = event?.packageName?.toString() ?: return
    if (pkg in blockedPackages || pkg.contains("bank", ignoreCase = true) || pkg.contains("bkash", ignoreCase = true) || pkg.contains("nagad", ignoreCase = true)) {
      AutoSendQueue.disarm()
      return
    }
    val expected = AutoSendQueue.peekTarget(pkg) ?: return
    val root = rootInActiveWindow ?: return
    if (hasSensitiveUi(root)) {
      AutoSendQueue.disarm()
      return
    }
    if (expected.length >= 2) {
      val headerIds = listOf(
        "$pkg:id/conversation_contact_name",
        "com.whatsapp:id/conversation_contact_name",
        "com.whatsapp.w4b:id/conversation_contact_name",
        "com.facebook.orca:id/thread_title",
        "org.telegram.messenger:id/action_bar_title",
        "com.imo.android.imoim:id/tv_name",
      )
      val hdr = headerIds.firstNotNullOfOrNull { id ->
        root.findAccessibilityNodeInfosByViewId(id)?.firstOrNull()?.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
      }
      if (hdr != null) {
        val hLow = hdr.lowercase()
        val expLow = expected.lowercase()
        val hDigits = hdr.filter { it.isDigit() }
        val expDigits = expected.filter { it.isDigit() }
        val digitsMatch = expDigits.length >= 6 && hDigits.endsWith(expDigits.takeLast(8))
        val nameMatch = hLow.contains(expLow) || expLow.contains(hLow)
        if (!nameMatch && !digitsMatch) {
          AutoSendQueue.disarm()
          return
        }
      }
    }
    try {
      val btn = findSendButton(root, pkg) ?: return
      if (btn.isClickable && btn.isEnabled) {
        val clicked = btn.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        if (clicked) AutoSendQueue.markTapped() else AutoSendQueue.disarm("tap_failed")
      }
    } catch (_: Exception) {
      AutoSendQueue.disarm()
    }
  }

  override fun onInterrupt() {
    AutoSendQueue.disarm()
  }

  private fun findSendButton(root: AccessibilityNodeInfo, pkg: String): AccessibilityNodeInfo? {
    val ids = listOf(
      "$pkg:id/send",
      "com.whatsapp:id/send",
      "com.whatsapp.w4b:id/send",
      "com.facebook.orca:id/composer_send_button",
      "org.telegram.messenger:id/chat_send_button",
      "com.imo.android.imoim:id/btn_send",
    )
    for (id in ids) {
      val hits = root.findAccessibilityNodeInfosByViewId(id)
      val clickable = hits?.firstOrNull { it.isClickable && it.isEnabled }
      if (clickable != null) return clickable
    }
    return findByDesc(root)
  }

  private fun findByDesc(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
    if (node == null) return null
    val desc = node.contentDescription?.toString()?.trim()?.lowercase()
    if (node.isClickable && node.isEnabled && (desc == "send" || desc == "send message" || desc == "পাঠান")) return node
    for (i in 0 until node.childCount) {
      val hit = findByDesc(node.getChild(i))
      if (hit != null) return hit
    }
    return null
  }

  companion object {
    fun isEnabled(ctx: Context): Boolean {
      return try {
        val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val me = ComponentName(ctx, VaAutoSendService::class.java).flattenToString()
        val shortMe = ComponentName(ctx, VaAutoSendService::class.java).flattenToShortString()
        enabled.split(':').any { it.equals(me, ignoreCase = true) || it.equals(shortMe, ignoreCase = true) }
      } catch (_: Exception) {
        false
      }
    }
  }
}
