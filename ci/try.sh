#!/bin/bash
# Runs the app on an emulator with a real video, and checks that a full set of photos and clips comes out.
P=dev.singletake; D=/sdcard/Android/data/$P/files; mkdir -p tryout
shot() { adb exec-out screencap -p > "tryout/$1.png"; }
# The emulator itself can die, on any app. Then stop at once and say why, as adb would wait for it until the time is up.
EMU=$(pgrep -f qemu-system | head -1); echo "Emulator: process ${EMU:-not found}"
alive() { [ -z "$EMU" ] || kill -0 "$EMU" 2>/dev/null; }
( while alive; do echo "$(date +%T) emulator $(ps -o rss= -p "$EMU") kB, free $(free -m | awk '/^Mem/{print $7}') MB" >> tryout/memory.txt; sleep 10; done; kill -TERM $$; sleep 1; pkill -P $$ -x adb ) &
WATCH=$!
trap 'exit 1' TERM
# However it ends, show what was on the screen.
report() {
  local code=$?
  alive || { echo "Missing: the emulator, which stopped by itself. Its memory before that:"; tail -8 tryout/memory.txt; sudo dmesg -T | grep -iE 'qemu|emulator|oom|killed|segfault|traps' | tail -20; ls -la /var/crash 2>/dev/null; exit 1; }
  [ $code -ne 0 ] && { shot 9-failed; echo "On screen: $(adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml | grep -oE '(text|content-desc)="[^"]+"' | head -40 | tr '\n' ' ')"; echo "Why the app last stopped:"; adb shell dumpsys activity exit-info $P | grep -E 'timestamp|reason|subreason|importance|description|pss' | head -24
    adb logcat -d -b crash | tail -60; adb logcat -d -b events | grep -E "am_(crash|anr|kill|proc_died|low_memory|wtf).*$P|killinfo" | tail -20; adb logcat -d | grep -E 'lowmemorykiller|lmkd|F libc|Fatal signal|ANR in|has died|cameraserver' | tail -30
    adb shell cat /proc/meminfo | head -5
    echo "Where it was stuck:"; adb shell dumpsys dropbox --print data_app_anr | tr -d '\r' | grep -A45 '^"main"' | tail -46
    adb shell dumpsys activity activities | grep -E 'topResumedActivity|mFocusedApp' | head -3; adb logcat -d -s SingleTake SingleTakeWeb AndroidRuntime:E chromium:E | grep -v Canvas2D | tail -40; }
  for f in tryout/*.png; do n=$(basename "$f" .png); ffmpeg -v error -y -i "$f" -vf scale=360:-2 -q:v 6 "tryout/$n.jpg" && echo "SHOT $n $(base64 -w0 "tryout/$n.jpg")"; done
  kill $WATCH 2>/dev/null; echo "The emulator's memory, now and then:"; awk 'NR%12==1' tryout/memory.txt; exit $code
}
trap report EXIT
adb shell settings put global hide_error_dialogs 1 # Slow emulators show "Pixel Launcher isn't responding" over the app.
adb install -r out/debug.apk || exit 1
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
adb shell cmd package query-activities --brief -a android.intent.action.SEND_MULTIPLE -t 'video/*' | grep -q $P || { echo "Missing: sharing several videos"; exit 1; }
adb logcat -c
adb shell am start -W -n $P/.MainActivity; sleep 12; shot 1-home

spot() { # Finds a button by its text.
  local n; at= # The first look often misses what's inside a web page, so look again.
  for n in 1 2 3 4; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb shell cat /sdcard/ui.xml > ui.xml
    at=$(python3 -c "import re,sys; m=re.search(r'(?:text|content-desc)=\"$1\"[^>]*bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]', open('ui.xml').read()); print((int(m[1])+int(m[3]))//2, (int(m[2])+int(m[4]))//2) if m else ''")
    [ -n "$at" ] && break; sleep 3
  done
  [ -n "$at" ]
}
tap() { spot "$1"; echo "tap $1: $at"; [ -n "$at" ] && adb shell input tap $at; }

# Another app that isn't responding, just after a slow start, covers ours with a message. If it's ours, that's a real problem.
uncover() {
  local n; for n in 1 2 3 4 5; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb shell cat /sdcard/ui.xml > ui.xml
    grep -q "Single Take isn.\{0,6\}t responding" ui.xml && { echo "Missing: Single Take isn't responding"; exit 1; }
    grep -q "t responding" ui.xml || return 0
    grep -oE "text=\"[^\"]*t responding" ui.xml; tap Wait; sleep 5
  done
}
adb shell pm grant $P android.permission.CAMERA; adb shell pm grant $P android.permission.RECORD_AUDIO
top() { adb shell dumpsys activity activities | grep -m1 topResumedActivity; }
# Waits for a screen to be on top, or with "not" for any other than ours, and says which it is.
await() { local n t; for n in $(seq 1 15); do t=$(top); echo "$t" | grep -q "$P/.$1" && [ "$2" != not ] && return 0; [ "$2" = not ] && [ -n "$t" ] && ! echo "$t" | grep -qiE "$P/|launcher" && { echo "Opened: $t"; return 0; }; sleep 2; done; echo "On top: $t"; return 1; }
# Record: held and swiped up it opens the phone's camera, tapped it opens ours, where a button opens the phone's too.
adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity --ez pretendLenses true; sleep 10
# Just after a start uiautomator sees nothing of the page, so this goes by place: right of the middle, near the bottom.
read W H < <(adb shell wm size | tail -1 | grep -oE '[0-9]+x[0-9]+' | tr x " "); X=$((W * 71 / 100)); Y=$((H * 928 / 1000)); echo "Record is at $X $Y"; uncover; shot 6-home
adb shell input tap $X $Y
await LensActivity || { echo "Missing: our camera after a tap on Record"; exit 1; }
sleep 6; shot 6a-ours; tap "Phone camera" || { echo "Missing: the phone camera button"; exit 1; }
await "" not || { echo "Missing: the phone's camera after its button"; exit 1; }
sleep 4; shot 6b-phone; adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity --ez pretendLenses true; sleep 10; uncover
# Held and let go, the button for the phone's camera stays, right above.
adb shell input swipe $X $Y $X $Y 1200; sleep 1; shot 6c-stays; adb logcat -d -s SingleTakeWeb | grep "Record:"
adb logcat -d -s SingleTakeWeb | grep -q "Record: held" || { echo "Missing: holding Record"; exit 1; }
adb logcat -d -s SingleTakeWeb | grep -q "Record: touch taken away" && { echo "Missing: Android takes the hold away"; exit 1; }
adb shell input tap $((W / 2)) $((H / 2)); sleep 1
adb shell input motionevent DOWN $X $Y; sleep 2; shot 6d-held; adb shell input motionevent MOVE $X $((Y - 120)); adb shell input motionevent MOVE $X $((Y - 220)); adb shell input motionevent UP $X $((Y - 220))
await "" not || { echo "Missing: the phone's camera after holding Record and swiping up"; exit 1; }
# The Record shortcut on the app's icon, over an open app and with the flags launchers add (new task, clear task).
adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity --ez pretendLenses true; sleep 10; uncover
adb shell am start -f 0x10008000 -n $P/.RecordActivity
await LensActivity || { echo "Missing: our camera after the Record shortcut"; exit 1; }
adb shell am force-stop $P
adb push test.mp4 $D/test.mp4
send() { adb shell am start -W -n $P/.MainActivity -a android.intent.action.SEND -t video/mp4 --es testFile test.mp4; }
gallery() { adb shell ls "'/sdcard/DCIM/Single Take'" 2>/dev/null | wc -l; }
# A recording must survive the app being closed before anything is made.
send; for i in $(seq 1 30); do sleep 1; [ "$(gallery)" -ge 1 ] && break; done
adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity; sleep 12; shot 0-closed
[ "$(gallery)" -ge 1 ] || { echo "Missing: the recording isn't in the gallery"; exit 1; }
adb shell run-as $P sh -c '"cat files/takes/*/take.json"' | grep -q '"done":false' || { echo "Missing: the closed take"; exit 1; }
# Closed just before it tidied up, the app still has its own copy of the recording and rightly asks about it. That would cover the buttons later.
adb shell am force-stop $P; adb shell run-as $P rm -rf files/takes files/camera
adb shell am start -W -n $P/.MainActivity; sleep 5; send
# The take has to be finished with the app off screen and the phone locked.
sleep 25; shot 2-working; adb shell input keyevent HOME; sleep 3
adb shell cmd statusbar expand-notifications; sleep 3; shot 2b-away; adb shell cmd statusbar collapse
adb shell dumpsys activity services $P | grep -q 'isForeground=true' || { echo "Missing: the background service"; adb logcat -d -s SingleTake | head -8; exit 1; }
adb shell input keyevent SLEEP
# Swiped away from Recents, the work has to go on without a screen: in the same process, with the service.
far() { adb shell dumpsys notification --noredact | tr -d '\r' | awk -v p="pkg=$P " '/NotificationRecord\(/{on=index($0,p)} on&&/android.progress=/{gsub(/[^0-9]/,""); print; exit}'; }
noted() { adb shell run-as $P cat files/report.txt | grep -c "$1"; }
recent() { adb shell dumpsys activity recents | tr -d '\r' | grep 'Recent #' | grep -oE "#[0-9]+ type=standard A=[0-9]+:$P}" | head -1 | grep -oE '^#[0-9]+' | tr -d '#'; }
same() { [ "$(adb shell pidof $P | tr -d '\r')" = "$PID" ]; }
swipe() {
  local task; task=$(recent); [ -n "$task" ] || { echo "Missing: the app in Recents"; exit 1; }
  adb shell am stack remove "$task"; sleep 5
  adb shell dumpsys activity recents | grep 'Recent #' | grep -q "#$task type=" && { echo "Missing: the swipe, as task $task is still in Recents"; exit 1; }
  same || { echo "Missing: the app's process after a swipe (it was $PID)"; exit 1; }
  adb shell dumpsys activity services $P | grep -q 'isForeground=true' || { echo "Missing: the background service after a swipe"; exit 1; }
  [ "$(noted 'swiped away while making')" -eq "$1" ] && [ "$(noted 'page: off to its own display')" -eq "$1" ] || { echo "Missing: the page on a display of its own"; adb shell run-as $P cat files/report.txt | tail -5; exit 1; }
  echo "Swiped away, at $(far)%"
}
WAS=$(far); sleep 60; PID=$(adb shell pidof $P | tr -d '\r'); echo "Off screen: from $WAS% to $(far)% in a minute, process $PID"
swipe 1; sleep 30; echo "Half a minute later: $(far)%"
# Opened again meanwhile, it's the same page, still at work. Then swiped away again, and it has to be finished like that.
adb shell input keyevent WAKEUP; adb shell wm dismiss-keyguard; adb shell am start -W -n $P/.MainActivity; sleep 5; shot 2a-again
[ "$(noted 'page: back on screen')" -eq 1 ] && same || { echo "Missing: the same page after opening the app again"; exit 1; }
adb shell input keyevent HOME; sleep 2; swipe 2; adb shell input keyevent SLEEP
for i in $(seq 1 110); do
  sleep 10
  T=$(adb shell run-as $P sh -c '"cat files/takes/*/take.json"' 2>/dev/null)
  echo "$T" | grep -q '"done":true' && break
  # Twice, as it may end just after the take is done.
  same || { [ "$LOST" ] && { echo "Missing: the app's process while it was making a take"; exit 1; }; LOST=1; }
done
echo "Finished, swiped away, after about $((i * 10)) s more: $(echo "$T" | grep -c '"done":true')"
sleep 4; adb shell dumpsys notification --noredact | grep -q 'Your take is ready' || { echo "Missing: the notification that it's ready"; exit 1; }
adb shell dumpsys notification --noredact | grep -qE 'android.picture(Icon)?=[A-Z]' || { echo "Missing: the photo in it"; exit 1; }
adb shell dumpsys activity services $P | grep -q 'isForeground=true' && { echo "Missing: the end of the background service"; exit 1; }
adb shell input keyevent WAKEUP; adb shell wm dismiss-keyguard; sleep 2; adb shell cmd statusbar expand-notifications; sleep 3; shot 2c-ready; adb shell cmd statusbar collapse; sleep 1
# As a tap on the notification does. The process may have ended by now, so this can take as long as a first start.
ID=$(echo "$T" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
adb shell am start -W -n $P/.MainActivity --es open "$ID"; sleep 12; uncover; shot 3-take
tap "Save all"; sleep 12; shot 4-saved
SAVED=$(gallery)
echo "Saved to gallery: $SAVED"
CLIPS=$(adb shell content query --uri content://media/external/video/media --projection _display_name:is_pending | grep SingleTake_ | grep -c is_pending=0)
echo "Clips the gallery lists: $CLIPS"; [ "$CLIPS" -ge 4 ] || { echo "Missing: clips in the gallery"; exit 1; }
# Deleted from the gallery, a photo and a clip can be saved again, and what's still there isn't copied twice.
PHOTO=$(adb shell ls "'/sdcard/DCIM/Single Take'" | tr -d '\r' | grep -m1 'best.jpg'); CLIP=$(adb shell ls "'/sdcard/DCIM/Single Take'" | tr -d '\r' | grep -m1 'boomerang.mp4')
adb shell rm "'/sdcard/DCIM/Single Take/$PHOTO'" "'/sdcard/DCIM/Single Take/$CLIP'"; sleep 3; [ "$(gallery)" -eq $((SAVED - 2)) ] || { echo "Missing: a gallery without two of them ($SAVED, then $(gallery))"; exit 1; }
tap "All saved"; sleep 4; shot 4a-gone; spot "Save again"; grep -oE 'text="You[^"]*before[^"]*"' ui.xml
tap "Save again" || { echo "Missing: the question whether to save again"; exit 1; }
sleep 6; [ "$(gallery)" -eq "$SAVED" ] || { echo "Missing: just those two again ($SAVED, now $(gallery))"; exit 1; }
adb shell ls "'/sdcard/DCIM/Single Take'" | tr -d '\r' | grep -qx "$PHOTO" || { echo "Missing: $PHOTO again"; exit 1; }
tap "All saved"; sleep 4; shot 4b-there; spot "Save again"; grep -q 'still in your phone' ui.xml || { echo "Missing: that they're all still there"; exit 1; }
tap "Not now" || { echo "Missing: a way out of the question"; exit 1; }
sleep 2; [ "$(gallery)" -eq "$SAVED" ] || { echo "Missing: nothing saved after Not now"; exit 1; }
# Google Photos only edits what's in the gallery. A clip has to open in its editor, straight away or after choosing the app.
G=com.google.android.apps.photos; for x in READ_MEDIA_IMAGES READ_MEDIA_VIDEO POST_NOTIFICATIONS ACCESS_MEDIA_LOCATION; do adb shell pm grant $G android.permission.$x; done
tap "Clips, [0-9]*"; sleep 3; tap "Edit" || { echo "Missing: the edit button"; exit 1; }
sleep 6; shot 4c-edit; top | grep -q "$G" || tap Photos
for i in $(seq 1 10); do sleep 3; top | grep -q "$G/.*ditor" && break; done; shot 4d-editor; echo "On top after Edit: $(top)"
top | grep -q "$G/.*ditor" || { echo "Missing: Google Photos' editor after Edit"; adb logcat -d | grep -E "START u0|Toast" | tail -8 | cut -c1-300; exit 1; }
adb shell am force-stop $G; sleep 2; adb shell am start -W -n $P/.MainActivity --es open "$ID"; sleep 6
tap "Share"; sleep 5; shot 5-share; echo "On top after Share: $(adb shell dumpsys activity activities | grep -m1 -i "topResumedActivity" | tr -d "\r")"; adb shell input keyevent BACK
# A moment of the original, pinned, becomes a photo beside everything that's there. The original plays first, and uiautomator can't look until it stands still.
sleep 6; tap "Original, 1" || { echo "Missing: the original in the take"; exit 1; }
sleep 10; tap "Pin moments" || { echo "Missing: the button for pinning"; exit 1; }
sleep 6; tap "Pin" || { echo "Missing: Pin"; exit 1; }
sleep 2; tap "Highlights"; sleep 1; shot 5c-pinned; adb shell run-as $P cat files/takes/$ID/take.json | grep -q '"pins":\[' || { echo "Missing: the pin in the take"; exit 1; }
tap "Make them" || { echo "Missing: the button that makes them"; exit 1; }
for i in $(seq 1 30); do sleep 5; PINNED=$(adb shell run-as $P cat files/takes/$ID/take.json); echo "$PINNED" | grep -q '"of":"photo"' && break; done; sleep 4; shot 5d-made
echo "$T" > tryout/before.json; echo "$PINNED" > tryout/pinned.json
python3 - <<'PY' || { echo "Missing: a photo of the pin, beside all the rest"; adb shell run-as $P cat files/report.txt | tail -4; exit 1; }
import json, sys
a, b = [[i['name'] for i in json.load(open(f'tryout/{n}.json'))['items']] for n in ('before', 'pinned')]
print('Pinned:', len(a), 'items, then', len(b)); sys.exit(not set(a) < set(b) or len(b) != len(a) + 1)
PY
adb logcat -d -s SingleTake SingleTakeWeb AndroidRuntime chromium cr_MediaCodecBridge > tryout/log.txt
echo "$T" > tryout/take.json
mkdir -p tryout/items; for f in $(adb shell run-as $P ls files/takes/$ID | tr -d '\r'); do adb exec-out run-as $P cat files/takes/$ID/$f > tryout/items/$f; done
rm -f tryout/items/original*; ls -la tryout/items
grep -vE 'chromium|AndroidRuntime: (>|Using|Leaving|Calling|Shutting)' tryout/log.txt | tail -60
grep -E 'Finder (unavailable|stopped)' tryout/log.txt && { echo "Missing: the pet finder"; exit 1; }
for k in best filter collage highlight boomerang reverse slow fast original; do grep -q "\"kind\":\"$k\"" tryout/take.json || { echo "Missing: $k"; exit 1; }; done
for f in tryout/items/*.mp4; do ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames,duration -of csv=p=0 "$f" || exit 1; done
MADE=$(python3 -c 'import json; print(len(json.load(open("tryout/take.json"))["items"]))')
# The recording from the closed take is in the gallery too, hence more than were made.
[ "$MADE" -ge 10 ] && [ "$SAVED" -gt "$MADE" ] || { echo "Missing: $MADE made, $SAVED saved to the gallery"; exit 1; }

# Freeing up space removes the app's copy of the recording, which the gallery has, and nothing else.
own() { adb shell run-as $P ls files/takes/$ID | tr -d '\r'; }
OWN=$(own | wc -l); own | grep -q '^original.mp4$' || { echo "Missing: the recording before freeing up space"; exit 1; }
adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity; sleep 12; uncover
tap Settings || { echo "Missing: the settings button"; exit 1; }
sleep 2; for n in 1 2 3; do adb shell input swipe $((W / 2)) $((H * 7 / 10)) $((W / 2)) $((H * 3 / 10)) 300; sleep 1; done
tap "Free up space" || { echo "Missing: freeing up space"; exit 1; }
sleep 4; shot 5a-free; tap "Free up" || { echo "Missing: the question before freeing up space"; exit 1; }
sleep 4; shot 5b-freed; own | grep -q '^original.mp4$' && { echo "Missing: the space, as the recording is still here"; exit 1; }
# Its small picture goes with it.
[ "$(own | wc -l)" -eq $((OWN - 2)) ] && [ "$(gallery)" -eq "$SAVED" ] || { echo "Missing: more than the recording ($OWN files, then $(own | wc -l); gallery $SAVED, then $(gallery))"; exit 1; }
adb shell am force-stop $P

# Waits for both videos to be copied to the gallery, which is slow here while a take is being made too.
both() { local n; for n in $(seq 1 12); do [ "$(gallery)" -eq $((BEFORE + 2)) ] && { echo "Both in the gallery, look $n"; return 0; }; sleep 5; done; return 1; }

# The two-lens camera, with one pretend camera going into both files.
adb logcat -c; BEFORE=$(gallery)
adb shell am start -W -n $P/.MainActivity --ez testLenses true; sleep 10; shot 6-lenses
tap Record || { echo "Missing: the record button"; exit 1; }
# Stop is the same button. The time ticking on the screen keeps uiautomator from looking again.
sleep 5; shot 7-filming; adb shell input tap $at; sleep 6; shot 8-after
adb logcat -d -s SingleTake AndroidRuntime:E | tail -40
both || { echo "Missing: both recordings in the gallery ($BEFORE, then $(gallery))"; exit 1; }
adb pull "/sdcard/DCIM/Single Take" tryout/dcim >/dev/null
for f in $(cd tryout/dcim; ls -t SingleTake_*_wide.mp4 | head -1); do
  for g in "$f" "${f/_wide/_original}"; do
    ffprobe -v error -count_frames -show_entries stream=codec_name,width,height,nb_read_frames,start_time,duration:stream_side_data=rotation -of csv=p=0 "tryout/dcim/$g" || exit 1
    D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "tryout/dcim/$g"); python3 -c "import sys; sys.exit(not 2 < $D < 13)" || { echo "Missing: a stop when the button was tapped ($D s)"; exit 1; }
    ffmpeg -v error -i "tryout/dcim/$g" -fps_mode passthrough -f null - || { echo "Missing: a whole $g"; exit 1; }
  done
done
# Leaving part way must keep both recordings too: by going back, by opening the app from outside, and by going home and staying there. A volume button stops it like Stop does.
for how in back icon home volume; do
  BEFORE=$(gallery); adb shell am start -W -n $P/.MainActivity --ez testLenses true >/dev/null; sleep 8
  tap Record || { echo "Missing: the record button ($how)"; exit 1; }
  sleep 4; [ $how = volume ] && sleep 2 # Like Stop, it does nothing in the first second.
  if [ $how = back ]; then adb shell input keyevent BACK; elif [ $how = home ]; then adb shell input keyevent HOME; elif [ $how = volume ]; then adb shell input keyevent VOLUME_UP; else adb shell am start -n $P/.MainActivity >/dev/null; fi
  sleep 10; shot 8-$how
  both || { echo "Missing: both recordings after leaving by $how ($BEFORE, then $(gallery))"; exit 1; }
done
# If the volume button did nothing, the last one went on until its time was up.
adb pull "/sdcard/DCIM/Single Take/$(adb shell ls -t "'/sdcard/DCIM/Single Take'" | tr -d '\r' | grep -m1 'original.mp4')" tryout/volume.mp4 >/dev/null
D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 tryout/volume.mp4); python3 -c "import sys; sys.exit(not 2 < $D < 13)" || { echo "Missing: a stop by the volume button ($D s)"; exit 1; }
# With one lens chosen, only the normal lens films, and the choice is kept.
BEFORE=$(gallery); adb shell am start -W -n $P/.MainActivity --ez testLenses true >/dev/null; sleep 8
tap "Normal lens only" || { echo "Missing: the switch to one lens"; exit 1; }
sleep 6; shot 8b-one; spot "Phone camera" || { echo "Missing: the phone camera button (one lens)"; exit 1; }
MORE=$at; tap Record || { echo "Missing: the record button (one lens)"; exit 1; }
# Five seconds more, with the button that takes the place of the phone's camera, and then it stops by itself.
sleep 5; adb shell input tap $MORE; sleep 1; shot 8e-more; sleep 12
for i in $(seq 1 12); do sleep 5; [ "$(gallery)" -gt "$BEFORE" ] && break; done; sleep 10
[ "$(gallery)" -eq $((BEFORE + 1)) ] || { echo "Missing: one recording from one lens ($BEFORE, then $(gallery))"; exit 1; }
adb shell run-as $P cat files/report.txt | grep -q 'one lens: .*saved \[true, false\]' || { echo "Missing: a whole one-lens recording"; adb shell run-as $P cat files/report.txt | tail -5; exit 1; }
adb shell run-as $P cat files/report.txt | grep -q 'filming on, to 20 s' || { echo "Missing: the button for 5 seconds more"; exit 1; }
adb pull "/sdcard/DCIM/Single Take/$(adb shell ls -t "'/sdcard/DCIM/Single Take'" | tr -d '\r' | grep -m1 'original.mp4')" tryout/more.mp4 >/dev/null
D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 tryout/more.mp4); python3 -c "import sys; sys.exit(not 18 < $D < 22)" || { echo "Missing: a recording of 20 seconds ($D s)"; exit 1; }
# A phone that gets too hot stops filming by itself and keeps what it has.
BEFORE=$(gallery); adb shell am start -W -n $P/.MainActivity --ez testLenses true >/dev/null; sleep 8
tap Record || { echo "Missing: the record button (heat)"; exit 1; }
sleep 4; adb shell cmd thermalservice override-status 3; sleep 3; shot 8c-hot
for i in $(seq 1 12); do sleep 5; [ "$(gallery)" -gt "$BEFORE" ] && break; done; adb shell cmd thermalservice reset; sleep 5
[ "$(gallery)" -eq $((BEFORE + 1)) ] || { echo "Missing: the recording that got too hot ($BEFORE, then $(gallery))"; exit 1; }
adb shell run-as $P cat files/report.txt | grep -q 'too hot, so filming stopped' || { echo "Missing: a stop because of the heat"; exit 1; }
adb logcat -d -s SingleTake AndroidRuntime:E | tail -30
adb shell run-as $P cat files/report.txt | tail -20 | cut -c1-700
for k in 'filming: [0-9]* frames at' 'before: [0-9]* frames at' 'files .* us apart'; do adb shell run-as $P cat files/report.txt | grep -q "$k" || { echo "Missing: '$k' in the test report"; exit 1; }; done
# Making the first of these waited while the camera was open, and has to have gone on since.
for i in $(seq 1 60); do N=$(adb shell run-as $P sh -c '"cat files/takes/*/take.json"' 2>/dev/null | grep -o '"done":true' | wc -l); [ "$N" -ge 2 ] && break; sleep 10; done
echo "Takes finished: $N"; adb shell run-as $P cat files/report.txt | grep 'take ' | cut -c1-500; [ "$N" -ge 2 ] || { echo "Missing: a take that goes on after filming"; exit 1; }

# One video shared from the gallery opens the trim screen. Only shown and told, as it's new: nothing here can fail the build.
adb shell am force-stop $P; adb shell run-as $P rm -rf files/camera
V=$(adb shell content query --uri content://media/external/video/media --projection _id:_display_name | grep _original.mp4 | head -1 | grep -oE '_id=[0-9]+' | cut -d= -f2)
[ -n "$V" ] && { adb shell am start -W -n $P/.MainActivity -a android.intent.action.SEND -t video/mp4 --eu android.intent.extra.STREAM content://media/external/video/media/$V; sleep 25; shot 8d-trim
  tap "Use this part" && echo "Trim screen: shown" || echo "Trim screen: NOT shown"; sleep 5; shot 8e-used; }
echo "Tried trimming video $V"

# A page that hangs for good is ended by Stop in the notification, after giving it 40 s, and a new one takes its place, not in the process that hangs.
adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity; sleep 12; uncover; adb shell am start -n $P/.MainActivity --ez testHang true >/dev/null; sleep 4
adb shell cmd statusbar expand-notifications; sleep 3; shot 8f-hangs; tap Stop || { echo "Missing: Stop in the notification"; exit 1; }
sleep 1; adb shell cmd statusbar collapse; sleep 55; uncover; shot 8g-stopped
adb shell run-as $P cat files/report.txt | tail -4 | cut -c1-300
adb shell run-as $P cat files/report.txt | grep -q 'let go while making, stopped' || { echo "Missing: the end of a page that hung"; exit 1; }
spot Record && spot Settings || { echo "Missing: a page that works after one that hung"; exit 1; }
adb shell dumpsys activity services $P | grep -q 'isForeground=true' && { echo "Missing: the end of the background service after Stop"; exit 1; }
echo "A page that hung: replaced"
