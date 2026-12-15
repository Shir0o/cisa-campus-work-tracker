# Widgets

Home and Lock Screen widgets for iPhone and Android. `plugins/withWidgets.js`
turns this folder into native code at `expo prebuild`; nothing here uses a
third-party widget library.

- **iOS**: one WidgetKit extension target, `QuickAddWidget` (bundle id
  `com.cisa.campus.QuickAddWidget`). The name predates the other widgets and
  must not change: signing and the EAS credentials hang off it. Every `.swift`
  file in `ios/` is compiled into it.
- **Android**: every `.kt` file in `android/java/` goes into the app's package,
  and `android/res/` is merged into the app's resources.
- **The app's side**: `src/lib/useWidgetSnapshot.ts` writes a JSON snapshot
  through the local module `modules/widget-bridge`, which stores it and reloads
  every widget.

## Adding a widget

**iOS**

1. Add `ios/<Name>Widget.swift` with a `struct <Name>Widget: Widget`. Do not add
   `@main`.
2. Add one line, `<Name>Widget()`, to the bundle in `ios/WidgetBundle.swift`.
3. Read data with `SnapshotStore.load()` (nil = nothing written yet: draw a
   placeholder). Use `WidgetLinks.url("path")` for taps and
   `.widgetBackground(_:)` for the background.

**Android**

1. Add `android/java/<Name>WidgetProvider.kt` starting with `package __PACKAGE__`.
2. Add its `res/layout/…`, `res/xml/<name>_widget_info.xml` and a strings file in
   `res/values/` (resource names must be unique across the app).
3. Add one line to `ANDROID_WIDGETS` in `plugins/withWidgets.js`.
4. Read data with `SnapshotStore.load(context)`; open the app with
   `WidgetLinks.open(context, "path")`.

The plugin fills `__URL_SCHEME__` (the app's URL scheme) and `__PACKAGE__` (the
Android package) in copied files. `plugins/withWidgets.test.js` checks that each
`ANDROID_WIDGETS` entry has its files, and that only `WidgetBundle.swift` has
`@main`.

## The snapshot

`src/lib/widgetSnapshot.ts` is the source of truth. The app stores it as a
JSON string under the key `widgetSnapshot`: on iOS in
`UserDefaults(suiteName: "group.com.cisa.campus")`, on Android in the
`widget_snapshot` SharedPreferences file.

```jsonc
{
  "v": 1,                        // readers ignore any other version
  "updatedAt": "2026-12-15T…Z",
  "signedIn": true,
  "isFullTimer": false,
  "labels": { "quickAdd", "onYou", "around", "notReached", "today",
              "dayGoal", "noTodos", "prayer", "noPrayer", "signedOut",
              "forFullTimers" }, // localized
  "onYou": { "count": 3 },
  "around": { "count": 5 } | null,      // Full-timers only
  "notReached": { "count": 2 },
  "today": {
    "dayGoal": { "target": 5, "added": 2 } | null,
    "todos": [{ "id", "title", "due": "ISO" | null }]  // at most 3
  },
  "prayer": { "id", "text" } | null      // one of your own prayers, changes daily
  "prayerWeek": [{ "date", "id", "text" }] // today + next 6 local days (YYYY-MM-DD), for midnight rollover
}
```

Every number comes from the same `@cisa/core` function the app's own screen
uses for it. The snapshot is built from data the role home already subscribes
to (`src/lib/widgetFeed.ts`). Do not add Firestore queries for a widget. A new
query needs its contract in `src/test/queryContract.test.ts`.

`around` is `null` until the Full-timer's Reviewed stamps (`inboxState/{uid}`,
read by `useFtHomeData`) have arrived, and always for a Trainee. The Around and
other Full-timers-only widgets show `labels.forFullTimers` to a non-Full-timer.

To change a field: change `widgetSnapshot.ts` and its test, then both
`SnapshotStore` readers. For a change that breaks older readers, bump `v` in
all three.

## Privacy

- **Lock Screen and other accessory families** (`.accessoryCircular`,
  `.accessoryRectangular`, `.accessoryInline`, and Control Center) show
  **counts only**. Never show a name, a to-do title or prayer text there: anyone
  holding the phone can see them.
- Names, to-do titles and prayer text appear only in **Home Screen**
  (`.system*`) families.
- On sign-out the app replaces the snapshot with a signed-out one
  (`signedIn: false`, no data). A widget then shows `labels.signedOut`.
- The snapshot holds only what the signed-in user can already see in the app.
