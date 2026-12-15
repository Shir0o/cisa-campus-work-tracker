import ExpoModulesCore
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
      UserDefaults(suiteName: appGroup)?.set(json, forKey: snapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
    }

    Function("clear") {
      UserDefaults(suiteName: appGroup)?.removeObject(forKey: snapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
}
