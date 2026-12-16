import SwiftUI
import WidgetKit

// What every widget shares: deep links into the app, the accent, and the
// background API that changed in iOS 17.

enum WidgetLinks {
  /// The app's URL scheme (expo.scheme), filled in by the config plugin.
  static let scheme = "__URL_SCHEME__"

  /// `<scheme>://<path>`, e.g. `url("quick-add")` opens app/quick-add.tsx.
  static func url(_ path: String) -> URL {
    URL(string: "\(scheme)://\(path)")!
  }
}

extension Color {
  /// The app's accent, #5c5595 (the splash background in app.json).
  static let cisaAccent = Color(red: 0.361, green: 0.333, blue: 0.584)
}

struct WidgetBackground: ViewModifier {
  let color: Color

  func body(content: Content) -> some View {
    if #available(iOSApplicationExtension 17.0, *) {
      content.containerBackground(for: .widget) { color }
    } else {
      content.background(color)
    }
  }
}

extension View {
  /// The widget's background, on the container background API from iOS 17.
  func widgetBackground(_ color: Color) -> some View {
    modifier(WidgetBackground(color: color))
  }
}

/// The next local midnight after `date`: when day-based content (today's
/// to-dos, the prayer of the day) rolls over.
func nextLocalMidnight(after date: Date = Date()) -> Date {
  Calendar.current.nextDate(
    after: date,
    matching: DateComponents(hour: 0, minute: 0, second: 0),
    matchingPolicy: .nextTime
  ) ?? date.addingTimeInterval(86_400)
}

/// What a snapshot-driven widget draws: the snapshot as it was when the entry
/// was made (nil = the app has not written one yet).
struct SnapshotEntry: TimelineEntry {
  let date: Date
  let snapshot: WidgetSnapshot?
}

/// One entry now and one at the next local midnight, then a fresh timeline.
/// The app reloads every timeline whenever it writes a snapshot
/// (modules/widget-bridge), so the midnight entry is only for the day rolling
/// over with the app closed: each view compares the entry's date with the
/// snapshot's `day`, so yesterday's counts are hidden and Today moves on.
struct SnapshotTimelineProvider: TimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry {
    SnapshotEntry(date: Date(), snapshot: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
    completion(SnapshotEntry(date: Date(), snapshot: SnapshotStore.load()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
    let now = Date()
    let snapshot = SnapshotStore.load()
    let entries = [
      SnapshotEntry(date: now, snapshot: snapshot),
      SnapshotEntry(date: nextLocalMidnight(after: now), snapshot: snapshot),
    ]
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}
