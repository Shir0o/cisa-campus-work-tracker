package __PACKAGE__

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.widget.RemoteViews

/**
 * Home screen "Prayer" widget: one of your own prayers, changing daily. Shown on
 * the Home Screen only, because prayer text is personal. Tap opens the prayer
 * log.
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
  }

  private fun buildViews(context: Context): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.prayer_widget)
    // Only the signed-in snapshot is drawn; a signed-out one shows its label.
    val snapshot = SnapshotStore.load(context)
    val signedIn = snapshot?.optBoolean("signedIn", false) == true
    val labels = snapshot?.optJSONObject("labels")

    views.setTextViewText(R.id.prayer_widget_title, if (signedIn) labels?.optString("prayer") ?: "" else "")
    val prayer = if (signedIn) snapshot?.optJSONObject("prayer") else null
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
