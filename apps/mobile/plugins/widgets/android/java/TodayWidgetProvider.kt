package __PACKAGE__

import android.content.Context
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * Home screen "Today" widget: the day goal and up to three to-dos. Shown on the
 * Home Screen only, because to-do titles can contain people's names. Reads the
 * snapshot only (plugins/widgets/README.md). Redrawn at midnight
 * (DayWidgetProvider) and drawn from that day's `todayWeek` entry.
 */
class TodayWidgetProvider : DayWidgetProvider() {
  override fun buildViews(context: Context): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.today_widget)
    // Only the signed-in snapshot is drawn; a signed-out one shows its label,
    // and no snapshot (or a version this build cannot read) falls back to the
    // widget's own strings instead of a blank card.
    val snapshot = SnapshotStore.load(context)
    val missing = snapshot == null
    val signedIn = snapshot?.optBoolean("signedIn", false) == true
    val labels = snapshot?.optJSONObject("labels")
    val title = labels?.optString("today")?.takeIf { it.isNotEmpty() }
      ?: context.getString(R.string.today_widget_label)
    val markDone = labels?.optString("markDone")?.takeIf { it.isNotEmpty() }
      ?: context.getString(R.string.today_widget_mark_done)
    // My Day is the app's home tab. There is no per-to-do screen yet, so a row
    // opens the same place; each row has its own PendingIntent to point later.
    views.setOnClickPendingIntent(R.id.today_widget_root, WidgetLinks.open(context, ""))

    // Today's entry; null when the snapshot is too old to say, and then
    // nothing is listed.
    val today = if (signedIn && snapshot != null) SnapshotStore.today(snapshot) else null
    val todos = today?.optJSONArray("todos")
    val count = minOf(todos?.length() ?: 0, ROWS.size)

    views.setTextViewText(R.id.today_widget_title, title)
    views.setViewVisibility(R.id.today_widget_title, if (signedIn || missing) View.VISIBLE else View.GONE)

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
      missing -> context.getString(R.string.today_widget_no_snapshot)
      !signedIn -> labels?.optString("signedOut") ?: ""
      today == null -> null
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
      // The title is omitted unless the reader opted in to widget text; the
      // localized label stands in so a row is still drawn.
      val todoTitle = todo.optString("title").takeIf { it.isNotEmpty() }
        ?: labels?.optString("todo")?.takeIf { it.isNotEmpty() } ?: ""
      views.setTextViewText(row.title, todoTitle)
      val due = dueText(todo.optString("due"))
      views.setViewVisibility(row.due, if (due == null) View.GONE else View.VISIBLE)
      views.setTextViewText(row.due, due ?: "")
      views.setOnClickPendingIntent(row.root, WidgetLinks.open(context, "", REQUEST_CODE_BASE + index))
      // "Mark done" opens the app, which checks the to-do is the reader's and
      // completes it (app/todo-done.tsx); the widget itself never writes.
      views.setContentDescription(row.done, markDone)
      views.setOnClickPendingIntent(
        row.done,
        WidgetLinks.open(context, "todo-done?id=${Uri.encode(todo.optString("id"))}", DONE_REQUEST_CODE_BASE + index),
      )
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

  private class Row(val root: Int, val title: Int, val due: Int, val done: Int)

  companion object {
    /** Request codes 1..3: one PendingIntent per row, so none replaces another. */
    private const val REQUEST_CODE_BASE = 1
    /** Request codes 4..6: each row's "Mark done", apart from the rows' own. */
    private const val DONE_REQUEST_CODE_BASE = 4
    private val ROWS = listOf(
      Row(R.id.today_widget_row_1, R.id.today_widget_row_1_title, R.id.today_widget_row_1_due, R.id.today_widget_row_1_done),
      Row(R.id.today_widget_row_2, R.id.today_widget_row_2_title, R.id.today_widget_row_2_due, R.id.today_widget_row_2_done),
      Row(R.id.today_widget_row_3, R.id.today_widget_row_3_title, R.id.today_widget_row_3_due, R.id.today_widget_row_3_done),
    )
  }
}
