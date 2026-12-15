import SwiftUI
import WidgetKit

// Home screen "Prayer" widget: one of your own prayers, changing daily. Home
// Screen only, because prayer text is personal (README: Privacy).

struct PrayerWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: SnapshotEntry

  var body: some View {
    Group {
      if let snapshot = entry.snapshot, snapshot.signedIn {
        content(snapshot)
      } else if let signedOut = entry.snapshot?.labels.signedOut {
        // Signed out: the label only, never anything from an earlier session.
        Text(signedOut)
          .font(.system(size: 14, weight: .semibold))
          .multilineTextAlignment(.center)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        Text("Prayer")
          .font(.system(size: 14, weight: .semibold))
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .foregroundStyle(.white)
    .widgetURL(WidgetLinks.url("prayer-log"))
    .widgetBackground(.cisaAccent)
  }

  private func content(_ snapshot: WidgetSnapshot) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(snapshot.labels.prayer)
        .font(.system(size: 14, weight: .bold))
      if let prayer = snapshot.prayer {
        Text(prayer.text)
          .font(.system(size: 14))
          .lineLimit(family == .systemSmall ? 5 : 4)
          .truncationMode(.tail)
      } else {
        Text(snapshot.labels.noPrayer)
          .font(.system(size: 13))
          .opacity(0.85)
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct PrayerWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "PrayerWidget", provider: SnapshotTimelineProvider()) { entry in
      PrayerWidgetView(entry: entry)
    }
    .configurationDisplayName("Prayer")
    .description("One of your prayers, a new one each day.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
