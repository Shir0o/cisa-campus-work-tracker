package __PACKAGE__

import android.content.Context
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
}
