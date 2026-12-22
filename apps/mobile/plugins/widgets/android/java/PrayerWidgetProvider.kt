package __PACKAGE__

import android.content.Context
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * Home screen "Prayer" widget: one of your own prayers, changing daily. Shown on
 * the Home Screen only, because prayer text is personal. Tap opens the prayer
 * log. Today's prayer comes from the snapshot's `prayerWeek`, and the midnight
 * redraw (DayWidgetProvider) rolls it over with the app closed.
 */
class PrayerWidgetProvider : DayWidgetProvider() {
  /** Today's entry in `prayerWeek`, else the prayer picked when it was written. */
  private fun todaysPrayer(snapshot: JSONObject?): JSONObject? {
    val today = SnapshotStore.todayKey()
    val week = snapshot?.optJSONArray("prayerWeek")
    if (week != null) {
      for (i in 0 until week.length()) {
        val day = week.optJSONObject(i)
        if (day?.optString("date") == today) return day
      }
    }
    return snapshot?.optJSONObject("prayer")
  }

  override fun buildViews(context: Context): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.prayer_widget)
    // Only the signed-in snapshot is drawn; a signed-out one shows its label,
    // and no snapshot (or a version this build cannot read) falls back to the
    // widget's own strings instead of a blank card.
    val snapshot = SnapshotStore.load(context)
    val missing = snapshot == null
    val signedIn = snapshot?.optBoolean("signedIn", false) == true
    val labels = snapshot?.optJSONObject("labels")
    val title = labels?.optString("prayer")?.takeIf { it.isNotEmpty() }
      ?: context.getString(R.string.prayer_widget_label)

    views.setTextViewText(R.id.prayer_widget_title, if (signedIn || missing) title else "")
    val prayer = if (signedIn) todaysPrayer(snapshot) else null
    views.setTextViewText(
      R.id.prayer_widget_text,
      when {
        missing -> context.getString(R.string.prayer_widget_no_snapshot)
        !signedIn -> labels?.optString("signedOut") ?: ""
        prayer != null -> prayer.optString("text").takeIf { it.isNotEmpty() }
          ?: labels?.optString("prayerHidden")?.takeIf { it.isNotEmpty() } ?: ""
        else -> labels?.optString("noPrayer") ?: ""
      },
    )
    views.setOnClickPendingIntent(R.id.prayer_widget_root, WidgetLinks.open(context, "prayer-log"))
    return views
  }
}
