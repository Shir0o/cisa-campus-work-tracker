import ExpoModulesCore
import Foundation
import WidgetKit

// The app's side of the widgets (plugins/widgets/README.md). The snapshot goes
// into the App Group both the app and the widget extension are entitled to,
// under the key the extension's SnapshotStore reads.
private let appGroup = "group.com.cisa.campus"
private let snapshotKey = "widgetSnapshot"

public class WidgetBridgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WidgetBridge")

    Function("setSnapshot") { (json: String) in
      guard let defaults = UserDefaults(suiteName: appGroup) else {
        // Not entitled to the App Group: the widgets will never see a snapshot.
        NSLog("WidgetBridge: App Group %@ is unavailable", appGroup)
        return
      }
      defaults.set(json, forKey: snapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
    }

    Function("clear") {
      UserDefaults(suiteName: appGroup)?.removeObject(forKey: snapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
}
