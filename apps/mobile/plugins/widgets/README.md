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
5. If what it shows depends on the day, extend `DayWidgetProvider`
   (`WidgetShared.kt`) and mark its line `daily: true`; see "The day rolling
   over" below.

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
  "v": 2,                        // readers ignore any other version
  "updatedAt": "2026-12-15T…Z",
  "day": "2026-12-15",           // local day the counts and `today` are for
  "signedIn": true,
  "isFullTimer": false,
  "labels": { "quickAdd", "onYou", "around", "notReached", "today",
              "dayGoal", "noTodos", "prayer", "noPrayer", "todo",
              "prayerHidden", "signedOut", "forFullTimers", "markDone" },
  "onYou": { "count": 3 },
  "around": { "count": 5 } | null,      // Full-timers only
  "notReached": { "count": 2 },
  "today": {
    "dayGoal": { "target": 5, "added": 2 } | null,
    "todos": [{ "id", "title"?, "due": "YYYY-MM-DD" | null }]  // at most 3; due is the local day
  },
  "todayWeek": [{ "date", "dayGoal", "todos" }], // `today` for today + next 6 local days
  "prayer": { "id", "text"? } | null     // one of your own prayers, changes daily
  "prayerWeek": [{ "date", "id", "text"? }] // today + next 6 local days (YYYY-MM-DD), for midnight rollover
}
```

`title` and `text` are present **only** when the reader opted in to widget text
(Settings > "Show to-do and prayer text"), and are truncated to
`WIDGET_TEXT_MAX` characters. Otherwise the snapshot carries only IDs, due
dates, counts and labels; the Today and Prayer widgets draw `labels.todo` and
`labels.prayerHidden` in place of the omitted text.

`due` is a bare local day, so a reader must parse it in the phone's own time
zone: read as an ISO 8601 instant it is midnight UTC, a day early anywhere
behind UTC.

## The day rolling over

Only the app writes the snapshot, so with the app closed the widgets have to
move to a new day on their own.

- `day` is the local day the counts and `today` were worked out for. On a
  later day the count widgets show "–" instead of a number, until the app
  writes again.
- The Today widget draws the `todayWeek` entry for the current day, each worked
  out as the app would on that day (to-dos coming due, the day goal starting
  from zero). Past the end of the week it lists nothing.
- The Prayer widget draws the `prayerWeek` entry for the current day.
- **iOS**: each timeline has an entry at the next local midnight, and every
  view compares its entry's date with the snapshot (`isCurrent(on:)`,
  `today(on:)`, `prayer(on:)`).
- **Android**: the count, Today and Prayer widgets extend `DayWidgetProvider`.
  It sets an inexact `setAndAllowWhileIdle` alarm (`RTC_WAKEUP`) for the next
  local midnight on every redraw, so it fires in Doze, and redraws when the
  clock or the time zone changes (`TIME_SET`, `TIMEZONE_CHANGED`, registered
  for the `daily` widgets). The same receivers hear `BOOT_COMPLETED`
  (`RECEIVE_BOOT_COMPLETED` in the manifest) and redraw to re-arm the alarm
  after a reboot.
- **Staleness**: `updatedAt` is read by both native readers. Count widgets dim
  their figure to 45% when the snapshot is older than six hours
  (`SnapshotStore.STALE_AFTER_MS` / `WidgetSnapshot.staleAfter`) and is still
  for today, until the app writes a fresher snapshot.
- **Prayer**: a day's pick is kept from the previous snapshot while that prayer
  is still open, so adding or removing another prayer does not reshuffle the
  widget mid-day. `prayerWeek` still rotates one prayer a day in a stable order.
- **No snapshot**: when nothing has been written (or `v` does not match),
  Android's Today and Prayer widgets fall back to their own string resources
  (`today_widget_label`, `today_widget_no_snapshot`, `prayer_widget_label`,
  `prayer_widget_no_snapshot`), never a blank card; iOS shows its placeholder
  label.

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

## How a widget acts

A widget never writes data. It has no Firebase sign-in, and no token goes into
the App Group or shared preferences. Every tap opens a deep link and the app
does the work, as the signed-in user, through its normal data layer.

- **Open a screen**: `WidgetLinks.url("path")` (iOS) or
  `WidgetLinks.open(context, "path")` (Android). An empty path opens My Day.
- **Mark a to-do done** (Today widget, one button per row):
  `<scheme>://todo-done?id=<todoId>`, with the id percent-encoded. On iOS the
  button is a plain `Link`, not `Button(intent:)`: an App Intent can only open a
  URL through `OpenURLIntent`, which needs iOS 18, and a `Link` works on every
  iOS the app supports. On Android each button has its own `PendingIntent`
  (request codes 4..6; the rows use 1..3).
  The app's side is `app/todo-done.tsx`, which queues the id if an approved user
  is signed in and lands on My Day. `WidgetTodoDoneHandler` then finds the
  to-do in the home's own tasks subscription (no new query) and checks it with
  `decideTodoDone` (`src/lib/widgetTodoDone.ts`). That uses My Day's rule:
  assigned to the reader, still open, and not while impersonating. If the
  check passes it asks for confirmation (`Mark to-do done?` / Cancel); only
  then does it call `setTodoDone`, the same write My Day makes, and the
  snackbar says what happened: done (with Undo), or that the write failed.
  Cancelling writes nothing and moves on to the next link. If
  the write has not finished within 4 s (offline, Firestore holds it until it
  is back online), it says the to-do is done on this phone and will sync, moves
  on to the next link, and reports the write if it later fails. If the check
  fails it shows a short message and writes nothing.
  The same link arriving twice within 5 s (cold start plus URL event) is
  handled once. The home's subscription then republishes, and the next
  snapshot drops the row. The widget keeps showing the row until then.

## Privacy

- **Free text is off by default.** The snapshot carries only counts, IDs, due
  dates and localized labels unless the reader turns on "Show to-do and prayer
  text" in mobile Settings (device-local, per user). When on, to-do titles and
  prayer text are truncated to `WIDGET_TEXT_MAX` (40) characters before they
  reach the snapshot; when off, the Today and Prayer widgets show the
  `todo`/`prayerHidden` labels instead.
- **Excluded from device backups.** Android's backup and data-extraction rules
  exclude the `widget_snapshot` shared-preferences file (`res/xml/
  widget_backup_rules.xml` and `widget_data_extraction_rules.xml`), and the iOS
  bridge marks the App Group container `isExcludedFromBackup`. The snapshot is
  a device-local cache, not user state.
- **Lock Screen and other accessory families** (`.accessoryCircular`,
  `.accessoryRectangular`, `.accessoryInline`, and Control Center) show
  **counts only**. Never show a name, a to-do title or prayer text there: anyone
  holding the phone can see them.
- Names, to-do titles and prayer text appear only in **Home Screen**
  (`.system*`) families, and only when widget text is on. On iOS they are also
  marked `.privacySensitive()`, so they are redacted while the phone is locked,
  including in StandBy, where a `.systemSmall` widget can show. That has to be
  checked on a device.
- Whenever there is no approved user of their own (signed out, not approved
  yet or any more, no role, or the owner seeing the app as someone else), the
  app replaces the snapshot with a signed-out one (`signedIn: false`, no data).
  A widget then shows `labels.signedOut`.
- The snapshot holds only what the signed-in user can already see in the app.
