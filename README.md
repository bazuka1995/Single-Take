# Single Take
An app that mimics the output of Samsung Camera's single take mode. Give it one video and it makes a whole set of photos and clips. Everything runs on the phone, and the app has no internet access.

**Install:** download [SingleTake.apk](https://github.com/bazuka1995/Single-Take/releases/latest/download/SingleTake.apk) on the phone and open it. Newer builds install over the top.

From some time in 2027 Android will refuse apps, and updates, that come from outside the Play Store and aren't registered with Google. When it does, don't uninstall Single Take, as that deletes its takes. Switch on the "advanced flow" for installing apps in the phone's developer options instead: it takes a restart and a day's wait, once.

## Getting a video in
- **Record** opens the phone's own camera. On phones that can film with two rear lenses at once, it opens a camera that uses the normal and the wide-angle lens together. Both videos go to the gallery. The switch above the shutter chooses one lens or both. The ring round the shutter has a piece for each second and fills up as you film. At the top right, *4K 30* switches to *HD 60*, which gives the best slow motion, and the button beside it steadies the normal lens. *Fit* and *Fill* only change how the picture is shown, not what's recorded. A volume button starts and stops filming too. If it gets good at the last moment, *+5 s* beside *Stop* films five seconds longer; tap it again for more, up to 60 in all. While you film, messages and calls make no sound.
- **Hold Record and swipe up** for the phone's own camera instead, or tap *Phone* inside.
- **From the phone's home screen**: hold the app's icon and tap *Record*, or drag it out to keep it as a button of its own. It opens the same camera.
- **Choose video** picks one you already have.
- **Share** one or more videos to Single Take from Google Photos or any other app.
- **Trim first**: when you choose or share one video, drag the two handles to pick the part you want and tap *Use this part*, or tap *Use all of it*. Your original video in the gallery isn't changed, and the app keeps its copy whole too. Go back and the video waits on the home screen as *Not finished*, where you can still pick a part. Several videos at once, or one that arrives while a take is being made, are used whole.

## What comes out
- **Best shots** (up to 5): sharp, well exposed frames that differ from each other. With people in view it looks first for smiles, faces turned to the camera and open eyes. Pets count as much as people, and a shot with both does best. The top pick gets a crown.
- **Wide view**: one or two of the best moments as the wide-angle lens saw them, for a recording made with both lenses.
- **Smart crop** around faces, people, an animal or a thing.
- **Looks**: black and white, and film.
- **Collage** of the best shots.
- **Highlights**: the busiest moments and best shots cut together on the beat, with their sound and music (videos of 5 seconds or more, and only if something happens in them). The app makes the music itself, so it's free to share. There are five songs for each mood, and they take turns. Filmed with both lenses, it also cuts between the wide view and the normal one.
- **Boomerang**, **reverse**, and **slow motion** around the peak of the action. At 30 fps the app makes the missing frames itself; 60 fps video still gives the best slow motion.
- **Fast forward** (5 seconds or more): the whole video at 3× or more, slowing down for the best moment when there is someone in it.
- **When little happens** in a video of 5 seconds or more, you only get a photo or two and the fast forward, or a few more if you looked around. A setting turns that off.
- **Your picks**: open the original video, stop where you like and tap *Photo* to keep it, or *Slow motion* or *Boomerang* for a clip around that moment. Did someone blink? *Other frames* beside a best shot opens the original at that very moment, so you can step to a better one. Takes made before v0.1.53 don't have that button.
- **Pin moments**: open the original video and tap *Pin moments*. Play it or drag along its frames, and tap *Pin* at each moment you like, up to eight. Then choose what to make of them: a photo of each, highlights of just those moments, slow motion or a boomerang. Everything the take already has stays, and so do your pins, so you can come back for more: only what isn't there yet is made, and a new film of all of them.
- **Learns what you like**: when you make something of your pins, the app remembers what kind of moments they were, such as smiles, pets or movement. New takes then lean a little towards those. It only keeps a few numbers, on your phone. The settings show from how many moments it learned, with a switch and a *Forget* button. Takes from before this was added can't teach it anything, unless you make them again.
- **Other versions of the highlights**: tap *Make another version* under them for calm, playful, bright or lively music, or none, and a shorter or longer cut. The same mood again gives a different song. The first version stays until you delete it. Takes made before this was possible have their video looked at again first, which takes longer.

The button at the top of the home screen opens the settings: what to make, music, and whether recordings stop after 15, 30 or 60 seconds. The longer it is, the longer a take takes and the more room it needs: 60 seconds of 4K with both lenses takes about 1.3 GB, copies in the gallery included, and needs about 2.2 GB free to start. If the phone gets too hot while filming, the recording stops early and is kept. *Edit* opens a photo or clip in an editing app. On the home screen, a long press on a take ticks it: tap others to add them, or *Select all*, then *Delete*. In a take, *Select* or a long press picks several items to share, save or delete.

Tap a take's title to give it a name of your own; empty it to go back to the automatic one. The star beside it makes the take a favourite, which stays at the top of the home screen.

Takes stay grouped in the app. *Save* and *Save all* copy items to the gallery, under "Single Take". Recordings go there by themselves as soon as they're made. If you've since deleted some from your gallery, tap *Save all* again (it says *All saved* by then): the app checks which ones have gone and offers to save those again. Copies you moved to another folder count as still there. If nothing has gone, it offers a second copy.

**Free up space** in the settings removes the app's own copies of recordings that are still in the gallery. It checks first, and asks. Photos and clips stay, but those takes can no longer show the original, keep frames from it, or make more clips or other versions of the highlights. Videos you chose or shared in stay, unless you saved them to the gallery from here.

You can leave the app, swipe it away or lock the phone while it works: a notification shows how far it is, and tells you when it's ready, with the top pick in it. *Stop* in the notification ends it. Gemini Nano only works with the app on screen, so it makes its choice when you come back. If something goes wrong, *Share test report* in the settings sends the technical details, without your pictures or their names. If the phone is switched off or runs out of memory first, the take is marked *Not finished*: open it and tap *Try again*, or choose a part of the video first.

## Gemini Nano
On phones where AICore offers the ML Kit Prompt API (such as Pixel 9 and newer), Gemini Nano looks at the finalists, chooses the top pick, drops weak ones and names the take. Without it the app's own scoring decides. The top pick says when Nano chose it, or why it couldn't.

## Looking through a take
The buttons above the strip (*Photos*, *Looks*, *Clips*, *Kept*, *Original*) go to the first item of a kind. While you're selecting, they tick all of that kind. While you choose, a tap on the big picture ticks it too. Spread two fingers on a photo, or tap it twice, for a closer look. Turn the phone sideways to see a wide picture bigger; unfolded, an upright one has the rest beside it. The original has a row of its frames under it: drag along it to find a moment, and it stays there if you look at something else in between. While a take is being made you can already tap its finished photos to see them. *Try again* on a take that isn't finished makes its photos and clips again, but keeps the frames and clips you picked yourself.

## How it's built
- `app/src/main/java`: the Android side. Bringing videos in, saving, sharing, Gemini Nano.
- `app/src/main/assets/www/engine.js`: finds the moments and makes the photos and clips. `app.js` is the screens.
- [Human](https://github.com/vladmandic/human) (MIT) finds faces and expressions, and [NanoDet-Plus](https://github.com/RangiLyu/nanodet) (Apache 2.0) finds people, animals and things (`detect.js`). [Mediabunny](https://mediabunny.dev) (MPL 2.0) reads and writes video. `app/src/main/assets/www/lib/NOTICE.txt` lists everything that comes from others.
- Every push to `main` builds the app, tries its screens in Chrome (`tools`), runs it on an emulator with a real video (`ci/try.sh`), and publishes a release if that works.
- `app/debug.keystore` is a shared debug key, kept here so every build can update the last. It isn't a secret and isn't fit for a Play Store release.
