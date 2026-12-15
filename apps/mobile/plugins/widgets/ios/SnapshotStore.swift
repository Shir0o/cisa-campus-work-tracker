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
