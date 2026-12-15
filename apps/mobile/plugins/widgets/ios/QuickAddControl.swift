import AppIntents
import SwiftUI
import WidgetKit

// iOS 18 Control Center control (also assignable to the Action button): one
// button that opens the app's quick-add screen, like the Home Screen widget.
@available(iOS 18.0, *)
struct OpenQuickAddIntent: AppIntent {
  static let title: LocalizedStringResource = "Quick add"
  static let description = IntentDescription("Open Quick add.")

  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(WidgetLinks.url("quick-add")))
  }
}

@available(iOS 18.0, *)
struct QuickAddControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "QuickAddControl") {
      ControlWidgetButton(action: OpenQuickAddIntent()) {
        Label("Quick add", systemImage: "plus.circle.fill")
      }
    }
    .displayName("Quick add")
    .description("Open Quick add.")
  }
}
