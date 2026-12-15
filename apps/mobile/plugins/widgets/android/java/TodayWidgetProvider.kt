package __PACKAGE__

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * Home screen "Today" widget: the day goal and up to three to-dos. Shown on the
 * Home Screen only, because to-do titles can contain people's names. Reads the
 * snapshot only (plugins/widgets/README.md).
 */
class TodayWidgetProvider : AppWidgetProvider() {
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
    val views = RemoteViews(context.packageName, R.layout.today_widget)
    // Only the signed-in snapshot is drawn; a signed-out one shows its label.
    val snapshot = SnapshotStore.load(context)
    val signedIn = snapshot?.optBoolean("signedIn", false) == true
    val labels = snapshot?.optJSONObject("labels")
    // My Day is the app's home tab. There is no per-to-do screen yet, so a row
    // opens the same place; each row has its own PendingIntent to point later.
    views.setOnClickPendingIntent(R.id.today_widget_root, WidgetLinks.open(context, ""))

    val today = if (signedIn) snapshot?.optJSONObject("today") else null
    val todos = today?.optJSONArray("todos")
    val count = minOf(todos?.length() ?: 0, ROWS.size)

    views.setTextViewText(R.id.today_widget_title, labels?.optString("today") ?: "")
    views.setViewVisibility(R.id.today_widget_title, if (signedIn) View.VISIBLE else View.GONE)

    val goal = today?.optJSONObject("dayGoal")
    if (goal != null) {
      views.setTextViewText(
        R.id.today_widget_goal,
        "${labels?.optString("dayGoal")} ${goal.optInt("added")}/${goal.optInt("target")}",
      )
      views.setViewVisibility(R.id.today_widget_goal, View.VISIBLE)
    } else {
      views.setViewVisibility(R.id.today_widget_goal, View.GONE)
    }

    val message = when {
      !signedIn -> labels?.optString("signedOut") ?: ""
      count == 0 -> labels?.optString("noTodos") ?: ""
      else -> null
    }
    views.setViewVisibility(R.id.today_widget_message, if (message == null) View.GONE else View.VISIBLE)
    views.setTextViewText(R.id.today_widget_message, message ?: "")

    for ((index, row) in ROWS.withIndex()) {
      val todo = if (index < count) todos?.optJSONObject(index) else null
      if (todo == null) {
        views.setViewVisibility(row.root, View.GONE)
        continue
      }
      views.setViewVisibility(row.root, View.VISIBLE)
      views.setTextViewText(row.title, todo.optString("title"))
      val due = dueText(todo.optString("due"))
      views.setViewVisibility(row.due, if (due == null) View.GONE else View.VISIBLE)
      views.setTextViewText(row.due, due ?: "")
      views.setOnClickPendingIntent(row.root, WidgetLinks.open(context, "", REQUEST_CODE_BASE + index))
    }
    return views
  }

  /** The stored due date (ISO 8601, with or without time) as a short date. */
  private fun dueText(iso: String): String? {
    if (iso.isEmpty() || iso == "null") return null
    val date = try {
      OffsetDateTime.parse(iso).toLocalDate()
    } catch (e: Exception) {
      try {
        LocalDate.parse(iso.take(10))
      } catch (e: Exception) {
        return null
      }
    }
    return date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
  }

  private class Row(val root: Int, val title: Int, val due: Int)

  companion object {
    /** Request codes 1..3: one PendingIntent per row, so none replaces another. */
    private const val REQUEST_CODE_BASE = 1
    private val ROWS = listOf(
      Row(R.id.today_widget_row_1, R.id.today_widget_row_1_title, R.id.today_widget_row_1_due),
      Row(R.id.today_widget_row_2, R.id.today_widget_row_2_title, R.id.today_widget_row_2_due),
      Row(R.id.today_widget_row_3, R.id.today_widget_row_3_title, R.id.today_widget_row_3_due),
    )
  }
}
