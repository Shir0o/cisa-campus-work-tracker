import SwiftUI
import WidgetKit

// "On you": how many things are waiting on you. Tap opens My Day (the app's
// home route).
struct OnYouWidget: Widget {
  static let spec = CountWidgetSpec(
    kind: "OnYouWidget",
    title: "On you",
    description: "How many things are waiting on you.",
    url: WidgetLinks.url(""),
    fullTimersOnly: false,
    label: { $0.onYou },
    count: { $0.onYou.count }
  )

  var body: some WidgetConfiguration { countWidgetConfiguration(Self.spec) }
}
