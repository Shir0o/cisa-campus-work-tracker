package expo.modules.widgetbridge

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// The app's side of the widgets (plugins/widgets/README.md). The snapshot goes
// into the shared preferences file the widgets' SnapshotStore reads, then every
// AppWidgetProvider the app declares is told to redraw.
private const val PREFS_NAME = "widget_snapshot"
private const val SNAPSHOT_KEY = "widgetSnapshot"

class WidgetBridgeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WidgetBridge")

    Function("setSnapshot") { json: String ->
      val context = appContext.reactContext ?: return@Function
      prefs(context).edit().putString(SNAPSHOT_KEY, json).apply()
      updateAllWidgets(context)
    }

    Function("clear") {
      // `Function(name) { ... }` without parameters binds to the `() -> Any?`
      // overload, where `return@Function` (Unit) does not type-check; guard
      // with an `if` instead.
      val context = appContext.reactContext
      if (context != null) {
        prefs(context).edit().remove(SNAPSHOT_KEY).apply()
        updateAllWidgets(context)
      }
    }
  }

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private fun updateAllWidgets(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    val providers = manager.installedProviders
      .map { it.provider }
      .filter { it.packageName == context.packageName }
    for (provider: ComponentName in providers) {
      val ids = manager.getAppWidgetIds(provider)
      if (ids.isEmpty()) continue
      val intent = Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).apply {
        component = provider
        putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
      }
      context.sendBroadcast(intent)
    }
  }
}
