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
      if let prayer = snapshot.prayer(on: entry.date) {
        // Text is omitted unless the reader opted in to widget text; the
        // localized label stands in. Redacted when the phone is locked:
        // `.systemSmall` can show in StandBy, and prayer text is personal.
        Text(prayer.text ?? snapshot.labels.prayerHidden)
          .font(.system(size: 14))
          .lineLimit(family == .systemSmall ? 5 : 4)
          .truncationMode(.tail)
          .privacySensitive()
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

/// One entry now and one at each of the next six local midnights, each drawing
/// that day's prayer from the snapshot's `prayerWeek`, so the prayer rolls over
/// with the app closed. The app still reloads the timeline on every write.
struct PrayerTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry {
    SnapshotEntry(date: Date(), snapshot: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
    completion(SnapshotEntry(date: Date(), snapshot: SnapshotStore.load()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
    let snapshot = SnapshotStore.load()
    var entries = [SnapshotEntry(date: Date(), snapshot: snapshot)]
    for _ in 0..<6 {
      entries.append(SnapshotEntry(date: nextLocalMidnight(after: entries[entries.count - 1].date), snapshot: snapshot))
    }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}

struct PrayerWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "PrayerWidget", provider: PrayerTimelineProvider()) { entry in
      PrayerWidgetView(entry: entry)
    }
    .configurationDisplayName("Prayer")
    .description("One of your prayers, a new one each day.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
