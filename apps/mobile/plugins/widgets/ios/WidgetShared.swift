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
