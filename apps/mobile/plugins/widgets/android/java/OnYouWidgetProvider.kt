package __PACKAGE__

/**
 * Home screen "On you" count widget. Tap opens My Day (the app's home route).
 */
class OnYouWidgetProvider : CountWidgetProvider() {
  override val path = ""
  override val labelKey = "onYou"
  override val countKey = "onYou"
  override val fallbackLabel = R.string.on_you_widget_label
}
