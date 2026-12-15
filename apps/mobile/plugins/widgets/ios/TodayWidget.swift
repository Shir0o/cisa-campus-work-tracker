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

/// The stored due date (ISO 8601, with or without time) as a short date.
private func dueText(_ iso: String?) -> String? {
  guard let iso else { return nil }
  let withTime = ISO8601DateFormatter()
  let withFraction = ISO8601DateFormatter()
  withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  let dateOnly = ISO8601DateFormatter()
  dateOnly.formatOptions = [.withFullDate]
  guard let date = withTime.date(from: iso) ?? withFraction.date(from: iso) ?? dateOnly.date(from: iso)
  else { return nil }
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
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(snapshot.labels.today)
          .font(.system(size: 14, weight: .bold))
        Spacer()
        if let goal = snapshot.today.dayGoal {
          Text("\(snapshot.labels.dayGoal) \(goal.added)/\(goal.target)")
            .font(.system(size: 12, weight: .medium))
            .opacity(0.85)
        }
      }
      if snapshot.today.todos.isEmpty {
        Text(snapshot.labels.noTodos)
          .font(.system(size: 13))
          .opacity(0.85)
      } else {
        ForEach(snapshot.today.todos.prefix(3)) { todo in
          HStack(spacing: 8) {
            Link(destination: todoURL(todo)) {
              VStack(alignment: .leading, spacing: 1) {
                Text(todo.title)
                  .font(.system(size: 13, weight: .semibold))
                  .lineLimit(1)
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
