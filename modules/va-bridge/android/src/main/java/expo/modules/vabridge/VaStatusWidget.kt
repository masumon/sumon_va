package expo.modules.vabridge

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.widget.RemoteViews

/**
 * Plan §11.3 — Home/Lock-screen live status widget showing sync state & queued outbox count
 * with zero extra Compose/Glance dependencies. Tapping opens the app right away.
 */
class VaStatusWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (id in appWidgetIds) updateOne(context, appWidgetManager, id)
  }

  companion object {
    fun refreshAll(ctx: Context) {
      try {
        val mgr = AppWidgetManager.getInstance(ctx)
        val ids = mgr.getAppWidgetIds(ComponentName(ctx, VaStatusWidget::class.java))
        for (id in ids) updateOne(ctx, mgr, id)
      } catch (_: Exception) {}
    }

    private fun updateOne(ctx: Context, mgr: AppWidgetManager, id: Int) {
      val views = RemoteViews(ctx.packageName, R.layout.va_status_widget)
      val alive = PollService.alive
      val q = Outbox.size(ctx)
      val line = when {
        !Store.paired(ctx) -> "অ্যাপ খুলুন ও সংযোগ দিন"
        alive && q > 0 -> "সচল ✓ · পাঠানো বাকি $q টি"
        alive -> "সচল ✓ · সব ঠিক আছে"
        else -> "সিঙ্ক থেমে আছে — খুলতে ট্যাপ করুন"
      }
      views.setTextViewText(R.id.va_widget_status, line)
      // Healthy → home; something wrong (or not paired yet) → the page that fixes it.
      val pi = when {
        !Store.paired(ctx) -> NotifUi.openPendingIntent(ctx, "login", 901)
        else -> PollService.serviceOpenIntent(ctx)
      }
      if (pi != null) views.setOnClickPendingIntent(R.id.va_widget_root, pi)
      mgr.updateAppWidget(id, views)
    }
  }
}
