# Single Take: notes for Claude

One video in, a set of photos and clips out, like Samsung Camera's Single Take. The README says what it does for the
user; this file is what you need to work on it.

## State (27 Dec 2026, release v0.1.63)
Working on an Android 15 emulator with a real 720p video: every kind of item is made, Save all fills the
gallery, the share sheet opens, and a recording survives the app being closed early. The developer uses it on a Pixel 10 Pro Fold.

Not tested anywhere, so suspect these first:
- whether Gemini Nano's choices of the top pick are any good. It does choose on the phone (Dec 2026, also with 60 s), and its titles work. The emulator has no AICore, so there only `readVerdict` and a pretend reply are tested
- recording through the camera app, and choosing or sharing in a video from another app (the emulator test uses a debug-only
  `testFile` extra that skips `importVideo`)
- the page crashing for lack of memory (`onRenderProcessGone`): the restart and the lighter second try have only been
  tried with a pretend crash
- how HDR video looks
- Gemini Nano without Google's usage reports (`TransportBackendDiscovery` in the manifest). If a top pick no longer says it was chosen by Nano, suspect this first
- making a take after the app was swiped away, on a phone: how fast it goes on the page's own display, and whether the phone's maker ends it anyway. The report says
  `swiped away while making`, `page: off to its own display` (or why not) and `page: back on screen`; `page gone` or no `take made` after that says it ended
- a crash of the page, or a recording still being saved, just as the app is swiped away: only thought through
- leaving the camera with the power button, and whether messages really stay silent while filming
- the redesigned camera and the wide views on a phone. No real two-lens recording with people or pets has been tried yet
- the picture in the notification, the volume buttons, *+5 s*, the ticks in the hand, two fingers on a 4K photo, and how fast the original's row of frames fills on a phone
- the new order and spread of the Highlights (Dec 2026) on the developer's own videos, and the wider pin screen on the real unfolded phone
- pinning moments on a phone: scrubbing a 4K video, how long a batch takes, and whether what it learns makes any take better (that's only been tried with made-up numbers)
- trimming, extra clips and other Highlights versions on a phone, and the app icon's Record shortcut from a real launcher
- the made slow motion frames (`between.js`) on a real GPU, and the heat stop on a hot phone
- the NanoDet finder, the second look at faces and the reverse clip on a phone: only tried without a real GPU
- Highlights of a two-lens video on a phone's own encoder, now that their frames come at uneven times
- songs 1 to 4 of each mood: made by the rules and measured, but nobody has listened to them yet, on a phone's speaker or anywhere
- H.264 encoding on a phone. The emulator only manages the Main profile (`clips use avc1.4d0028` in the log); a phone should
  do High, and logs nothing then.

## What the developer asked for
- Work from a single video, and use AI to mimic Single Take's output. One lens was fine at first; since 24 Dec 2026 also the
  normal and wide-angle lenses together (not telephoto or front). Step 1 is the camera (`LensActivity`), step 2 the wide photos
  and Highlights cuts from `wide.mp4` (`wideViews` and `highlights` in `engine.js`).
- Videos can be shared to the app from other apps.
- Use AICore features where the Pixel has them.

## Map
- `app/src/main/assets/www/engine.js`: all the AI and media work. `makeTake` is the entry point; `emit` gets each item.
  Order: `open` → `analyse` (up to 90 frames) → `score` → `pickBest` → `refine` → Nano's verdict → photos → clips.
- `detect.js`: finds people, animals and things. `tools/convert_finder.py` made its model.
- `between.js`: makes the in-between frames of slow motion, on the GPU.
- `trim.js`: the screen for picking a part of the video. `trim`, `mayMake` and `add` in `app.js` decide when it's shown.
- `pins.js`: the screen for pinning moments. `makePins` and `pinPlan` in `engine.js` make things of them, `makePinned` and `endPinned` in `app.js` put them in the take.
- `taste.js`: what's learned from pins, only sums. `traitsOf` and `leanTo` in `engine.js` are its other half.
- `music.js`: composes the highlight music. `highlights` cuts to its beat. Five songs for each mood: the developer listened to the first of each (song 0, Dec 2026) and is happy with it, so leave those.
- `makeClip` in `engine.js`, `askExtra` and `makeExtra` in `app.js`: one more clip for a take that's done.
- `app.js`, `app.css`, `index.html`: the screens. `window.App` is the Android bridge; `window.fromApp` receives its events.
- `Studio.kt`: the page (WebView), its bridge and videos coming in. One for the whole app; it outlives the screen. `MainActivity.kt`: the screen, and what needs one: choosing, permissions, cameras, sharing, editing. `Takes.kt`: storage and gallery. `Nano.kt`: Gemini Nano.
- `LensScreen.kt`: how the camera looks: buttons, words and where they go. It only draws and reports taps.
- `LensActivity.kt`: the two-lens camera. It tries each `Plan` from best to worst. `TwinRecorder.kt`: writes both files on
  one clock, so a time means the same moment in both. A take made this way has `wide: {name, saved, shift}` in `take.json`.
- `Work.kt`: the background service and its notifications.
- `Report.kt`: the test report (Settings, Share test report), for when the phone isn't near a computer. `Report.add` also logs. Only
  technical details: never titles, file names or what's in a picture. `Timing` sums up when frames came.
- `www/lib`, `www/models`: Human 3.3.6 and Mediabunny 1.66.8, copied from npm. Don't edit them. `lib/NOTICE.txt` has the credits; add to it with anything new.
- A take is a folder, `files/takes/<id>/`: the original, the items, `-t.jpg` thumbnails and `take.json`. `take.json` exists
  from the moment the video is in, with `done: false` until everything is made. No `take.json` means a half-copied video.

## Why it's like this
- **A web page inside a native shell**, so the whole engine can be tested in desktop Chrome with no phone. WebCodecs uses
  the phone's own video hardware. Everything is served from inside the app; the manifest takes out the internet permission that ML Kit brings
  along for usage reports, together with the service that sends them. Never only one of the two: the library may crash if it tries and isn't allowed.
- **The phone's camera app is still offered** (hold and swipe, or the button inside), and is all there is without two lenses. Because
  `LensActivity` needs the CAMERA permission in the manifest, Android refuses `ACTION_VIDEO_CAPTURE` too until it's granted, so it's asked for first (`allowed`).
- **One Record button** (`offerPhone` in `app.js`): a tap opens `LensActivity`, holding or swiping up offers the phone's camera. Without two
  usable lenses (`hasBoth`) it's always the phone's camera. The hint shows on five openings, or until the gesture is used. `tools/test_button.py` covers it.
- **The icon's Record shortcut goes through `RecordActivity`**, which shows nothing and has its own task. Launchers clear the task a static shortcut points at, which would
  end a recording. A camera that's already open is only brought back, also when Android stopped the app behind it. `MainActivity` then does what a tap on Record does, in `onResume`, as results of closed screens come first.
- **`name` and `star` in `take.json` are the person's**, `title` is the automatic name; `called` picks. A save, a kept frame or a take being made can hold an older copy of the
  take, so `take.json` is only written by `put`, which lays `marks` (what was chosen since the page opened) over it. Never call `App.writeMeta` elsewhere. `tools/test_names.py` covers both.
- **The page is told how high the keyboard is** (`--k`), as Android no longer makes room for it by itself.
- **The take screen** (Dec 2026): the strip is one row in the order of `GROUPS`, with a button per kind above it, as ten small pictures in a row said nothing. The picture gets all
  the height that's left, so what can be made from the original sits in one row. Lying down, picture and buttons are side by side (`max-height:520px`). `fill` shows the small
  picture at once, in the right shape, until the real one has loaded. Delete is always red, and nothing else is.
- **Settings are a full screen**, grouped by what comes out. It's still a dialog, so `goBack` closes it first.
- **Messages are a popover** (`toast`), or an open dialog hides them.
- **Try again keeps what the person picked** (`kept`) and asks before replacing the rest. A take that was there before the try is never removed by it (`again`).
- **Anything slow must read the take again before writing it** (`current`): it may have been closed, changed and opened again. An old copy used to wipe newer items.
- **`stood` is which video stood still**, not that one did: a clip that arrives while the person is away must still play.
- **Holding a take on the home screen ticks it** (`tick`, `toggle`), then taps add more, with Select all and one Delete (`removeTakes`, also the bin inside a take).
  `hold` cancels the tap that follows it: letting go used to press whatever had appeared under the finger. `tools/test_home.py` covers it.
- **A recording that ends with Home or the power button is handed over by `missed`**, not as a result: Android keeps results until the main screen is back, and everything waited for it.
- **A take's id comes from `newId`**, never straight from the clock: videos shared together start in the same millisecond, and two of them ended up in one file.
- **With one lens chosen, or if the phone refuses both lenses, only the normal one films** (`Plan.wide`, one file in `TwinRecorder`). `shift` then means nothing.
- **Two lenses are physical streams 2 and 3 of camera 0** on the Pixel 10 Pro Fold. Tested there with no stabilisation, sound or
  preview: 4K30 and 1080p60 both hold with no drops, and matching frames have identical times in both files.
- **The normal video is what matters**: if the wide lens, its file or the sound fails, the normal one is still saved. The
  camera screen can also be closed from outside (a notification, the app's icon); then `LensActivity.missed` hands it over.
- **`wide.shift` in `take.json`** (seconds) plus a time in `wide.mp4` is the same moment in the original.
  It's missing when the recording was picked up again after the app closed, as only the camera screen knew it.
- **Both files stay `.part` in `files/lenses` until whole.** Then the wide one is renamed first, as a file in `files/camera`
  counts as a finished recording and is offered again if the app closes.
- **The camera screen asks for `LOCKED`, not portrait**: Android ignores portrait on the unfolded screen for apps like this one. `Turned`
  keeps the buttons in place even if the window turns anyway. `held` decides both the words and how the recording is turned.
- **`action` goes down with blur** (under 80% of the video's usual sharpness), or Highlights opened on a swing of the camera or on feet. Not with a
  face, person or pet in view: behind a sharp cat may be a plain wall. Someone who starts below the middle is probably the owner's feet. Counting `own` instead made it worse: it misreads fast swings.
- **The camera's look** (Dec 2026): the shutter's ring has a piece per second of the chosen length. Unfolded, the buttons go beside the picture (`roomy`).
  Words only appear when something changed or isn't as asked (`trouble`), and three times to say that a volume button films too (`tip`). Labels like "Normal lens only" are also what `ci/try.sh` taps.
- **An upright wide picture loses its bottom quarter** (`wideShare`): that's where the legs of whoever films are, and everything the normal lens
  sees is above it. The finder can't be trusted with legs: it calls them a couch or a bed. The setting `wide` turns wide views off.
- **The wide view isn't steadied**: measured on three real pairs it moves less in the picture than the normal one, and only twists a little more.
- **The AI only loads when a take is made.** It used to load as the app opened, which froze the page just when Record is tapped (31 s on the emulator).
- **The preview fills the screen only if at least 75% of the picture still shows** (folded 81%, unfolded 58%). The small outline
  shows what's recorded and switches; the choice is kept apart for each screen.
- **Steadying only helps the normal lens.** Measured on the Pixel by the twist left at 4-12 Hz: normal .070 off, .007 on; wide .072 off,
  .035-.055 on. Both of Android's ways do the same and crop the normal lens from 2.0x to 2.3x the wide one, so there's one switch and a saved
  2 counts as on. Not to be tried: steadying live. If it matters in Highlights, choose calm wide pieces first, then try the gyroscope.
- **Two lenses film at about 28 instead of 30, and 53 instead of 60** on the Pixel; the cause isn't known. Sound and length are right. About every second gap is 38 ms instead of 33, from when filming starts; the preview before it is at 30.
  Once (27 Dec, 40 C, heat 2, in bright sun, a second after steadying was switched) the wide lens gave no frames for all of 2 s (`lost 31`, `frames [36, 0]`). The normal one was saved.
  The report's "before" and "filming" lines are for finding out: rate, gaps, and how frames before a long gap differ.
- **Free up space trusts only the gallery itself** (`freeSpace` in `app.js`, `Takes.inGallery`), never `saved` in `take.json`, as the copy may have been
  deleted since: our own row in DCIM/Single Take, same size, and it opens. Asked again just before each take. The content isn't compared. An original only goes
  if its wide video can go too, or that would stay with nothing to show or delete it; the wide one can go alone. `idle` leaves out takes in use:
  anything holding a take's list may write the original back. That's also why a take is read again when tapped, and saved once at a time. `tools/test_space.py` covers the page's side.
- **A take holds four copies of a two-lens recording** (two videos, each here and in the gallery), so the space check goes by length. It counts
  six, as Chromium puts big blobs on disk too while a take is made.
- **60 s fits without changing anything else**: `bitRate` makes 4K30 about 317 MB a lens, and only the normal one counts towards `BIG` (700 MB, or 93 Mbit/s for
  60 s). `analyse` still looks 6 times a second and the AI at 90 frames, now one every 0.67 s. In desktop Chrome a 60 s pair took no more memory than a 15 s
  one (the blobs were on disk); only reading the frames took longer.
- **Filming stops by itself at Android's thermal status 3 (severe)**, through `stop` like the button, and doesn't start at 3 either. The listener is only
  there from `record` to `stop` or `problem`. The report has the heat at both ends and each change. 60 s of 4K with two lenses took the Pixel from 35 to 36 C, with no frames lost, and making the take worked (305 s, no longer than one of 15 s).
- **Highlights are skipped when nothing happens** (`isCalm`): no face, person or pet, and nothing moving by itself, for a second in
  all. `ownMove` takes out the camera's own movement first. Finders can call a whole floor a zebra, hence `isAlive`.
  Movement only counts if it's more than the camera's own sweep explains (`isMoving`): walking around a room
  used to count. Such a take gets one or two photos and the fast forward, or three, a black and white one and the reverse if it looks around
  (`around`), much like Samsung's. The setting `calm` turns that off.
- **`ownMove` takes out the slant a turning lens gives too** (Dec 2026), or edges all over a still street count as moving, most of all through the wide lens: 3 to 6 s in
  10 s of a still place, now under 0.2. If over 15% moves by itself and the
  best shift is over a twentieth of the width, nothing fitted (a very fast swing), so it counts as nothing. By the share alone, a bus going by close to a phone held in place lost its film.
  Without any shift there's no slant either, or it bends towards a small ball on plain ground.
- **`alike` lines frames up before comparing**, as shake made every frame of a still room look different. A smile, a blink or a person who
  has walked on makes a different photo. A still scene can give just one. `tools/test_pick.mjs` covers this and `isCalm`.
- **`alike` is looser for a place with nobody in it** (`isPlace`), 2.5 times, if the camera moved 1 to 3 cells: exposure and near things made
  the same car or TV count twice. All 57 such pairs in four videos were near copies (two only just); from 4 or 5 cells some are new views. Not when the camera stood still or something moved between the two
  (`moves`, which leaves out swings of the camera): then a change is something new. Back on the same spot after a swing isn't standing still.
- **What counts as a change goes by the picture's `contrast`**, or a dim room looks as if nothing happens. The loosest pass of `pickBest`
  only runs when good frames are scarce, not when they're alike: it used to add blinks to a steady smile.
- **Highlights are still skipped wrongly** for soft waves, swaying leaves, someone tiny whom the finder misses, something
  small moving while the camera sweeps, or someone small and still in view for under a tenth of the video (1 to 3 s). The setting is the way round it.
- **Very long videos are asked about first** (`longOk`): over 3 minutes or 700 MB. The limits are a guess, and go by the part that's chosen: opening the
  whole file is what the trim screen has just done. "Not now" keeps the video.
- **Trimming cuts nothing**: `part: {from, to}` in `take.json` is in seconds on the video's own clock, which is also the page's `currentTime`, even if it
  doesn't start at 0. `open` narrows `start` and `end` to it, so everything must read those. The wide video gets the same part less `shift`. *Photo* (under the original) has the whole video.
- **Only one video chosen or shared by itself is trimmed first** (`one`, from `importVideo`; it's never in `take.json`). With nobody there, or a take being
  made (both need the video hardware), all of it is used and a message says so; one that arrives with nobody there mustn't wait its turn behind an open question, or the notification stays. Anything that shows another screen ends the trimming with `leaveTrim(null)`, and the take stays, not finished.
- **`letGo` stops the notification while a question is open**, but not when it goes straight on: `Work.stop` followed at once by `Work.start` once left no service, and still makes the notification blink.
- **The trim handles are real sliders** for a keyboard and TalkBack, but `trim.js` moves them for a finger: the browser's own jump to where the finger lands.
- **`WEBGL_USE_SHAPES_UNIFORMS` must stay off**: with it, Human's models shared shaders and `centernet` saw one "dining table" or "zebra"
  over the whole picture for a whole run. That, not a weak model, is why pets were never found up to v0.1.27.
- **`detect.js` runs NanoDet-Plus on Human's own TensorFlow.js.** 0.45 counts as found. It mixes up cat, dog and bird, so never put its
  label in a title. `centernet` is only the fallback; the report then says "older finder". Remove it once the phone has shown NanoDet works.
- **Doubtful faces get a second, closer look** (`isFace`): car wheels score 0.41-0.79, as do real faces that are dark, turned or small, so a
  higher limit would lose a fifth of those. Being there for several frames, eyes and emotion don't tell them apart either.
- **The clips copy Samsung's**, measured from three real takes: reverse at normal speed; the whole video at 3x, slow for the best moment; a 2 s
  boomerang at 2x, twice. Theirs gave 4 photos of a cat, 4 of a street, none of a table, no collage, and highlights only of the cat.
- **Clip sizes are rounded to multiples of 16** (1080 → 1088) because some phone encoders refuse other sizes.
- **Videos are loaded whole as blobs** before playing, because the request interceptor doesn't serve byte ranges.
- **More clips for a finished take** (`extra` in `app.js`): slow motion or a boomerang of a chosen moment, and other versions of the Highlights. One at a time, in
  the same line as takes (`work`), with the same `stop`, `rest` and `working`. `addExtra` waits for `saving` and `keeping`, then reads the take again and writes it without
  waiting in between: anything may have happened to it. `slipIn` adds it to the open take without a redraw.
- **`moments.json` holds what the Highlights need of the analysis** (up to 28 KB), so another version doesn't look at the video again. Not in `take.json`, which is read for every
  take each time the home screen is drawn. Older takes have none: they're analysed again, once. The best shots come from the take as it is now.
- **What's made of pins is one `extra`** (`kind: 'pins'`, with `made` for what's in the take already), so it waits, stops and fails like the others, but each item goes into the take as soon as it's there, and stays if the rest is
  stopped. The person is only taken to the first one, at the end. Its Highlights have `size: 'pins'` and no other versions, as those would choose other moments. Photos and clips are `kept`, so trying again keeps them.
  They carry their `pin` and in `of` what they are, so that coming back for one more pin doesn't make the others twice (`hasPin`). The film is made again, of all pins. `slipIn` empties the pages further off (`keepNear`): 16 new items once
  kept 8 photos of 4K open behind the original.
- **`pins` in `take.json`** are seconds on the original's own clock, the whole video's, also if the take was made of a part. They and `learnt` go through `mark`, like a name.
- **A pin's photo is the sharpest frame within 0.06 s** (`VERY_NEAR`), as any further can be another expression; with the frame it falls in that's within 0.1.
- **`pinPlan` tries stretches of 2 beats to 4 s** and takes the most cuts that give at least 2.5 s, then the length that suits so many: longer the fewer there are, or one pin would give a film of 2 s. Stretches less than a beat apart become
  one. It used to start long and join, and then make them longer still: 4 pins in 10 s gave the whole video back uncut. Many pins in a short video with slow music still do, as they don't fit. A pinned moment is seen through the
  normal lens, as it was pinned: the wide one is only used before it, also in the first stretch, which is all wide in an ordinary film.
- **Learning is held back on purpose**: each pin counts against the rest of its own video, or a take full of smiles would teach smiles whatever was pinned. A score changes by at most 15%, half of that after 8 moments. That brake is on
  the sum: on each number alone one pin already gave 13%, as smile, face, person and size go together. A frame under 72% of the best (a blur, an empty place) is never lifted, but shut eyes score 0.72 to 0.86 and can be, a little: whether a frame is good goes by its own score. Only made pins count, once each (`learnt`). It's in `localStorage.taste`, and nothing in `engine.js` keeps it.
- **`moments.json` is written for every take now**, also without Highlights, and its `looks` have eight numbers for each frame the AI looked at. Its `action` is the one that was leaned, so another version chooses the same moments. Takes from before
  v0.1.62 have no `looks`, so their pins teach nothing; the report then says `learned nothing`.
- **`playful` music is only for other versions**: `styleFor` never picks it. Its `hop` branch in `compose` leaves the other tunes as they were.
- **Songs take turns** (`nextSong` in `app.js`, the last one of each mood in `localStorage.songs`), as every film of a mood had the same one. The turn moves on in `used`, only once a film is
  in its take. Without notes the next is 1, as everybody has heard 0. `song` in `take.json` goes beside `tune`; without it, it's 0. Another version gets a song the take lacks, so the same mood
  and length is only refused when all five are there. The report has it after the mood.
- **Songs 1 to 4 are data** (`SONGS` in `music.js`), and `score` turns them into notes without sound, which is what `tools/test_sound.py` checks against the chords. The beat is the mood's: it can't differ
  per song, as the cuts and the lengths on the screen go by it. Loudness was worked out, not guessed: drums as in song 0, and the rest so that the whole is as loud as song 0, by power and as the ear hears it.
  Their notes are added a second at a time (`suspend`), as every note still to come slows Chrome down: 30 s took 9 s in desktop Chrome, now under 2, and song 0 still 4. The same song twice differs by a ten-millionth, so never compare exactly.
- **Highlights of a video at 22 to 29 or 31 to 58 fps keep each frame's own time** (`loose`). Fitted to 30, the two-lens camera's 28 showed one frame in 14 twice: a halt every half second.
  Above 45, frames are left out by time, not by count, as 60 can fall to 30 halfway. Where a video has no new frames for a while (a recording of a screen), the last is drawn again.
- **Without music, a moment's sound goes on under the photo after it**, as it was dead silent there. If the next moment follows directly, that second is heard twice.
- **The wide lens is only used if it shows something** (`isCovered`): a finger over it opened the film on 2 s of black.
- **`lively` is 900/7 beats a minute** and every other tune fits whole frames too, or the cuts slip off the beat. In `hit` the volume starts at 0: otherwise the sample before a hit
  plays at full strength, a loud click. `tools/test_sound.py` listens for those.
- **`cutPlan` stops when the next moment scores under a fifth of the best**: a short video that began with the lens covered opened on black. At a quarter, ordinary Lively films change. A moment is
  judged by its average, so one that begins dull (under a tenth of the best frame) then begins later, by whole beats.
- **Highlights leave room between moments** (`room` in `busiest`, Dec 2026): one right beside another counts for up to 15% less, over a gap of at most 4 s, or a long video gave one stretch cut in two. Only if as many
  moments fit and they last as long, so short videos hardly change. Tried on real analyses of six videos of 30 to 60 s:
  two ordinary films got a different second moment. A gap under a second earns nothing, or a moment that went straight on would skip a few frames.
- **The photos between them are the best ones, by time** (`after` in `cutPlan`), each after the moment it follows. They used to come best first, so the film jumped back: 7, 12, then 3 s. A take's own times go to
  other versions as `when`; photos from before v0.1.53 have none and keep the old order.
- **Human's own picture filter stays off**: it sets a brightness from the first picture it ever sees and keeps it, so a black first frame cost every later take its faces.
- **`open` never starts before 0**: a video cut in another app can still hold what was cut off, with times below zero. No player shows it, and neither may we.
- **Saved doesn't mean still there**: the person may have deleted the gallery's copy. `Takes.gone` looks by name in every folder, so an edited or moved copy counts; it's for offering to save again (`askAgain`) and
  for what a question before deleting says (`nowSaved`). `Takes.inGallery` stays the strict one, for removing. The buttons still go by `saved`. A second copy leaves out the recordings, as they're big.
- **The original has its own controls** (`bar` in `app.js`), as the browser's darkened the picture a moment is chosen from. Its frames (`reel` in `trim.js`) are only read when it's shown and nothing is being made. `open.at` is where it was left.
- **`at` of a photo in `take.json`** is its moment on the original's own clock, for *Other frames*. Best shots and kept frames have it, not those from before v0.1.53. The button is on one line with the name, so the picture doesn't change size.
- **The picture in the notification is the thumbnail**, whole: Android shows only the middle of an upright one, hence `whole` in `Work.kt`. On a locked phone that hides private things there are only words. Opening the app takes the notification away, except one saying that something failed: a video that couldn't be used leaves nothing else to see.
- **A closer look at a photo is a transform** on the picture that's already there (`closer`), so it takes no more memory. Anything that shows another item, take or size must put it back, or swiping stays off. `tools/test_look.py` covers it.
- **Upright takes unfolded have the picture beside the rest** (`tall`), as people mostly film upright and it filled a third of the screen. It goes by the best shot, not the item in view, or the screen would jump while swiping. Pinning does the same (`upright`), but keeps its row of frames as wide as the screen, to aim well.
- ***+5 s* never goes past 60 s** (`canLonger`): that's the most that was looked at for heat and memory. The person asked for 5 rather than 15. The space is checked again for the whole length.
- **Black and white gets its contrast from soft light** (`punch`), as a contrast filter turned a black cat into a flat shape.
- **Pictures are written with `toDataURL`, not `toBlob`** (`toBlob` in `engine.js`): the canvas's own waits for the page to have nothing to do, for seconds before it goes ahead anyway, and that hardly happens while a take is made. In four takes on the Pixel (v0.1.53) that was
  154 to 166 s of 239 to 309, and 116 of 305 for a video of 60 s: 4 or 13 s for a thumbnail. In desktop Chrome with something moving in every frame it's 1.1 s against 0.06, and the files are the same byte for byte.
- **Every decoded frame is copied at full size on Android** (Mediabunny's way round a Chromium bug). Copying at the clip's size saved a quarter to a third in desktop Chrome; on the Pixel it may
  be only seconds. Wait for the report's `seconds:` line, and only do it if "decoding" is large. Code pretending to be Android in the tests runs that path.
- **`breathe` uses MessageChannel**, not setTimeout, which is slowed right down when the app is in the background.
- **Face sharpness is measured separately**: a blurred person in front of a crisp wall used to win. Frames scoring under
  72% of the best are dropped, which removes empty scenes after people leave.
- **Recordings are never thrown away**: they go to the gallery before any work starts, and their take stays even if nothing
  could be made. Videos chosen or shared in are in the gallery already, so one that fails at the first try is removed. One that was on the home
  screen already stays: a video shared from a chat may be nowhere else.
- **One full-size picture open at a time**: at 4K each is 33 MB, so best shots are kept as JPEGs. After a memory crash the
  take is marked `light` and made smaller.
- **Faces and pets count by how long they're in view**, so one stray face can't push every other frame out.
- **`slowPlan` must always move on**: up to v0.1.11 a gap of a few dropped frames held it on one frame until the page ran out
  of memory, shown as "too much for your phone". `tools/test_slow.mjs` covers it. Suspect a loop before the phone's memory.
- **Slow motion only shows real frames** at 50 fps and up. Below that `between.js` makes the missing ones. It goes by
  each frame's own time (`slowPlan`), because phones change frame rate with the light.
- **A made frame that would be torn isn't used**: too many squares of doubt and the real frame stays longer, as before (blended if almost nothing moved).
  With every second frame taken out of 11 videos and made again: 35 dB on average against 26 for the nearest real frame and 28 for a blend, 29, 18 and 21 where
  most moved. A juggled ball at 12 fps mostly fails and falls back.
- **`between.js` has its own WebGL2 context**, closed after the clip. Without WebGL2, or if anything fails, slow motion is as before. It also stops as
  soon as it looks like taking over 20 s (`patience`, `tooLong`), a guess: 3 to 5 s a frame without a GPU, not yet timed on a phone. The report's `in-between frames` says.
- **Dismissing a question never deletes anything**: `confirm` gives null then, and only a tapped button counts.
- **`seconds:` in the report**: "decoding" is waiting for frames, with the shrinking of each; "drawing" is what's left of making a clip's frames, though
  the GPU may only do it later, as part of "encoding"; "encoding" is waiting for the encoder. Other work overlaps, so a wait isn't all the time a chip was busy.
- **The reverse clip is cut into pieces at key frames** (`pieceFrom`), as each piece is decoded from the key frame before it: it decoded every frame
  about 2.5 times over, now 1.8. It holds 13 frames at a time, as many as fit in what a boomerang holds, or 10 (2.1 times over) if there is none
  or the video is under 2 s. `tools/test_reverse.mjs` covers it.
- **Looked for wasted work in Dec 2026 and found little else**: each clip decodes its own stretch, since keeping frames for the next one costs too much memory,
  and photos are decoded again at full size. Best left until a report from the phone says what's slow.
- **Each job fails alone**: one clip that can't be made doesn't lose the rest.
- **`Work.kt` only keeps the app alive.** The making happens in the page, which belongs to `Studio`. `Page` hides from the WebView that it's off screen
  while it's busy, or its timers slow to a crawl. The service can only start while the app is on screen, so the page calls `working('')` only when nothing is queued.
- **Swiping the app away doesn't end the work** (`leave` and `attach` in `Studio.kt`; `stopWithTask` is false). Android spares a swiped app that has a foreground service, so
  everything waiting has to keep that same one going. The next screen gets the page as it is, also when Android itself recreates the screen. With nothing being made the page goes with the screen, as before.
- **A take that hangs can still be ended**: *Stop*, in the page or the notification, first lets the page end it by itself, so what's finished is kept and the next take goes on. If the same work is still there after
  40 s, or a page has said nothing for 10 minutes when the app is swiped away or opened again (`stuck`; just brought back, it gets a minute more), `drop` ends the page's process. All WebViews share one process, so a new page made beside one that hangs would hang too: hence
  `dying` and `gone`. What waited in line then says *Not finished*. `alive` in `engine.js` says something once a minute, as one clip of a long video can take that long. `ci/try.sh` hangs a page for real (`testHang`).
- **Edit opens the copy in the gallery**, and makes one if there's none (`edit` in `Studio.kt`). Google Photos refuses anything from the app's own files, photos and clips alike ("Video editing is not
  supported for the specified video file"): tried on the emulator in Dec 2026 with five files both ways. `ci/try.sh` opens a clip in its editor. The original of a video that was chosen or shared has no copy of ours there, so that's asked about first.
- **A page without a screen gets a display of its own** (`OwnDisplay`): once it has been in a window and isn't any more, Chromium calls it hidden whatever `Page` says. It's a `Presentation`
  on a private virtual display, which needs no permission, as big as the last screen. It has no surface: Android then sees a display that's off, just like a locked phone's, and nothing is drawn. If it can't be made, the page goes on slowly without.
- **The WebView's context is a `MutableContextWrapper`**: the screen, or the app when there's none, or the closed screen stays in memory. Take the page out of its window first and change the context after, as the WebView signs off from whatever it signed up with.
- **Work that ends with no screen gets one more second** (`keepGoing`), for the page's last writes and the notification. Then the page goes, and the service last: from then on Android may end the app. So in `app.js` `working('')` comes after everything else.
- **Which take was too much is written down** (`crashed`), as with no screen there's no new page to tell, unless videos are still being copied in. The rest of the queue stays *Not finished*, as after any crash.
- **Nano can't run off screen**: Android blocks it, service or not. Such a take is marked `later`, and `askLater` asks when
  the app is next on screen. It only reorders the best shots then; nothing is deleted, as some may have been saved.
- **Nano is optional everywhere**: 30 s limit, and any odd reply is ignored in favour of our own scoring. A label's answer never comes from the next label's line: an empty `BAD:` above `TITLE: 3 cats` used to drop photo 3.
- **Making pauses while the two-lens camera is open** (`pauseMaking`, `rest`): both need the video hardware, and on the emulator
  filming fell from 24 to 3 fps and the app stopped responding for 6 s and was killed when they ran together. A recording cut off like that can't be read, so it's lost.
- Boomerang frames are all held in memory, so they stay at about 720p.

## Known limits
- Closed in the moment between a recording reaching the gallery and its copy in `files/camera` being deleted, the app asks about that
  recording again although its take exists. Nothing is lost.
- Slow motion of something small and very fast (a kicked ball) can still be choppy on 30 fps video, or have a ragged edge. Filming at 60 fixes it.
- A caption or logo burnt into a shared video can flicker in slow motion while the camera pans.
- Only the original has its full sound; highlights keep theirs, the other clips are silent.
- Crops of things and animals have had little testing. Some wheels seen squarely from the side still count as faces.
- Highlights can still show the owner's own feet when they're sharp, as they count as a person moving.
- Making a take took 239-309 s on the Pixel in v0.1.53 for 5 to 60 s of 4K with two lenses. 38 to 65% was waiting to write pictures (see `toDataURL`); of the rest, finding and checking faces is the most, up to 74 s, then reading
  frames. The report's `seconds:` line says. A job's parts are in
  brackets after it, with how often each happened. Our own JavaScript is about 1%.

## Testing
Needs Python with Playwright, and Chrome (set `CHROME` if it isn't `/usr/bin/google-chrome`).

    python3 tools/test_engine.py video.mp4 out/engine [wide.mp4]  # writes every item, prints timings and scores
    python3 tools/test_ui.py video.mp4 out/ui [dark]       # screenshots of each screen, to look at: it checks nothing
    python3 tools/test_app.py [out]                        # what could lose a recording, settings, saving, and things that happen at once
    python3 tools/test_sound.py                            # every song: clicks, loudness, wrong notes, and whether they differ
    python3 tools/test_button.py [out]                     # the Record button: tap, hold, swipe
    python3 tools/test_home.py [out]                       # ticking takes and deleting them
    python3 tools/test_space.py [out]                      # Free up space, with a pretend gallery
    python3 tools/test_between.py [out]                    # the made slow motion frames, on drawn pictures
    python3 tools/test_film.py [out]                       # Highlights of a drawn video that shows its own time: what's seen and heard, and when
    python3 tools/test_names.py [out]                      # names and favourites
    python3 tools/test_look.py [out]                       # looking through a take: two fingers, ticking, the original's frames, photos while it's made
    python3 tools/test_trim.py video.mp4 [out]             # the trim screen, with pretend making
    python3 tools/test_part.py video.mp4 out/part          # a real take of only a part: nothing from outside it (needs ffmpeg)
    python3 tools/test_more.py [out]                       # more clips for a finished take, with a pretend engine
    python3 tools/test_pins.py [out]                       # pinning moments, with a pretend engine; then really makes them of a drawn video that shows its own time
    python3 tools/test_moment.py video.mp4 [out]           # finds the frames of such clips in the video again
    tools/draw_camera.sh out/camera [picture.png]          # draws the camera's screen folded, unfolded and turned, no phone needed
    node tools/test_slow.mjs; node tools/test_pick.mjs; node tools/test_clips.mjs; node tools/test_reverse.mjs  # quick checks of the rules

The node checks and every test above that needs no video also run before each release (`pages` in `build.yml`). When fixing something in `app.js`, add its case to `test_app.py`
and see it fail without the fix.

Without a GPU the analysis takes 1 to 3 minutes for a 10 s clip; that says nothing about a phone. Look at the pictures,
not just the exit code. Use a clip of 5 s or more, or highlights and fast forward are skipped. Intel's `sample-videos`
repo on GitHub (CC BY 4.0) has clips with faces. Don't commit footage of people here.

## Testing on the phone
Only from a computer with the phone on USB (cloud sessions can't reach it). USB debugging must be on.
- A local build has to carry the installed release's number, or Android refuses it or blocks the next release:
  `GITHUB_RUN_NUMBER=<number in the latest release tag> ./gradlew assembleRelease`, then
  `adb install -r app/build/outputs/apk/release/app-release.apk`. Use the release build; both are signed with the shared key.
- `adb logcat -s SingleTake SingleTakeWeb AndroidRuntime` shows what the engine chose and what failed.
- Two lenses: `adb logcat -s SingleTake` says which plan was used, which were refused and why, the real frame rates, lost
  frames and whether stabilisation was really on. The emulator can only pretend, with `--ez testLenses true` (debug build), or `pretendLenses` to start at the home screen.
- The debug build allows `chrome://inspect` and `run-as`.

## Building and releasing
- Running the workflow by hand on another branch builds and tests it without publishing, and doesn't get in the way of a release.
- The emulator itself sometimes dies halfway (4 of 9 runs on 25 Dec 2026, at different places, with memory to spare; the cause isn't known). `ci/try.sh` then stops at once and says so (`Missing: the emulator`):
  run it again. Runs started by hand don't stop each other, so a few can go side by side.
- Only the last job may write to the repository. Other people's actions are named by commit; look now and then whether a newer one is wanted.
- Every push to `main` builds, runs `ci/try.sh` on an emulator (about 10 to 20 minutes) and **publishes a release** if it
  passes. Put `[skip ci]` in the commit message for changes to notes only.
- The version is the GitHub run number, so each release installs over the last. A local build is always version 1 and
  won't install over a release.
- Claude Code's cloud sessions can build the app: `ANDROID_HOME=/opt/android-sdk ./gradlew assembleDebug`. Regular chat
  can't, so there the Kotlin only compiles on GitHub. Neither can download build artifacts, only job logs, which is why `ci/try.sh` prints its screenshots into the log as `SHOT name base64`.
- The ML Kit GenAI API differs from many examples online: several images need `Content.Builder().image(..).text(..)`.
- `app/debug.keystore` signs releases and is public. Fine for personal use. It can be changed without uninstalling, by
  signing with both keys (`apksigner rotate`, then `sign --lineage … --rotation-min-sdk-version 28`): checked on the APK, not tried on a phone. If the new key is then lost, updates do need an uninstall, which deletes
  the takes. A Play Store release needs a private key.
- From some time in 2027 Android refuses unregistered apps from outside the Play Store, updates included. The README says what to do. Never tell anyone to uninstall to get past it.
- R8 would make the APK 13 MB instead of 23, but nothing tries the release build before it's published, and a broken Nano would look like a phone without it. Not worth it as it is.

## Next, probably
1. Hear how it does on the Pixel: speed, picks, whether Nano's titles and choices are any good.
2. Fix whatever that turns up from the untested list above.
3. The wide views on the phone: how they look with people, and how much longer a take takes.
4. How much faster a take is now that pictures don't wait (1.6 to 2.9 times, if all of that wait is gone), and then the faces.
