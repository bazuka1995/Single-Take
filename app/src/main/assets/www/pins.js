// The screen for pinning moments of a take's original video. It makes nothing: it says which moments, and what to make of them.
import { open, FILM } from './engine.js';
import { clock, spoken, strip, pictures, scrubber } from './trim.js';
const $ = id => document.getElementById(id);

/** The most pins, and how far apart they are at least, in seconds. */
const MOST = 8;
export const APART = 0.3;
/** How close to a pin counts as being on it. */
const ON = 0.15;
const KINDS = [['photo', 'Photos'], ['highlight', 'Highlights'], ['slow', 'Slow motion'], ['boomerang', 'Boomerang']];
/** What to make, as chosen the last time. */
const chosen = new Set((() => { try { const a = JSON.parse(localStorage.pinKinds); if (Array.isArray(a)) return a.filter(k => KINDS.some(([n]) => n === k)); } catch {} return ['photo', 'highlight']; })());

/** What's on the screen: the `pins` in order, on the video's own clock, which is also `currentTime`, and what the app gave. */
let now = null;
const video = $('pinVideo'), line = $('pinLine'), { at, look } = scrubber(video, line, $('pinPlay'), v => v.play().catch(() => {}), () => now && draw(),
  // A tap on a pin's mark goes to the pin itself: in a long video a finger is wider than a second.
  (s, near) => now?.pins.reduce((a, p) => Math.abs(p - s) < Math.min(near, Math.abs(a - s)) ? p : a, Infinity));
const short = () => video.duration < FILM, kinds = () => KINDS.map(([k]) => k).filter(k => chosen.has(k) && !(k === 'highlight' && short()));
/** A pin at the very end is on the last frame that can be gone to. */
const last = p => +Math.min(p, video.duration - 0.03).toFixed(6);
/** The pin that's shown, if any. */
const here = () => now.pins.find(p => Math.abs(p - at()) <= ON);

video.addEventListener('loadedmetadata', () => $('pins').classList.toggle('upright', video.videoHeight > video.videoWidth));
/**
 * Shows this video at the moment `time`. `pins` are there already, `still` is its small picture and `busy` whether something else needs the video hardware: then its frames aren't read.
 * `keep` gets the pins after each change, `make` the pins and kinds, and `say` a message. Gives false if it can't be shown here.
 */
export async function openPins(src, { pins = [], time = 0, still, busy = false, keep, make, say }) {
  closePins(); const me = now = { pins: [...pins].sort((a, b) => a - b), time, url: null, step: 1 / 30, keep, say }, same = () => now === me;
  $('pinFrames').style.backgroundImage = still ? `url(${still})` : ''; if (still) video.poster = still; list(); draw();
  try {
    const blob = await (await fetch(src)).blob(); if (!same()) return true;
    await new Promise((ok, no) => { video.addEventListener('loadeddata', ok, { once: true }); video.onerror = () => no(video.error); setTimeout(() => no(new Error('slow')), 20000); video.src = me.url = URL.createObjectURL(blob); });
    if (!same()) return true;
    if (!video.videoWidth) return false; // Only its sound can be played here.
    me.pins = me.pins.map(last); me.ready = true;
    for (const b of ['pinPlay', 'pinPrev', 'pinNext', 'pin', 'pinAt']) $(b).disabled = false;
    $('pinGo').onclick = () => make([...me.pins], kinds()); list(); look(time);
    if (!busy) open(blob).then(async file => { me.step = 1 / Math.min(60, Math.max(10, file.fps)); if (!same()) return; await strip(file, same, $('pinFrames')); await old(file, me); }).catch(e => console.warn('pins', e));
    return true;
  } catch (e) { console.warn('pins', e?.message || e); return !same(); }
}
/** The small pictures of the pins that were there before. */
async function old(file, me) {
  const left = me.pins.map((p, i) => [p, $('pinned').children[i]?.querySelector('canvas')]).filter(([, c]) => c && !c.dataset.on);
  await pictures(file, () => now === me, left.map(([, c]) => c), left.map(([p]) => p + 0.001));
}
/** The moment shown, or the one it opens at while there's no video yet. */
export const pinTime = () => now?.ready ? at() : now?.time ?? null;
export function closePins() {
  const { url } = now || {}; now = null; video.onerror = null; video.pause(); video.removeAttribute('src'); video.removeAttribute('poster'); video.load(); if (url) URL.revokeObjectURL(url);
  $('pinFrames').replaceChildren(); $('pinned').replaceChildren(); $('marks').replaceChildren(); $('pinSaid').textContent = '';
  for (const b of ['pinPlay', 'pinPrev', 'pinNext', 'pin', 'pinAt', 'pinGo']) $(b).disabled = true;
}
/** What depends on the moment shown. */
function draw() {
  const on = here(), i = now.pins.indexOf(on);
  $('pinClock').textContent = clock(at()); $('pinText').textContent = on == null ? 'Pin' : 'Unpin'; $('pin').classList.toggle('main', on == null); $('pin').classList.toggle('soft', on != null);
  $('pinAt').setAttribute('aria-valuetext', `${at().toFixed(1)} seconds${on == null ? '' : ', pinned'}`);
  [...$('pinned').children].forEach((c, k) => k === i ? c.setAttribute('aria-current', true) : c.removeAttribute('aria-current')); [...$('marks').children].forEach((m, k) => m.classList.toggle('on', k === i));
  const c = $('pinned').children[i]; if (on === now.on) return paint(c, on);
  // Only sideways, or the whole screen could move while the video plays.
  now.on = on; if (c) { const r = c.getBoundingClientRect(), all = $('pinned').getBoundingClientRect(); $('pinned').scrollBy({ left: r.left + r.width / 2 - all.left - all.width / 2 }); } paint(c, on);
}
/** Gives a pin its picture, if it has none yet, from the video that stands at it. */
function paint(c, p) {
  const pic = c?.querySelector('canvas'); if (!pic || pic.dataset.on || !now.ready || video.seeking || video.readyState < 2 || Math.abs(video.currentTime - p) > 0.05) return;
  const k = Math.max(pic.width / video.videoWidth, pic.height / video.videoHeight), w = video.videoWidth * k, h = video.videoHeight * k; pic.getContext('2d').drawImage(video, (pic.width - w) / 2, (pic.height - h) / 2, w, h); pic.dataset.on = 1;
}
/** What depends on the pins and on what to make of them. The pictures that are there are kept. */
function list() {
  const { pins, ready } = now, was = new Map([...$('pinned').children].map(c => [+c.dataset.at, c]));
  const none = document.createElement('p'); none.textContent = ready ? 'Play or drag to a moment you like, then pin it' : 'Opening your video';
  $('pinned').replaceChildren(...pins.length ? pins.map(p => was.get(p) || chip(p)) : [none]);
  $('marks').replaceChildren(...pins.map(p => { const m = document.createElement('i'); m.style.left = p / (video.duration || 1) * 100 + '%'; return m; }));
  $('pinKinds').replaceChildren(...KINDS.map(([k, name]) => {
    const b = document.createElement('button'), no = k === 'highlight' && ready && short(); b.textContent = name; b.disabled = no; b.setAttribute('aria-pressed', chosen.has(k) && !no); if (no) b.setAttribute('aria-describedby', 'pinHint');
    b.onclick = () => { chosen.has(k) ? chosen.delete(k) : chosen.add(k); try { localStorage.pinKinds = JSON.stringify([...chosen]); } catch {} list(); [...$('pinKinds').children].find(b => b.textContent === name).focus({ preventScroll: true }); }; return b;
  }));
  const n = pins.length, make = kinds().length;
  $('pinHint').textContent = [ready && short() && `Highlights need a video of at least ${FILM} seconds.`, make ? 'What this take already has stays.' : 'Choose at least one.'].filter(Boolean).join(' ');
  $('pinGo').disabled = !ready || !n || !make; draw();
}
/** A pinned moment: its small picture and time, which go there, and a button that takes the pin out. */
function chip(p) {
  const c = document.createElement('div'), [go, off] = [0, 0].map(() => document.createElement('button')), pic = document.createElement('canvas'), time = document.createElement('span');
  c.dataset.at = p; pic.width = 96; pic.height = 96; time.textContent = clock(p); go.append(pic, time); go.setAttribute('aria-label', `Go to ${spoken(p)}`); off.className = 'icon'; off.setAttribute('aria-label', `Unpin ${spoken(p)}`);
  off.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'; go.onclick = () => look(p);
  off.onclick = () => { const i = now.pins.indexOf(p); if (!set(now.pins.filter(q => q !== p), `Unpinned ${spoken(p)}`)) return; const next = $('pinned').children[Math.min(i, now.pins.length - 1)]; (now.pins.length ? next.lastChild : $('pin')).focus({ preventScroll: true }); };
  c.append(go, off); return c;
}
/** False if the pins couldn't be kept. Then they're as they were. */
function set(pins, said) {
  if (!now.keep([...pins])) { now.say('That didn’t work. Your phone may be low on space.'); return false; }
  now.pins = pins; $('pinSaid').textContent = said; list(); return true;
}
$('pin').onclick = () => {
  const on = here(), p = last(at()); if (on != null) return set(now.pins.filter(q => q !== on), `Unpinned ${spoken(on)}`);
  if (now.pins.length >= MOST) return now.say(`You can pin ${MOST} moments. Take one out first.`);
  if (now.pins.some(q => Math.abs(q - p) < APART - 1e-6)) return now.say('That’s too close to a moment you’ve pinned');
  set([...now.pins, p].sort((a, b) => a - b), `Pinned ${spoken(p)}`);
};
$('pinPrev').onclick = () => look(at() - now.step); $('pinNext').onclick = () => look(at() + now.step); video.onclick = () => { if (now?.ready) $('pinPlay').onclick(); };
closePins();
