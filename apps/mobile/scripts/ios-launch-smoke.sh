#!/usr/bin/env bash
# Installs a Release simulator build of the app on a fresh iOS Simulator,
# launches it cold, and fails if the process dies or leaves a crash report
# within SMOKE_SECONDS. This is the closest CI gets to App Review's first tap:
# same Xcode, Release configuration, embedded Hermes bundle, no Metro.
#
# Usage: scripts/ios-launch-smoke.sh <path/to/App.app> [output-dir]
set -euo pipefail

APP_PATH="${1:?path to the .app is required}"
OUT_DIR="${2:-launch-smoke}"
SMOKE_SECONDS="${SMOKE_SECONDS:-45}"
mkdir -p "$OUT_DIR"

BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP_PATH/Info.plist")"
EXECUTABLE="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP_PATH/Info.plist")"
echo "App: $APP_PATH ($BUNDLE_ID, executable $EXECUTABLE)"

# Newest available iOS runtime, first iPhone on it. App Review tests on the
# current iOS release, which is what the newest runtime on the image is.
UDID="$(xcrun simctl list devices available -j | python3 -c '
import json, sys
data = json.load(sys.stdin)["devices"]
def ver(key):
    tail = key.rsplit("iOS-", 1)[-1]
    return tuple(int(p) for p in tail.split("-") if p.isdigit())
ios = sorted((k for k in data if ".iOS-" in k), key=ver, reverse=True)
import re
# Prefer a plain numbered iPhone (what App Review uses) over foldables and
# two-display devices, on the newest runtime that has one.
for pick in (lambda n: re.match(r"iPhone \d", n) is not None, lambda n: n.startswith("iPhone")):
    for runtime in ios:
        for d in data[runtime]:
            if pick(d["name"]):
                print(d["udid"]); sys.exit(0)
sys.exit("no available iPhone simulator")
')"
echo "Simulator: $UDID"
xcrun simctl list devices | grep "$UDID" || true

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b > /dev/null

CRASH_DIR="$HOME/Library/Logs/DiagnosticReports"
mkdir -p "$CRASH_DIR"
MARKER="$(mktemp)"

xcrun simctl install "$UDID" "$APP_PATH"

# Everything the app process logs, including RCTFatal / JS exceptions.
xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate "process == \"$EXECUTABLE\"" > "$OUT_DIR/app.log" 2>&1 &
LOG_PID=$!
sleep 2

LAUNCH_OUT="$(xcrun simctl launch "$UDID" "$BUNDLE_ID")"
echo "$LAUNCH_OUT"
APP_PID="$(echo "$LAUNCH_OUT" | awk -F': ' '{print $2}' | tr -d '[:space:]')"
if [ -z "$APP_PID" ]; then
  echo "::error::simctl launch did not return a pid"
  exit 1
fi

alive=true
for _ in $(seq 1 "$SMOKE_SECONDS"); do
  if ! kill -0 "$APP_PID" 2>/dev/null; then alive=false; break; fi
  sleep 1
done

xcrun simctl io "$UDID" screenshot "$OUT_DIR/after-launch.png" 2>/dev/null \
  || xcrun simctl io "$UDID" screenshot --display=1 "$OUT_DIR/after-launch.png" || true
kill "$LOG_PID" 2>/dev/null || true

# Crash reports written since this script started.
find "$CRASH_DIR" -newer "$MARKER" \( -name "${EXECUTABLE}*.ips" -o -name "${EXECUTABLE}*.crash" \) \
  -exec cp {} "$OUT_DIR/" \; 2>/dev/null || true
crashes="$(find "$OUT_DIR" \( -name '*.ips' -o -name '*.crash' \) | wc -l | tr -d ' ')"

if [ "$alive" = true ] && [ "$crashes" = "0" ]; then
  echo "Launch smoke passed: $EXECUTABLE stayed up for ${SMOKE_SECONDS}s."
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" || true
  exit 0
fi

echo "::error::$EXECUTABLE crashed or exited within ${SMOKE_SECONDS}s of launch (alive=$alive, crash reports=$crashes)."
echo "----- last 150 lines of the app log -----"
tail -n 150 "$OUT_DIR/app.log" || true
for f in "$OUT_DIR"/*.ips "$OUT_DIR"/*.crash; do
  [ -f "$f" ] || continue
  echo "----- $f (first 200 lines) -----"
  head -n 200 "$f"
done
exit 1
