#!/usr/bin/env bash
set -euo pipefail
pkg=com.mockmate.mobile
apk_dir="$GITHUB_WORKSPACE/artifacts/mobile-personal"
diag="$GITHUB_WORKSPACE/artifacts/mobile-diagnostics"
mkdir -p "$diag"
finish() {
  adb logcat -d -v threadtime > "$diag/android-logcat.txt" 2>&1 || true
  adb logcat -b crash -d -v threadtime > "$diag/android-crash.txt" 2>&1 || true
  adb shell dumpsys activity activities > "$diag/android-activities.txt" 2>&1 || true
}
trap finish EXIT
mapfile -t apks < <(find "$apk_dir" -maxdepth 1 -name '*.apk')
test "${#apks[@]}" -eq 1
adb wait-for-device
adb install "${apks[0]}"
adb logcat -c
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard || true
check_screen() {
  local name="$1" pid=""
  for i in $(seq 1 12); do
    pid="$(adb shell pidof "$pkg" | tr -d '\r' || true)"
    if [[ -n "$pid" ]]; then
      rm -f "$diag/$name.xml"
      adb shell rm -f /sdcard/mockmate-smoke.xml
      if adb shell uiautomator dump /sdcard/mockmate-smoke.xml >/dev/null 2>&1; then
        adb pull /sdcard/mockmate-smoke.xml "$diag/$name.xml" >/dev/null 2>&1 || true
      fi
      if [[ -s "$diag/$name.xml" ]] && python3 - "$diag/$name.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
try:
    nodes = ET.parse(sys.argv[1]).getroot().iter('node')
    texts = {n.get('text','') for n in nodes if n.get('package') == 'com.mockmate.mobile'}
    sys.exit(0 if 'MockMate' in texts and 'Sign in' in texts else 1)
except (ET.ParseError, OSError):
    sys.exit(1)
PY
      then break; fi
    fi
    if adb logcat -b crash -d | grep -Eq 'com\.mockmate\.mobile|mqt_v_js'; then
      echo "MockMate crashed during $name" >&2; return 1
    fi
    sleep 2
  done
  test -n "$pid"
  python3 - "$diag/$name.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
nodes = ET.parse(sys.argv[1]).getroot().iter('node')
texts = {n.get('text','') for n in nodes if n.get('package') == 'com.mockmate.mobile'}
assert 'MockMate' in texts and 'Sign in' in texts, 'Expected visible MockMate sign-in screen'
PY
  sleep 3
  test "$(adb shell pidof "$pkg" | tr -d '\r')" = "$pid"
  adb logcat -d --pid="$pid" -v threadtime > "$diag/$name-process.txt"
  if grep -E 'E ReactNativeJS:|FATAL EXCEPTION|JavascriptException|\[runtime not ready\]|Fatal signal' "$diag/$name-process.txt"; then
    echo "Runtime error during $name" >&2; return 1
  fi
  if adb logcat -b crash -d | grep -Eq 'com\.mockmate\.mobile|mqt_v_js'; then return 1; fi
  adb exec-out screencap -p > "$diag/$name.png"
  echo "PASS: $name: MockMate sign-in screen visible, process alive, no fatal startup error"
}
adb shell am force-stop "$pkg"
adb shell am start -W -n "$pkg/.MainActivity"
check_screen cold-launch
adb shell input keyevent KEYCODE_HOME
sleep 3
adb shell am start -W -n "$pkg/.MainActivity"
check_screen resume
adb shell am force-stop "$pkg"
adb shell am start -W -n "$pkg/.MainActivity"
check_screen relaunch
printf 'PASS: cold launch, background/resume, and force-stop/relaunch on Android emulator.\n' > "$apk_dir/RUNTIME-ACCEPTANCE.txt"
