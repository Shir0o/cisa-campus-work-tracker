import SwiftUI
import WidgetKit

// Home screen "Today" widget: the day goal and up to three to-dos. Home Screen
// only, because to-do titles can contain people's names (README: Privacy).

/// Opens My Day, the app's home tab. There is no per-to-do screen yet, so a row
/// opens the same place; each row has its own link so it can be pointed at one.
private func myDayURL() -> URL { WidgetLinks.url("") }
private func todoURL(_ todo: WidgetSnapshot.Todo) -> URL { myDayURL() }

/// The row's "Mark done": `todo-done?id=<id>` opens the app, which checks the
/// to-do is the reader's and completes it (app/todo-done.tsx). The widget holds
/// no credentials, so it never writes anything itself. A plain `Link` rather
/// than `Button(intent:)`: opening a URL from an intent needs OpenURLIntent
/// (iOS 18), and a Link works the same on every iOS the app supports.
private func markDoneURL(_ todo: WidgetSnapshot.Todo) -> URL {
  // ASCII only: anything else is percent-encoded, so the URL always parses.
  let unreserved = CharacterSet(
    charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~")
  let id = todo.id.addingPercentEncoding(withAllowedCharacters: unreserved) ?? ""
  return WidgetLinks.url("todo-done?id=\(id)")
}

/// The due day (`YYYY-MM-DD`, the local day the app worked out) as a short
/// date. Parsed in the phone's own calendar and time zone: ISO8601DateFormatter
/// would read it as midnight UTC, a day early anywhere behind UTC.
private func dueText(_ due: String?) -> String? {
  guard let due, due.count >= 10 else { return nil }
  let parser = DateFormatter()
  parser.locale = Locale(identifier: "en_US_POSIX")
  parser.calendar = Calendar(identifier: .gregorian)
  parser.timeZone = TimeZone.current
  parser.dateFormat = "yyyy-MM-dd"
  guard let date = parser.date(from: String(due.prefix(10))) else { return nil }
  return date.formatted(.dateTime.month(.abbreviated).day())
}

struct TodayWidgetView: View {
  let entry: SnapshotEntry

  private var snapshot: WidgetSnapshot? {
    guard let snapshot = entry.snapshot, snapshot.signedIn else { return nil }
    return snapshot
  }

  var body: some View {
    Group {
      if let snapshot {
        content(snapshot)
      } else if let signedOut = entry.snapshot?.labels.signedOut {
        // Signed out: the label only, never anything from an earlier session.
        Text(signedOut)
          .font(.system(size: 14, weight: .semibold))
          .multilineTextAlignment(.center)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        // Nothing written yet (or the gallery placeholder).
        Text("Today")
          .font(.system(size: 14, weight: .semibold))
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .foregroundStyle(.white)
    .widgetURL(myDayURL())
    .widgetBackground(.cisaAccent)
  }

  @ViewBuilder
  private func content(_ snapshot: WidgetSnapshot) -> some View {
    // This entry's day, not the day the snapshot was written; nil when the
    // snapshot is too old to say, and then nothing is listed.
    let today = snapshot.today(on: entry.date)
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(snapshot.labels.today)
          .font(.system(size: 14, weight: .bold))
        Spacer()
        if let goal = today?.dayGoal {
          Text("\(snapshot.labels.dayGoal) \(goal.added)/\(goal.target)")
            .font(.system(size: 12, weight: .medium))
            .opacity(0.85)
        }
      }
      if let today, today.todos.isEmpty {
        Text(snapshot.labels.noTodos)
          .font(.system(size: 13))
          .opacity(0.85)
      } else if let today {
        ForEach(today.todos.prefix(3)) { todo in
          HStack(spacing: 8) {
            Link(destination: todoURL(todo)) {
              VStack(alignment: .leading, spacing: 1) {
                // Titles are omitted unless the reader opted in (snapshot
                // label stands in). Redacted when the phone is locked
                // (StandBy, a locked Home Screen): titles can hold names.
                Text(todo.title ?? snapshot.labels.todo)
                  .font(.system(size: 13, weight: .semibold))
                  .lineLimit(1)
                  .privacySensitive()
                if let due = dueText(todo.due) {
                  Text(due)
                    .font(.system(size: 11))
                    .opacity(0.8)
                }
              }
              .frame(maxWidth: .infinity, alignment: .leading)
            }
            Link(destination: markDoneURL(todo)) {
              Image(systemName: "checkmark.circle")
                .font(.system(size: 20, weight: .medium))
            }
            .accessibilityLabel(Text(snapshot.labels.markDone ?? "Mark done"))
          }
        }
      }
      Spacer(minLength: 0)
    }
  }
}

struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TodayWidget", provider: SnapshotTimelineProvider()) { entry in
      TodayWidgetView(entry: entry)
    }
    .configurationDisplayName("Today")
    .description("Your day goal and to-dos due soon.")
    .supportedFamilies([.systemMedium])
  }
}
