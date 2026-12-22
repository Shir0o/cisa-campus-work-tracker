import Foundation
import os

// The snapshot the app writes (apps/mobile/src/lib/widgetSnapshot.ts, through
// modules/widget-bridge) into the App Group both targets are entitled to. Every
// word in it is already localized and every number already worked out, so a
// widget only draws it.
struct WidgetSnapshot: Decodable {
  struct Labels: Decodable {
    let quickAdd: String
    let onYou: String
    let around: String
    let notReached: String
    let today: String
    let dayGoal: String
    let noTodos: String
    let prayer: String
    let noPrayer: String
    let todo: String
    let prayerHidden: String
    let signedOut: String
    let forFullTimers: String
    /// Optional so a snapshot written before it existed still decodes.
    let markDone: String?
  }

  struct Count: Decodable {
    let count: Int
  }

  struct DayGoal: Decodable {
    let target: Int
    let added: Int
  }

  struct Todo: Decodable, Identifiable {
    let id: String
    /// Only present when the reader opted in to widget text.
    let title: String?
    /// The local calendar day it is due (`YYYY-MM-DD`), if any.
    let due: String?
  }

  struct Today: Decodable {
    let dayGoal: DayGoal?
    let todos: [Todo]
  }

  struct TodayDay: Decodable {
    let date: String  // local YYYY-MM-DD
    let dayGoal: DayGoal?
    let todos: [Todo]
  }

  struct Prayer: Decodable {
    let id: String
    /// Only present when the reader opted in to widget text.
    let text: String?
  }

  struct PrayerDay: Decodable {
    let date: String  // local YYYY-MM-DD
    let id: String
    let text: String?
  }

  let v: Int
  let updatedAt: String
  /// The local day (`YYYY-MM-DD`) the counts and `today` were worked out for.
  /// Optional so a snapshot written before it existed still decodes (and is
  /// then treated as from an earlier day).
  let day: String?
  let signedIn: Bool
  let isFullTimer: Bool
  let labels: Labels
  let onYou: Count
  /// Full-timers only.
  let around: Count?
  let notReached: Count
  let today: Today
  /// Today and the next six local days. Optional, like `day`.
  let todayWeek: [TodayDay]?
  let prayer: Prayer?
  /// Optional so a snapshot written before it existed still decodes.
  let prayerWeek: [PrayerDay]?

  /// `YYYY-MM-DD` for the local day `date` falls on.
  static func dayKey(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// Whether the counts were worked out for the local day `date` falls on. On
  /// a later day they may be wrong (to-dos come due, the day goal restarts), so
  /// a widget hides them until the app writes again.
  func isCurrent(on date: Date) -> Bool {
    day == WidgetSnapshot.dayKey(date)
  }

  /// What the Today widget shows on the local day `date` falls on: from
  /// `todayWeek` when it covers that day, else `today` if the snapshot is from
  /// that day, else nil (too old to say).
  func today(on date: Date) -> Today? {
    let key = WidgetSnapshot.dayKey(date)
    if let day = todayWeek?.first(where: { $0.date == key }) {
      return Today(dayGoal: day.dayGoal, todos: day.todos)
    }
    if isCurrent(on: date) {
      return today
    }
    return nil
  }

  /// Where the snapshot was built, from `updatedAt` (ISO 8601), or nil when unreadable.
  var updated: Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = fractional.date(from: updatedAt) { return date }
    return ISO8601DateFormatter().date(from: updatedAt)
  }

  /// Counts built longer than this ago are dimmed until the app writes again.
  static let staleAfter: TimeInterval = 6 * 60 * 60

  /// Whether the snapshot was built more than `staleAfter` before `date`.
  func isStale(at date: Date = Date()) -> Bool {
    guard let updated = updated else { return false }
    return date.timeIntervalSince(updated) > Self.staleAfter
  }

  /// The prayer for the local day `date` falls on: from `prayerWeek` when it
  /// covers that day, else the prayer picked when the snapshot was written.
  func prayer(on date: Date) -> Prayer? {
    let key = WidgetSnapshot.dayKey(date)
    if let day = prayerWeek?.first(where: { $0.date == key }) {
      return Prayer(id: day.id, text: day.text)
    }
    return prayer
  }
}

enum SnapshotStore {
  static let appGroup = "group.com.cisa.campus"
  static let key = "widgetSnapshot"
  static let version = 2

  /// The latest snapshot, or nil when the app has not written one yet, or
  /// wrote a version this build does not read.
  static func load() -> WidgetSnapshot? {
    guard let defaults = UserDefaults(suiteName: appGroup) else {
      // The extension is not entitled to the App Group: every widget stays on
      // its placeholder. Logged so a device check can tell this from "no
      // snapshot yet".
      Logger(subsystem: "com.cisa.campus.QuickAddWidget", category: "SnapshotStore")
        .error("App Group \(SnapshotStore.appGroup, privacy: .public) is unavailable")
      return nil
    }
    guard
      let json = defaults.string(forKey: key),
      let data = json.data(using: .utf8),
      let snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data),
      snapshot.v == version
    else { return nil }
    return snapshot
  }
}
