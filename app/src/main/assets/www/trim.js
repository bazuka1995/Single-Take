// The screen for picking the part of a video to use. Nothing is cut: it only gives two times, on the video's own clock.
import * as MB from './lib/mediabunny.min.mjs';
import { open } from './engine.js';
const $ = id => document.getElementById(id);

/** The shortest part, in seconds. A take needs 0.8. Videos up to twice as long aren't worth trimming. */
const SHORTEST = 1;
export const canCut = seconds => seconds >= 2 * SHORTEST;
/** 0:07.3 */
export const clock = s => { const n = Math.round(s * 10); return `${Math.floor(n / 600)}:${(n % 600 / 10).toFixed(1).padStart(4, '0')}`; };
export const spoken = s => { const n = Math.round(s * 10), m = Math.floor(n / 600), r = n % 600 / 10; return `${m ? `${m} minute${m === 1 ? '' : 's'} ` : ''}${r} second${r === 1 ? '' : 's'}`; };

/** What's on the screen: the video's `start` and `long`, and the part from `a` to `b`, all in seconds. `a` and `b` count from the start. */
let now = null;
const video = $('cutVideo'), ends = { a: $('cutFrom'), b: $('cutTo') };

/** Shows this video, with `part` chosen if there is one. `use` gets the part, or null for all of it. Gives false if it can't be shown here. */
export async function openTrim(src, part, use) {
  closeTrim(); const me = now = { url: null }, still = () => now === me;
  $('cutAll').onclick = () => use(null); $('cutLength').textContent = 'Opening your video'; $('cutHint').textContent = '';
  try {
    const blob = await (await fetch(src)).blob(); if (!still()) return true;
    const file = await open(blob); if (!still()) return true;
    if (!canCut(file.duration)) return false;
    await new Promise((ok, no) => { video.onloadeddata = ok; video.onerror = () => no(video.error); setTimeout(() => no(new Error('slow')), 20000); video.src = me.url = URL.createObjectURL(blob); });
    if (!still()) return true;
    if (!video.videoWidth) return false; // Only its sound can be played here.
    Object.assign(me, { start: file.start, long: file.duration, a: 0, b: file.duration });
    if (part && part.to - part.from >= SHORTEST) { me.a = Math.max(0, Math.min(part.from - me.start, me.long - SHORTEST)); me.b = Math.min(me.long, Math.max(part.to - me.start, me.a + SHORTEST)); }
    // Chosen right to both ends, it's all of it.
    $('cutUse').onclick = () => use(me.a < 0.05 && me.b > me.long - 0.05 ? null : { from: me.start + me.a, to: me.start + me.b });
    for (const e of Object.values(ends)) { e.max = me.long; e.disabled = false; }
    $('range').classList.add('on'); $('cutUse').disabled = $('cutPlay').disabled = false; draw(); look(me.a);
    strip(file, still).catch(e => console.warn('strip', e));
    return true;
  } catch (e) { console.warn('trim', e?.message || e); return !still(); }
}
export function closeTrim() {
  const { url } = now || {}; now = null; wanted = null;
  video.onloadeddata = video.onerror = null; video.pause(); video.removeAttribute('src'); video.load(); if (url) URL.revokeObjectURL(url);
  $('frames').replaceChildren(); $('range').classList.remove('on');
  for (const e of [...Object.values(ends), $('cutUse'), $('cutPlay')]) e.disabled = true;
}
/** The same row of frames for another place. */
export async function reel(src, box, still) { const file = await open(await (await fetch(src)).blob()); if (still()) await strip(file, still, box); }
/** A few frames along the video. */
export async function strip(file, still, box = $('frames')) {
  const n = 8, all = Array.from({ length: n }, () => document.createElement('canvas')); box.replaceChildren(...all);
  await pictures(file, still, all, all.map((_, i) => file.start + (i + 0.5) * file.duration / n));
}
/** Draws the frame of each of these times on its own small canvas, each as soon as it's there. */
export async function pictures(file, still, all, times) {
  const h = 128, w = Math.round(Math.min(256, h * file.width / file.height)); let i = 0; for (const c of all) { c.width = w; c.height = h; }
  for await (const got of new MB.CanvasSink(file.video, { width: w, height: h, fit: 'cover', poolSize: 1 }).canvasesAtTimestamps(times)) {
    if (!still()) return;
    if (got) all[i].getContext('2d').drawImage(got.canvas, 0, 0); i++;
  }
}
/**
 * Moves a video along with a finger anywhere on `line`, a row of its frames, or with the slider in it, for a keyboard and TalkBack. `go` plays it and `tell` hears each time
 * what's shown may have changed. `mark` may give a moment to go to instead when a finger comes down this close to it, or Infinity. Gives `at`, the moment shown, and `look`, which goes to one and stands still there.
 */
export function scrubber(v, line, button, go, tell = () => {}, mark = () => Infinity) {
  const slider = line.querySelector('input'), long = () => v.duration || 1;
  // Seeking again before the last one is done would never show anything.
  let wanted = null, held = false, down = null; const at = () => wanted ?? v.currentTime;
  const draw = () => { const s = at(); line.style.setProperty('--at', Math.min(1, s / long()) * 100 + '%'); slider.max = long(); slider.value = s; slider.setAttribute('aria-valuetext', `${s.toFixed(1)} seconds`); tell(s); };
  const look = s => { if (!v.duration) return; v.pause(); wanted = Math.max(0, Math.min(s, long() - 0.03)); if (!v.seeking) v.currentTime = wanted; draw(); };
  v.addEventListener('seeked', () => { if (wanted !== null && Math.abs(v.currentTime - wanted) > 0.02) { const s = wanted; wanted = null; v.currentTime = s; } else wanted = null; draw(); });
  const run = () => { if (!line.isConnected) return; draw(); if (!v.paused) requestAnimationFrame(run); };
  v.onplay = () => { button.classList.add('on'); button.setAttribute('aria-label', 'Pause'); run(); };
  v.onpause = () => { button.classList.remove('on'); button.setAttribute('aria-label', 'Play'); };
  button.onclick = () => v.paused ? go(v) : v.pause();
  const to = e => {
    const r = line.getBoundingClientRect(), s = (e.clientX - r.left) / r.width * long();
    // On a mark it stays there until the finger has really moved.
    if (e.type === 'pointerdown') { const m = mark(s, 12 / r.width * long()); if (Number.isFinite(m)) { down = e.clientX; return look(m); } down = null; }
    if (down !== null && Math.abs(e.clientX - down) < 8) return; down = null; look(s);
  };
  slider.addEventListener('touchstart', e => e.preventDefault(), { passive: false }); slider.onmousedown = e => { e.preventDefault(); slider.focus(); }; slider.oninput = () => look(+slider.value);
  slider.onpointerdown = e => { if (!e.isPrimary) return; held = true; slider.setPointerCapture(e.pointerId); to(e); }; slider.onpointermove = e => { if (held) to(e); }; slider.onpointerup = slider.onpointercancel = () => { held = false; };
  v.onloadeddata = draw; draw(); return { at, look };
}
function draw() {
  const { a, b, long } = now, s = $('track').style;
  s.setProperty('--a', a / long * 100 + '%'); s.setProperty('--b', b / long * 100 + '%');
  for (const k in ends) { ends[k].value = now[k]; ends[k].setAttribute('aria-valuetext', spoken(now[k])); }
  $('cutLength').innerHTML = `<b>${(b - a).toFixed(1)} s</b> ${clock(a)} to ${clock(b)}`;
  $('cutHint').textContent = long >= 5 && b - a < 5 ? 'Highlights and fast forward need at least 5 seconds.' : 'Your original video stays as it is.';
}
/** The time still to be shown. Seeking again before the last one is done would never show anything. */
let wanted = null;
function look(s) { if (video.seeking) wanted = s; else { wanted = null; video.currentTime = now.start + s; } $('track').style.setProperty('--at', s / now.long * 100 + '%'); }
video.onseeked = () => { if (now && wanted !== null) look(wanted); };
/** Moves one end, no closer to the other than the shortest part, and shows the picture there. */
function move(k, s) {
  video.pause(); now[k] = k === 'a' ? Math.max(0, Math.min(s, now.b - SHORTEST)) : Math.min(now.long, Math.max(s, now.a + SHORTEST));
  draw(); look(k === 'a' ? now.a : Math.max(now.a, now.b - 0.05));
}
// These are ordinary sliders for a keyboard and TalkBack. A finger moves them here instead, as the browser's own way jumps to the finger when it's put down.
for (const [k, e] of Object.entries(ends)) {
  let held = null; const at = x => { const t = $('track').getBoundingClientRect(); return (x - t.left) / t.width * now.long; };
  e.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  e.onmousedown = ev => { ev.preventDefault(); e.focus(); };
  e.onpointerdown = ev => { if (!now || !ev.isPrimary || ev.button) return; held = now[k] - at(ev.clientX); e.setPointerCapture(ev.pointerId); };
  e.onpointermove = ev => { if (now && held !== null && ev.isPrimary) move(k, at(ev.clientX) + held); };
  e.onpointerup = e.onpointercancel = e.onlostpointercapture = () => { held = null; };
  // Its steps don't quite reach the end.
  e.oninput = () => { if (now) move(k, +e.value > now.long - 0.1 ? now.long : +e.value); };
}
// A finger anywhere else on the strip shows that moment and moves neither end. Playing goes on from there.
{
  let on = false; const to = e => { const r = $('track').getBoundingClientRect(); video.pause(); look(Math.max(0, Math.min(now.long - 0.05, (e.clientX - r.left) / r.width * now.long))); };
  $('track').onpointerdown = e => { if (!now || $('cutUse').disabled || !e.isPrimary || e.button || e.target.closest('input')) return; on = true; $('track').setPointerCapture(e.pointerId); to(e); };
  $('track').onpointermove = e => { if (on && now && e.isPrimary) to(e); };
  $('track').onpointerup = $('track').onpointercancel = () => { on = false; };
}
$('cutPlay').onclick = () => {
  if (!video.paused) return video.pause();
  const at = video.currentTime - now.start; if (at < now.a - 0.05 || at > now.b - 0.1) video.currentTime = now.start + now.a;
  video.play().catch(() => {});
};
video.onplay = () => { $('cutPlay').classList.add('on'); $('cutPlay').setAttribute('aria-label', 'Pause'); follow(); };
video.onpause = () => { $('cutPlay').classList.remove('on'); $('cutPlay').setAttribute('aria-label', 'Play this part'); };
/** Moves the line along while it plays, and stops at the end of the part. */
function follow() {
  if (!now || video.paused) return;
  const at = video.currentTime - now.start; $('track').style.setProperty('--at', Math.max(0, Math.min(1, at / now.long)) * 100 + '%');
  at >= now.b && !video.seeking ? video.pause() : requestAnimationFrame(follow);
}
closeTrim();
