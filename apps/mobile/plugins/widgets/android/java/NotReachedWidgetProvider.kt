package __PACKAGE__

/**
 * Home screen "Not reached yet" count widget. Tap opens To ask, which lists them for
 * a Full-timer (anyone else is sent home).
 */
class NotReachedWidgetProvider : CountWidgetProvider() {
  override val path = "to-ask"
  override val labelKey = "notReached"
  override val countKey = "notReached"
  override val fallbackLabel = R.string.not_reached_widget_label
}
