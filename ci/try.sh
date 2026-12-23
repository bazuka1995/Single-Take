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
adb logcat -d -s SingleTake SingleTakeWeb AndroidRuntime chromium cr_MediaCodecBridge > tryout/log.txt
echo "$T" > tryout/take.json
ID=$(echo "$T" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
mkdir -p tryout/items; for f in $(adb shell run-as $P ls files/takes/$ID | tr -d '\r'); do adb exec-out run-as $P cat files/takes/$ID/$f > tryout/items/$f; done
rm -f tryout/items/original*; ls -la tryout/items
grep -v chromium tryout/log.txt | tail -40
for k in best filter collage highlight boomerang slow fast original; do grep -q "\"kind\":\"$k\"" tryout/take.json || { echo "Missing: $k"; exit 1; }; done
for f in tryout/items/*.mp4; do ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames,duration -of csv=p=0 "$f" || exit 1; done
