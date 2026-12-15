package __PACKAGE__

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri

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
