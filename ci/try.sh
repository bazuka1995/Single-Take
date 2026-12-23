#!/bin/bash
# Runs the app on an emulator with a real video, and checks that a full set of photos and clips comes out.
P=dev.singletake; D=/sdcard/Android/data/$P/files; mkdir -p tryout
shot() { adb exec-out screencap -p > "tryout/$1.png"; }
adb install -r out/debug.apk || exit 1
adb logcat -c
adb shell am start -W -n $P/.MainActivity; sleep 12; shot 1-home
adb push test.mp4 $D/test.mp4
adb shell am start -W -n $P/.MainActivity -a android.intent.action.SEND -t video/mp4 --es testFile test.mp4
for i in $(seq 1 110); do
  sleep 10
  [ "$i" = 6 ] && shot 2-working
  T=$(adb shell run-as $P sh -c '"cat files/takes/*/take.json"' 2>/dev/null)
  echo "$T" | grep -q '"original"' && break
done
sleep 4; shot 3-take
tap() { # Taps a button by its text.
  local at n # The first look often misses what's inside a web page, so look again.
  for n in 1 2 3 4; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb shell cat /sdcard/ui.xml > ui.xml
    at=$(python3 -c "import re,sys; m=re.search(r'text=\"$1\"[^>]*bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]', open('ui.xml').read()); print((int(m[1])+int(m[3]))//2, (int(m[2])+int(m[4]))//2) if m else '')")
    [ -n "$at" ] && break; sleep 3
  done
  echo "tap $1: $at"; [ -n "$at" ] && adb shell input tap $at
}
tap "Save all"; sleep 12; shot 4-saved
SAVED=$(( $(adb shell ls "'/sdcard/Pictures/Single Take'" | wc -l) + $(adb shell ls "'/sdcard/Movies/Single Take'" | wc -l) ))
echo "Saved to gallery: $SAVED"
tap "Share"; sleep 5; shot 5-share; adb shell input keyevent BACK
for f in 1-home 2-working 3-take 4-saved 5-share; do ffmpeg -v error -y -i tryout/$f.png -vf scale=360:-2 -q:v 6 tryout/$f.jpg; echo "SHOT $f $(base64 -w0 tryout/$f.jpg)"; done
adb logcat -d -s SingleTake SingleTakeWeb AndroidRuntime chromium cr_MediaCodecBridge > tryout/log.txt
echo "$T" > tryout/take.json
ID=$(echo "$T" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
mkdir -p tryout/items; for f in $(adb shell run-as $P ls files/takes/$ID | tr -d '\r'); do adb exec-out run-as $P cat files/takes/$ID/$f > tryout/items/$f; done
rm -f tryout/items/original*; ls -la tryout/items
grep -v chromium tryout/log.txt | tail -40
for k in best filter collage highlight boomerang slow fast original; do grep -q "\"kind\":\"$k\"" tryout/take.json || { echo "Missing: $k"; exit 1; }; done
for f in tryout/items/*.mp4; do ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames,duration -of csv=p=0 "$f" || exit 1; done
[ "$SAVED" -ge 12 ] || { echo "Missing: only $SAVED saved to the gallery"; exit 1; }
