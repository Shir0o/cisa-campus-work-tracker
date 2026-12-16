package __PACKAGE__

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import java.util.Calendar

/** Deep links into the app, shared by every widget. */
object WidgetLinks {
  /** The app's URL scheme (expo.scheme), filled in by the config plugin. */
  const val SCHEME = "__URL_SCHEME__"

  /** `<scheme>://<path>`, e.g. `url("quick-add")` opens app/quick-add.tsx. */
  fun url(path: String): String = "$SCHEME://$path"

  /** A tap that opens `path` in the app. Taps that share a `path` but must
   *  stay separate (one per list row) need distinct `requestCode`s. */
  fun open(context: Context, path: String, requestCode: Int = 0): PendingIntent {
    val intent = Intent(context, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse(url(path))
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    return PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }
}

/**
 * A widget whose content depends on the local day (the counts, Today, Prayer).
 * It redraws at the next local midnight, on a clock or time zone change, and
 * after a reboot, so with the app closed yesterday's counts are hidden and
 * Today and Prayer move on to the new day. Every redraw re-arms the midnight
 * alarm. The alarm is allowed while the phone is idle (Doze); the daily widget
 * receivers also hear ACTION_BOOT_COMPLETED (plugins/withWidgets.js, which
 * declares RECEIVE_BOOT_COMPLETED) so a reboot re-arms it.
 */
abstract class DayWidgetProvider : AppWidgetProvider() {
  /** This widget's views, drawn from the snapshot. */
  protected abstract fun buildViews(context: Context): RemoteViews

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

  /** The clock or time zone changed (registered in the manifest by
   *  plugins/withWidgets.js): "today" may be another day now. After a reboot
   *  the alarm is gone, so redraw to re-arm it. */
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_TIME_CHANGED,
      Intent.ACTION_TIMEZONE_CHANGED,
      Intent.ACTION_BOOT_COMPLETED -> {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, javaClass))
        if (ids.isNotEmpty()) onUpdate(context, manager, ids)
      }
      else -> super.onReceive(context, intent)
    }
  }

  override fun onDisabled(context: Context) {
    context.getSystemService(AlarmManager::class.java)?.cancel(midnightIntent(context))
  }

  /** Redraw at the next local midnight. Inexact is fine: a few minutes late.
   *  RTC_WAKEUP + setAndAllowWhileIdle lets it fire while the phone is asleep
   *  or in Doze; after a reboot the receiver re-arms it. */
  private fun scheduleMidnightRefresh(context: Context) {
    val midnight = Calendar.getInstance().apply {
      add(Calendar.DAY_OF_YEAR, 1)
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 5)
      set(Calendar.MILLISECOND, 0)
    }
    context.getSystemService(AlarmManager::class.java)
      ?.setAndAllowWhileIdle(
        AlarmManager.RTC_WAKEUP,
        midnight.timeInMillis,
        midnightIntent(context),
      )
  }

  /** One per widget class: the Intent names this class, so the alarms of
   *  different widgets never replace one another. */
  private fun midnightIntent(context: Context): PendingIntent {
    val ids = AppWidgetManager.getInstance(context)
      .getAppWidgetIds(ComponentName(context, javaClass))
    val intent = Intent(context, javaClass)
      .setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
      .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
    return PendingIntent.getBroadcast(
      context,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }
}
