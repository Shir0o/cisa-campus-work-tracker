import SwiftUI
import WidgetKit

// "Not reached yet": how many of your people you have not reached. Tap opens
// To ask, which lists them for a Full-timer (anyone else is sent home).
struct NotReachedWidget: Widget {
  static let spec = CountWidgetSpec(
    kind: "NotReachedWidget",
    title: "Not reached yet",
    description: "How many people you have not reached yet.",
    url: WidgetLinks.url("to-ask"),
    fullTimersOnly: false,
    label: { $0.notReached },
    count: { $0.notReached.count }
  )

  var body: some WidgetConfiguration { countWidgetConfiguration(Self.spec) }
}
