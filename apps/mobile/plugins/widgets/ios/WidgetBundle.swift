import SwiftUI
import WidgetKit

// Every widget the extension ships. To add one, drop its .swift file in
// plugins/widgets/ios/ and list it here (see plugins/widgets/README.md).
@main
struct CisaWidgets: WidgetBundle {
  var body: some Widget {
    QuickAddWidget()
    OnYouWidget()
    AroundWidget()
    NotReachedWidget()
    if #available(iOS 18.0, *) {
      QuickAddControl()
    }
    TodayWidget()
    PrayerWidget()
  }
}
