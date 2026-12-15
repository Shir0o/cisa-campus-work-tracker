package __PACKAGE__

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import org.json.JSONObject

/**
 * Home screen "Prayer" widget: one of your own prayers, changing daily. Shown on
 * the Home Screen only, because prayer text is personal. Tap opens the prayer
 * log. Today's prayer comes from the snapshot's `prayerWeek`, and an alarm at
 * the next local midnight redraws it, so it rolls over with the app closed.
 */
class PrayerWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (appWidgetId in appWidgetIds) {
      appWidgetManager.updateAppWidget(appWidgetId, buildViews(context))
    }
    scheduleMidnightRefresh(context)
  }

  override fun onDisabled(context: Context) {
    context.getSystemService(AlarmManager::class.java)?.cancel(midnightIntent(context))
  }

  /** Redraw at the next local midnight. Inexact is fine: a few minutes late. */
  private fun scheduleMidnightRefresh(context: Context) {
    val midnight = Calendar.getInstance().apply {
      add(Calendar.DAY_OF_YEAR, 1)
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 5)
      set(Calendar.MILLISECOND, 0)
    }
    context.getSystemService(AlarmManager::class.java)
      ?.set(AlarmManager.RTC, midnight.timeInMillis, midnightIntent(context))
  }

  private fun midnightIntent(context: Context): PendingIntent {
    val ids = AppWidgetManager.getInstance(context)
      .getAppWidgetIds(ComponentName(context, PrayerWidgetProvider::class.java))
    val intent = Intent(context, PrayerWidgetProvider::class.java)
      .setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
      .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
    return PendingIntent.getBroadcast(
      context,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  /** Today's entry in `prayerWeek`, else the prayer picked when it was written. */
  private fun todaysPrayer(snapshot: JSONObject?): JSONObject? {
    val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    val week = snapshot?.optJSONArray("prayerWeek")
    if (week != null) {
      for (i in 0 until week.length()) {
        val day = week.optJSONObject(i)
        if (day?.optString("date") == today) return day
      }
    }
    return snapshot?.optJSONObject("prayer")
  }

  private fun buildViews(context: Context): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.prayer_widget)
    // Only the signed-in snapshot is drawn; a signed-out one shows its label.
    val snapshot = SnapshotStore.load(context)
    val signedIn = snapshot?.optBoolean("signedIn", false) == true
    val labels = snapshot?.optJSONObject("labels")

    views.setTextViewText(R.id.prayer_widget_title, if (signedIn) labels?.optString("prayer") ?: "" else "")
    val prayer = if (signedIn) todaysPrayer(snapshot) else null
    views.setTextViewText(
      R.id.prayer_widget_text,
      when {
        !signedIn -> labels?.optString("signedOut") ?: ""
        prayer != null -> prayer.optString("text")
        else -> labels?.optString("noPrayer") ?: ""
      },
    )
    views.setOnClickPendingIntent(R.id.prayer_widget_root, WidgetLinks.open(context, "prayer-log"))
    return views
  }
}
