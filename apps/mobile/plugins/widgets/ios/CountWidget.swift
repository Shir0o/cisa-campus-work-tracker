import SwiftUI
import WidgetKit

// The count widgets (On you, Around the team, Not reached yet): one big number
// and its label, in `.systemSmall` and on the Lock Screen. The Lock Screen
// families show counts and labels only, never a name (README, Privacy).

/// What one count widget reads from the snapshot, and where a tap goes.
struct CountWidgetSpec {
  let kind: String
  let title: String
  let description: String
  let url: URL
  /// Only Full-timers have this number; everyone else sees "For Full-timers".
  let fullTimersOnly: Bool
  let label: (WidgetSnapshot.Labels) -> String
  /// nil = the number is not known (yet).
  let count: (WidgetSnapshot) -> Int?

  /// The figure (nil = none) and the words under it, for an entry dated
  /// `date`. A signed-out snapshot never reaches `count`, and a count worked
  /// out on an earlier day shows "–", so no stale number can show. A count
  /// from earlier today is dimmed once it is older than the snapshot's
  /// staleness window.
  func content(for snapshot: WidgetSnapshot?, on date: Date) -> CountContent {
    guard let snapshot = snapshot else {
      return CountContent(figure: "–", caption: title, stale: false)
    }
    guard snapshot.signedIn else {
      return CountContent(figure: nil, caption: snapshot.labels.signedOut, stale: false)
    }
    if fullTimersOnly && !snapshot.isFullTimer {
      return CountContent(figure: nil, caption: snapshot.labels.forFullTimers, stale: false)
    }
    let words = label(snapshot.labels)
    guard snapshot.isCurrent(on: date), let value = count(snapshot) else {
      return CountContent(figure: "–", caption: words, stale: false)
    }
    return CountContent(
      figure: String(value),
      caption: words,
      stale: snapshot.isStale(at: date)
    )
  }
}

struct CountContent {
  let figure: String?
  let caption: String
  /// The count is older than the staleness window: draw it dimmed.
  let stale: Bool
}

struct SmallCountView: View {
  let content: CountContent

  var body: some View {
    VStack(spacing: 4) {
      if let figure = content.figure {
        Text(figure)
          .font(.system(size: 52, weight: .bold, design: .rounded))
          .lineLimit(1)
          .minimumScaleFactor(0.5)
          .opacity(content.stale ? 0.45 : 1)
      }
      Text(content.caption)
        .font(.system(size: 13, weight: .semibold))
        .multilineTextAlignment(.center)
        .lineLimit(2)
        .minimumScaleFactor(0.8)
    }
    .foregroundStyle(.white)
    .padding(8)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

@available(iOSApplicationExtension 16.0, *)
struct AccessoryCountView: View {
  let content: CountContent
  let family: WidgetFamily

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Text(content.figure ?? "–")
            .font(.system(size: 22, weight: .bold, design: .rounded))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .opacity(content.stale ? 0.45 : 1)
          Text(content.caption)
            .font(.system(size: 9))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
        }
        .padding(4)
      }
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 0) {
        Text(content.caption)
          .font(.headline)
          .lineLimit(1)
        if let figure = content.figure {
          Text(figure)
            .font(.system(size: 28, weight: .bold, design: .rounded))
            .lineLimit(1)
            .opacity(content.stale ? 0.45 : 1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    default:
      if let figure = content.figure {
        Text("\(content.caption) \(figure)")
          .opacity(content.stale ? 0.45 : 1)
      } else {
        Text(content.caption)
      }
    }
  }
}

struct CountWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: SnapshotEntry
  let spec: CountWidgetSpec

  var body: some View {
    let content = spec.content(for: entry.snapshot, on: entry.date)
    Group {
      if #available(iOSApplicationExtension 16.0, *), family != .systemSmall {
        AccessoryCountView(content: content, family: family)
      } else {
        SmallCountView(content: content)
      }
    }
    .widgetURL(spec.url)
    .widgetBackground(family == .systemSmall ? .cisaAccent : .clear)
  }
}

/// The shared configuration: Home Screen small, plus the Lock Screen families
/// from iOS 16.
func countWidgetConfiguration(_ spec: CountWidgetSpec) -> some WidgetConfiguration {
  var families: [WidgetFamily] = [.systemSmall]
  if #available(iOSApplicationExtension 16.0, *) {
    families += [.accessoryCircular, .accessoryRectangular, .accessoryInline]
  }
  return StaticConfiguration(kind: spec.kind, provider: SnapshotTimelineProvider()) { entry in
    CountWidgetView(entry: entry, spec: spec)
  }
  .configurationDisplayName(spec.title)
  .description(spec.description)
  .supportedFamilies(families)
}
