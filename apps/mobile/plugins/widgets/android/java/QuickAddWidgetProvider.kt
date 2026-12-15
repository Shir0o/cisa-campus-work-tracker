package __PACKAGE__

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.widget.RemoteViews

/**
 * Home screen "Quick add" widget (§26): one button that opens the app's
 * quick-add screen. No data is shown and no text is entered here.
 */
class QuickAddWidgetProvider : AppWidgetProvider() {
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
    val views = RemoteViews(context.packageName, R.layout.quick_add_widget)
    views.setOnClickPendingIntent(R.id.quick_add_widget_root, WidgetLinks.open(context, "quick-add"))
    return views
  }
}
