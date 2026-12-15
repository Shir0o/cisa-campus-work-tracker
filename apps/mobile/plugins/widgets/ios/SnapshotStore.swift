import Foundation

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
    let title: String
    /// The due date as the app stores it (ISO 8601), if any.
    let due: String?
  }

  struct Today: Decodable {
    let dayGoal: DayGoal?
    let todos: [Todo]
  }

  struct Prayer: Decodable {
    let id: String
    let text: String
  }

  struct PrayerDay: Decodable {
    let date: String  // local YYYY-MM-DD
    let id: String
    let text: String
  }

  let v: Int
  let updatedAt: String
  let signedIn: Bool
  let isFullTimer: Bool
  let labels: Labels
  let onYou: Count
  /// Full-timers only.
  let around: Count?
  let notReached: Count
  let today: Today
  let prayer: Prayer?
  /// Optional so a snapshot written before it existed still decodes.
  let prayerWeek: [PrayerDay]?

  /// The prayer for the local day `date` falls on: from `prayerWeek` when it
  /// covers that day, else the prayer picked when the snapshot was written.
  func prayer(on date: Date) -> Prayer? {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
    let key = String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    if let day = prayerWeek?.first(where: { $0.date == key }) {
      return Prayer(id: day.id, text: day.text)
    }
    return prayer
  }
}

enum SnapshotStore {
  static let appGroup = "group.com.cisa.campus"
  static let key = "widgetSnapshot"
  static let version = 1

  /// The latest snapshot, or nil when the app has not written one yet, or
  /// wrote a version this build does not read.
  static func load() -> WidgetSnapshot? {
    guard
      let json = UserDefaults(suiteName: appGroup)?.string(forKey: key),
      let data = json.data(using: .utf8),
      let snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data),
      snapshot.v == version
    else { return nil }
    return snapshot
  }
}
