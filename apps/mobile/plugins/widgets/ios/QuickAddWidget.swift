import SwiftUI
import WidgetKit

// Home screen "Quick add" widget (§26). One tap opens the app's quick-add
// screen through its URL scheme. The widget shows no data and takes no input.

private let quickAddURL = WidgetLinks.url("quick-add")

struct QuickAddWidgetEntry: TimelineEntry {
  let date: Date
}

struct QuickAddWidgetProvider: TimelineProvider {
  func placeholder(in context: Context) -> QuickAddWidgetEntry {
    QuickAddWidgetEntry(date: Date())
  }

  func getSnapshot(in context: Context, completion: @escaping (QuickAddWidgetEntry) -> Void) {
    completion(QuickAddWidgetEntry(date: Date()))
  }

  func getTimeline(
    in context: Context,
    completion: @escaping (Timeline<QuickAddWidgetEntry>) -> Void
  ) {
    completion(Timeline(entries: [QuickAddWidgetEntry(date: Date())], policy: .never))
  }
}

struct QuickAddWidgetView: View {
  @Environment(\.widgetFamily) private var family

  var body: some View {
    Group {
      if #available(iOSApplicationExtension 16.0, *), family != .systemSmall {
        QuickAddAccessoryView(family: family)
      } else {
        small
      }
    }
    .widgetBackground(family == .systemSmall ? .cisaAccent : .clear)
  }

  private var small: some View {
    VStack(spacing: 6) {
      Image(systemName: "plus.circle.fill")
        .font(.system(size: 22, weight: .semibold))
      Text("Quick add")
        .font(.system(size: 13, weight: .semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }
    .foregroundStyle(.white)
    .padding(8)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// The Lock Screen families: the same button, no data (nothing to leak).
@available(iOSApplicationExtension 16.0, *)
struct QuickAddAccessoryView: View {
  let family: WidgetFamily

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "plus")
          .font(.system(size: 22, weight: .semibold))
      }
    case .accessoryRectangular:
      Label("Quick add", systemImage: "plus.circle.fill")
        .font(.headline)
        .frame(maxWidth: .infinity, alignment: .leading)
    default:
      Label("Quick add", systemImage: "plus.circle.fill")
    }
  }
}

struct QuickAddWidget: Widget {
  static var families: [WidgetFamily] {
    if #available(iOSApplicationExtension 16.0, *) {
      return [.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline]
    }
    return [.systemSmall]
  }

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "QuickAddWidget", provider: QuickAddWidgetProvider()) { _ in
      QuickAddWidgetView()
        .widgetURL(quickAddURL)
    }
    .configurationDisplayName("Quick add")
    .description("Open Quick add.")
    .supportedFamilies(Self.families)
  }
}
