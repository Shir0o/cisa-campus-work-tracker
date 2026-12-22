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
      excludeFromBackup()
      defaults.set(json, forKey: snapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
    }

    Function("clear") {
      UserDefaults(suiteName: appGroup)?.removeObject(forKey: snapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
    }
  }

  /// The App Group container is a widget cache, not user state: keep it out
  /// of device backups so the snapshot's data is not copied off the phone.
  private func excludeFromBackup() {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
      return
    }
    do {
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      var url = container
      try url.setResourceValues(values)
    } catch {
      NSLog("WidgetBridge: could not exclude the App Group from backup: %@", error.localizedDescription)
    }
  }
}
