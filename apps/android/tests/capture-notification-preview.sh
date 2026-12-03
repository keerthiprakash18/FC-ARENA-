#!/usr/bin/env bash
set -euo pipefail

# Owned emulator only: no FCM send or production announcement is involved.
evidence=/tmp/fcarena-smoke
mkdir -p "$evidence"
adb shell pm grant in.fcarena.app.debug android.permission.POST_NOTIFICATIONS
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb shell am start -W -n in.fcarena.app.debug/in.fcarena.app.NotificationPreviewActivity
adb shell cmd statusbar collapse
adb shell cmd statusbar expand-notifications

visible=false
for attempt in $(seq 1 15); do
  adb shell uiautomator dump /sdcard/fcarena-notification-preview.xml >/dev/null
  adb exec-out cat /sdcard/fcarena-notification-preview.xml > "$evidence/notification-brand.xml"
  if grep -q 'Finals kickoff updated' "$evidence/notification-brand.xml" && grep -q 'FC ARENA' "$evidence/notification-brand.xml"; then
    visible=true
    break
  fi
  sleep 1
done
adb exec-out screencap -p > "$evidence/notification-brand.png"
adb shell dumpsys notification > "$evidence/notification-state.txt"
adb shell cmd statusbar collapse
if [ "$visible" != true ]; then
  echo 'Synthetic FC ARENA notification was not visible in the Android notification shade.' >&2
  exit 1
fi
printf '%s\n' '{"status":"PASS","syntheticNotificationVisible":true,"realAndroidNotificationShade":true}' > "$evidence/notification-brand-result.json"
