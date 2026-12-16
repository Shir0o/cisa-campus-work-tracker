package __PACKAGE__

import android.content.Context
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

/**
 * The snapshot the app writes (apps/mobile/src/lib/widgetSnapshot.ts, through
 * modules/widget-bridge) into this shared preferences file. Every word in it is
 * already localized and every number already worked out, so a widget only
 * draws it. See plugins/widgets/README.md for its fields.
 */
object SnapshotStore {
  private const val PREFS_NAME = "widget_snapshot"
  private const val KEY = "widgetSnapshot"
  private const val VERSION = 1

  /** The latest snapshot, or null when the app has not written one yet, or
   *  wrote a version this build does not read. */
  fun load(context: Context): JSONObject? {
    val json = context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY, null) ?: return null
    return try {
      JSONObject(json).takeIf { it.optInt("v") == VERSION }
    } catch (e: JSONException) {
      null
    }
  }

  /** `yyyy-MM-dd` for today, in the phone's own time zone. */
  fun todayKey(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

  /** Whether the snapshot's counts were worked out today. On a later day they
   *  may be wrong (to-dos come due, the day goal restarts), so a widget hides
   *  them until the app writes again. */
  fun isToday(snapshot: JSONObject): Boolean = snapshot.optString("day") == todayKey()

  /** What the Today widget shows today: the `todayWeek` entry for today, else
   *  `today` if the snapshot is from today, else null (too old to say). */
  fun today(snapshot: JSONObject): JSONObject? {
    val key = todayKey()
    val week = snapshot.optJSONArray("todayWeek")
    if (week != null) {
      for (i in 0 until week.length()) {
        val day = week.optJSONObject(i)
        if (day?.optString("date") == key) return day
      }
    }
    return if (isToday(snapshot)) snapshot.optJSONObject("today") else null
  }
}
