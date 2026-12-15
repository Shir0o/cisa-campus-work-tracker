package __PACKAGE__

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.widget.RemoteViews

/**
 * The count widgets (On you, Around the team, Not reached yet): one big number
 * and its label from the snapshot. A signed-out snapshot shows only its
 * signed-out label, never a number. Home screen only.
 */
abstract class CountWidgetProvider : AppWidgetProvider() {
  /** The app path a tap opens. */
  protected abstract val path: String

  /** This widget's name in the snapshot's `labels`, and its count's key. */
  protected abstract val labelKey: String
  protected abstract val countKey: String

  /** The widget's own name, shown before the app has written a snapshot. */
  protected abstract val fallbackLabel: Int

  /** True when only Full-timers have this number. */
  protected open val fullTimersOnly = false

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (appWidgetId in appWidgetIds) {
      appWidgetManager.updateAppWidget(appWidgetId, buildViews(context))
    }
  }

  private fun buildViews(context: Context): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.count_widget)
    val snapshot = SnapshotStore.load(context)
    val labels = snapshot?.optJSONObject("labels")

    var figure = ""
    val caption: String
    when {
      snapshot == null -> {
        figure = "–"
        caption = context.getString(fallbackLabel)
      }
      !snapshot.optBoolean("signedIn", false) -> caption = labels?.optString("signedOut") ?: ""
      fullTimersOnly && !snapshot.optBoolean("isFullTimer", false) ->
        caption = labels?.optString("forFullTimers") ?: ""
      else -> {
        caption = labels?.optString(labelKey) ?: ""
        val count = snapshot.optJSONObject(countKey)
        figure = if (count != null) count.optInt("count").toString() else "–"
      }
    }

    views.setTextViewText(R.id.count_widget_figure, figure)
    views.setTextViewText(R.id.count_widget_label, caption)
    views.setOnClickPendingIntent(R.id.count_widget_root, WidgetLinks.open(context, path))
    return views
  }
}
