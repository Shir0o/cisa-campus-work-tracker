import SwiftUI
import WidgetKit

// "Around the team": the cards left to work through. Full-timers only. Mobile
// has no Around screen, so a tap opens the Full-timer home (Today), which holds
// the team's inbox.
struct AroundWidget: Widget {
  static let spec = CountWidgetSpec(
    kind: "AroundWidget",
    title: "Around the team",
    description: "How many people are left to work through. Full-timers only.",
    url: WidgetLinks.url(""),
    fullTimersOnly: true,
    label: { $0.around },
    count: { $0.around?.count }
  )

  var body: some WidgetConfiguration { countWidgetConfiguration(Self.spec) }
}
