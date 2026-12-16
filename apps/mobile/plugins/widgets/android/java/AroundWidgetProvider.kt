package __PACKAGE__

/**
 * Home screen "Around the team" count widget, Full-timers only. Mobile has no Around
 * screen, so a tap opens the Full-timer home (Today).
 */
class AroundWidgetProvider : CountWidgetProvider() {
  override val path = ""
  override val labelKey = "around"
  override val countKey = "around"
  override val fallbackLabel = R.string.around_widget_label
  override val fullTimersOnly = true
}
