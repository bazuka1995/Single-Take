#!/bin/bash
# Draws the camera's screen without a phone: tools/draw_camera.sh outdir [picture.png to put behind it]
# Works on a copy, so the app itself needs no test library. Downloads about 200 MB the first time.
set -e; HERE=$(cd "$(dirname "$0")/.." && pwd); OUT=$(realpath -m "$1"); PIC=${2:+$(realpath "$2")}; COPY=${COPY:-$(mktemp -d)}; mkdir -p "$OUT/shots" "$COPY"
tar c -C "$HERE" --exclude=.git --exclude=build --exclude=.gradle --exclude=.kotlin . | tar x -C "$COPY"
# Robolectric's own download doesn't get through every proxy, so this fetches what it needs and keeps it.
JARS=${JARS:-$HOME/.cache/robolectric}; V=15-robolectric-13954326-i7; J=android-all-instrumented-$V.jar; mkdir -p "$JARS"
[ -s "$JARS/$J" ] || { curl -fsSL -o "$JARS/$J.part" "https://repo1.maven.org/maven2/org/robolectric/android-all-instrumented/$V/$J" && mv "$JARS/$J.part" "$JARS/$J" || { echo "Couldn't download $J"; exit 1; }; }
mkdir -p "$COPY/app/src/test/java/dev/singletake"; cp "$HERE/tools/DrawCamera.kt" "$COPY/app/src/test/java/dev/singletake/DrawTest.kt"
cat >> "$COPY/app/build.gradle.kts" <<GRADLE
android { testOptions { unitTests { isIncludeAndroidResources = true; all { it.systemProperty("robolectric.offline", "true"); it.systemProperty("robolectric.dependency.dir", "$JARS"); it.systemProperty("draw.out", "$OUT"); it.systemProperty("draw.scene", "$PIC"); it.outputs.upToDateWhen { false } } } } }
dependencies { testImplementation("org.robolectric:robolectric:4.16"); testImplementation("junit:junit:4.13.2") }
GRADLE
cd "$COPY"; ./gradlew testDebugUnitTest --console=plain -q || { echo "It didn't run"; exit 1; }
grep -haoE "(SHOT|WHERE) .*" app/build/test-results/testDebugUnitTest/*.xml > "$OUT/result.txt"
echo "$(grep -c ' fine$' "$OUT/result.txt") fine, $(grep -c BAD "$OUT/result.txt" || true) bad"; ! grep BAD "$OUT/result.txt"
