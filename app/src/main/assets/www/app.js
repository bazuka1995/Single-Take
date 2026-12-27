import { makeTake, makeClip, makePins, lengths, readMoments, TUNES, songsOf, stop, pauseMaking, rest, grab, JUDGE_PROMPT, readVerdict, timings } from './engine.js';
import { openTrim, closeTrim, canCut, clock, reel, scrubber } from './trim.js';
import { openPins, closePins, pinTime, APART } from './pins.js';
import { readTaste, learn, tell } from './taste.js';
const $ = id => document.getElementById(id);
const App = window.App;

// ---------- Talking to Android ----------
const calls = new Map(); let callNo = 0;
const ask = (method, ...args) => new Promise(ok => { const id = 'c' + callNo++; calls.set(id, ok); App[method](id, ...args); });
window.fromApp = (event, d) => {
  if (event === 'reply') { calls.get(d.call)?.(d.value); calls.delete(d.call); }
  if (event === 'insets') for (const k of ['top', 'bottom', 'left', 'right', 'keys']) document.documentElement.style.setProperty('--' + k[0], (d[k] || 0) + 'px');
  if (event === 'opening') { opening++; showNow(); }
  if (event === 'say') toast(d.text);
  if (event === 'problem') { if (opening) opening--; showNow(); toast(d.text); }
  if (event === 'video') { if (opening) opening--; handed.add(d.id); add(d); }
  if (event === 'unsure' && !unsure.includes(d.file)) { unsure.push(d.file); askUnsure(); } // A new screen offers them again to a page that may still be asking.
  if (event === 'crashed') crashed(d.id);
  if (event === 'halt') { if (extra?.on) dropExtra(extra.id); else if (job) stopTake(); } // Stop in the notification.
  if (event === 'nanoProgress') showNano(d);
  if (event === 'open') { const t = list().find(t => t.id === d.id); if (t && open?.t.id !== t.id && t.id !== job?.id && !queue.some(q => q.id === t.id)) openTake(t); }
  if (event === 'filming') pauseMaking(d.on);
  if (event === 'hidden') { away = true; const v = playing(); stood = v?.dataset.kind === 'original' && v.paused ? v : null; quiet(); }
  if (event === 'shown') { away = false; if (missed) { missed = false; toast('You’d left the app, so all of your video is used'); } checkNano().then(askLater); if (screen === 'work' && $('seen').hidden) play($('source')); if (screen === 'take' && playing() !== stood) play(playing()); }
};
for (const [k, v] of Object.entries(JSON.parse(App.colours()))) document.documentElement.style.setProperty('--' + k, v);

const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function write(id, name, blob) {
  const size = 3 << 18; // A multiple of 3, so the pieces join up cleanly.
  for (let i = 0; i < blob.size; i += size) if (!App.write(id, name, await base64(blob.slice(i, i + size)), i > 0)) throw new Error('storage');
}
/** The names, stars and pins given since the page opened, by take. Whatever saves or makes a take may hold an older copy of it, so `put` lays these over every one it writes. */
const marks = new Map();
/** The only way to write take.json. False if that failed. */
const put = t => App.writeMeta(t.id, JSON.stringify({ ...t, ...marks.get(t.id) }));
const writeMeta = t => { if (!put(t)) throw new Error('storage'); };
const list = () => JSON.parse(App.list());
/** Adds a line to the test report. Nothing may depend on it. */
const note = line => { try { App.note(line()); } catch (e) { console.warn('note', e); } };
/** Gives a take its `name`, `star`, `pins` or `learnt`, and touches nothing else in it. False if that couldn't be written down. */
function mark(id, change) {
  const t = list().find(t => t.id === id), was = marks.get(id); if (!t) return false;
  marks.set(id, { ...was, ...change });
  if (!put(t)) { marks.set(id, was); return false; }
  if (open?.t.id === id) Object.assign(open.t, change);
  return true;
}
const url = (id, name) => `takes/${id}/${name}`;

let toastTimer;
function toast(t) { $('toast').textContent = t; $('toast').hidePopover?.(); $('toast').showPopover?.(); $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), Math.max(3200, t.length * 60)); }

// ---------- Moving between screens ----------
let screen = 'home', open = null;
/** The ids of the takes ticked on the home screen, or null when not choosing. */
let ticked = null;
const playing = () => open && $('pager').children[open.i]?.querySelector('video');
/** Whether the person has left the app. A take carries on being made, but nothing may start playing. */
let away = false;
/** The original, if it was paused when the person left: they may have stopped it at a moment they want. */
let stood = null;
const play = v => { if (!away) v?.play().catch(() => {}); };
/** Pauses everything. Hiding a video doesn't stop its sound. */
const quiet = () => document.querySelectorAll('video').forEach(v => v.pause());
function show(s) {
  if (s !== 'trim') leaveTrim?.(null);
  if (pinning && s !== 'pins') { pinning = ''; closePins(); }
  if (s !== 'take' && open) { pick(null); open = null; clearPager(); } // Or its video stays in memory, and may start playing.
  screen = s; ticked = null; quiet(); bubble(false); $('version').close(); if (s !== 'home' && s !== 'work') $('opts').close(); // It would hide them.
  for (const k of ['home', 'work', 'trim', 'pins', 'take']) $(k).hidden = k !== s;
  if (s === 'home') drawHome();
  if (s === 'work' && $('seen').hidden) play($('source'));
}
let answer = null;
/** Asks a question. Gives true or false for a button, or null if it was dismissed, which must never do anything final. */
function confirm(text, no, yes) {
  const d = $('ask'), [n, y] = d.querySelectorAll('button');
  answer?.(null);
  d.querySelector('p').textContent = text; n.textContent = no; y.textContent = yes; y.classList.toggle('bad', yes === 'Delete'); n.classList.toggle('warn', no === 'Delete');
  if (!d.open) d.showModal();
  return new Promise(ok => { answer = v => { answer = null; if (d.open && v !== null) d.close(); ok(v); }; });
}
/** Recordings that may not be wanted, asked about one at a time. Those not answered are offered again next time. */
const unsure = [];
async function askUnsure() {
  if (unsure.length > 1) return;
  while (unsure.length) {
    while (answer) await new Promise(r => setTimeout(r, 300));
    const use = await confirm('There’s a recording you haven’t used yet, and it may not be in your gallery. Make a take from it?', 'Delete', 'Make a take');
    if (use !== null) App.recording(unsure[0], use);
    unsure.shift();
  }
}
window.goBack = () => { if (!$('phone').hidden) { bubble(false); return true; } for (const d of [$('ask'), $('naming'), $('opts'), $('version')]) if (d.open) { d.close(); return true; } if (picked) { pick(null); return true; } if (ticked) { tick(null); return true; } if (screen === 'home') return false; if (pinning) leavePins(); else show('home'); return true; };
document.querySelectorAll('[data-back]').forEach(b => b.onclick = window.goBack);

// ---------- Home ----------
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l12 7-12 7z"/></svg>', CROWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18.500h18l1-11-5.500 4L12 4.500 7.500 11.500 2 7.500z"/></svg>', STAR = '<svg class="fav" viewBox="0 0 24 24" role="img" aria-label="Favourite"><path d="M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900-5.200-2.800-5.200 2.800 1-5.900-4.300-4.100 5.900-.8z"/></svg>';
const when = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** What a take is called: the name the person gave it, or else `title`, the automatic one. */
const DAY = 864e5;
/** The heading a take goes under on the home screen. */
function under(t) {
  if (t.star) return 'Favourites';
  const now = new Date(), d = new Date(t.created), days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / DAY);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}
const called = t => t.name || t.title || when(t.created);
function drawHome() {
  const busy = new Set([job?.id, ...queue.map(t => t.id)]), takes = list().filter(t => !busy.has(t.id) && t.items.length).sort((a, b) => !!b.star - !!a.star);
  showNow();
  $('empty').hidden = takes.length > 0 || !!job || opening > 0;
  let last = ''; const several = new Set(takes.map(under)).size > 1;
  // Favourites get one row, or a few of them would push today's takes off the screen.
  const favs = el('div', 'favs'), was = $('takes').querySelector('.favs')?.scrollLeft;
  $('takes').replaceChildren(...takes.flatMap(t => {
    const b = el('button', 'take', `<span class="stack"><img alt="">${t.star ? STAR : ''}</span><b></b><small></small>`);
    const face = t.items.find(i => i.best) || t.items.find(i => i.thumb); if (face) b.querySelector('img').src = url(t.id, face.thumb);
    b.querySelector('b').textContent = called(t);
    b.querySelector('small').textContent = (t.done === false ? 'Not finished' : `${t.items.length} item${t.items.length === 1 ? '' : 's'}`) + (t.name || t.title ? ' · ' + new Date(t.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
    b.dataset.id = t.id;
    hold(b, () => { if (screen !== 'home') return; App.buzz(); toggle(t.id); });
    // Read again, as Free up space may have changed it since this was drawn.
    b.onclick = () => ticked ? toggle(t.id) : openTake(list().find(x => x.id === t.id) || t);
    const h = under(t), it = several && t.star ? favs : b; if (it === favs) favs.append(b);
    if (!several || h === last) return it === favs ? [] : [b];
    last = h; const head = el('h2', 'day'); head.textContent = h; return [head, it];
  }));
  favs.scrollLeft = was || 0;
  // Drawn again while choosing: what's ticked stays ticked, unless it's gone.
  tick(ticked && takes.length ? takes.map(t => t.id).filter(id => ticked.has(id)) : null);
}
const tiles = () => [...$('takes').querySelectorAll('.take')];
/** Ticks exactly these takes, or stops choosing. */
function tick(ids) {
  ticked = ids && new Set(ids); const on = !!ticked, n = ticked?.size;
  $('name').textContent = on ? `${n} selected` : 'Single Take'; $('takes').classList.toggle('picking', on);
  for (const b of ['gear', 'pick', 'record']) $(b).hidden = on;
  for (const b of ['all', 'untick', 'drop']) $(b).hidden = !on;
  $('hint').classList.toggle('away', on); $('drop').disabled = !n; $('all').textContent = on && n === tiles().length ? 'Select none' : 'Select all';
  for (const b of tiles()) on ? b.setAttribute('aria-pressed', ticked.has(b.dataset.id)) : b.removeAttribute('aria-pressed');
}
const toggle = id => tick(ticked?.has(id) ? [...ticked].filter(x => x !== id) : [...ticked || [], id]);
$('all').onclick = () => tick(ticked.size === tiles().length ? [] : tiles().map(b => b.dataset.id));
$('untick').onclick = () => tick(null);
$('drop').onclick = () => { const takes = list().filter(t => ticked.has(t.id)); if (takes.length) removeTakes(takes); };
$('pick').onclick = () => App.pick();
/** Record opens our camera, which films with two lenses. Holding it offers the phone's own camera, a swipe up away. Phones without the lenses only have that one. */
const both = App.hasBoth();
/** Where the finger went down, and whether that press has turned into a hold, so letting go isn't a tap. */
let press = null, held = false, holdTimer = 0;
const hints = () => { try { return +localStorage.hints || 0; } catch { return 9; } }, hinted = n => { try { localStorage.hints = n; } catch {} };
if (both && hints() < 5) { $('hint').hidden = false; hinted(hints() + 1); }
function bubble(on) {
  const b = $('phone'), r = $('record').getBoundingClientRect();
  b.hidden = !on; b.classList.remove('over'); $('hint').style.visibility = on ? 'hidden' : '';
  if (on) { b.style.left = Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, r.left + (r.width - b.offsetWidth) / 2)) + 'px'; b.style.top = r.top - b.offsetHeight - 20 + 'px'; }
}
const offerPhone = () => { if (press === null || held) return; held = true; console.log('Record: held'); bubble(true); App.buzz(); };
function openPhone() { if ($('phone').hidden) return; bubble(false); $('hint').hidden = true; hinted(9); App.record(); }
// A keyboard or TalkBack clicks without a touch, so that's never the end of a hold.
$('record').onclick = e => { const was = held; held = false; if (was && e.detail) return; bubble(false); both ? App.recordBoth() : App.record(); };
$('record').onpointerdown = e => { held = false; if (!both || !e.isPrimary || e.button) return; press = e.clientY; $('record').setPointerCapture(e.pointerId); clearTimeout(holdTimer); holdTimer = setTimeout(offerPhone, 350); };
$('record').onpointermove = e => { if (press === null) return; const up = press - e.clientY; if (up > 24) offerPhone(); if (held) $('phone').classList.toggle('over', up > 44); };
$('record').onpointerup = () => { clearTimeout(holdTimer); press = null; if (held && $('phone').classList.contains('over')) openPhone(); };
$('record').onpointercancel = () => { console.log('Record: touch taken away'); clearTimeout(holdTimer); press = null; held = false; bubble(false); };
$('record').oncontextmenu = e => e.preventDefault();
// Let go without swiping, it stays to be tapped. A tap anywhere else puts it away.
// The browser sometimes drops the click of a tap that soon follows another touch, so lifting the finger is enough. The click itself would land on whatever is behind.
$('phone').onclick = openPhone; $('phone').ontouchend = e => { e.preventDefault(); openPhone(); };
addEventListener('resize', () => bubble(false)); // Folded or turned, the button is elsewhere.
addEventListener('pointerdown', e => { if (!$('phone').hidden && !e.target.closest('#phone')) bubble(false); }, true);
const KINDS = [['', 'Photos', 'Best shots are always made.'], ['wide', 'Wide-angle views', 'From recordings with both lenses'], ['crop', 'Smart crops', 'Closer in on faces, pets and things'], ['filter', 'Looks', 'Black and white and other styles'], ['collage', 'Collage', 'Several shots in one picture'],
  ['', 'Clips'], ['highlight', 'Highlights', 'The best moments, cut together'], ['music', 'Music on highlights'], ['boomerang', 'Boomerang', 'A short moment, back and forth'], ['reverse', 'Reverse', 'The liveliest few seconds, backwards'], ['slow', 'Slow motion'], ['fast', 'Fast forward', 'All of it, slowing down for the best moment'],
  ['', 'When little happens'], ['calm', 'Skip highlights', 'And make fewer photos and clips'],
  ['', 'What you like'], ['learn', 'Learn from what I pin', 'New takes lean a little towards the kind of moments you pin. This stays on your phone.']];
/** The kinds that are switched off. */
const off = new Set((() => { try { return JSON.parse(localStorage.off || '[]'); } catch { return []; } })());
$('kinds').append(...KINDS.flatMap(([k, name, about]) => {
  const p = el('p'); p.textContent = about || '';
  if (!k) { const h = el('h3'); h.textContent = name; return about ? [h, p] : [h]; }
  const l = el('label'), i = el('input'), n = el('span'); n.textContent = name; i.type = 'checkbox'; i.setAttribute('role', 'switch'); i.id = 'k-' + k; i.checked = !off.has(k); i.setAttribute('aria-label', name); if (about) { n.append(p); p.id = 'about-' + k; i.setAttribute('aria-describedby', p.id); } l.append(n, i);
  i.onchange = () => { i.checked ? off.delete(k) : off.add(k); try { localStorage.off = JSON.stringify([...off]); } catch {} follows(); };
  return l;
}));
/** What was learned from the moments the person pinned: see taste.js. */
let taste = readTaste((() => { try { return localStorage.taste; } catch { return ''; } })());
$('kinds').append(el('div', 'learned', '<p id="learned"></p><button id="forget" class="soft">Forget</button>'));
function drawLearned() { $('forget').parentNode.hidden = !taste.n; $('learned').textContent = `Learned from ${taste.n} moment${taste.n === 1 ? '' : 's'}`; }
drawLearned();
$('forget').onclick = () => { taste = readTaste(''); try { localStorage.removeItem('taste'); } catch {} drawLearned(); $('k-learn').focus({ preventScroll: true }); toast('Forgotten'); };
/** The last song used of each mood, so the next film gets another. The first counts as used: up to v0.1.53 it was the only one. */
const sung = (() => { try { return { ...JSON.parse(localStorage.songs) }; } catch { return {}; } })();
/** The next song of a mood, passing over those in `have`, or if that's all of them, those in `same`. */
function nextSong(tune, have = [], same = []) {
  const n = songsOf(tune), last = Number.isInteger(sung[tune]) ? sung[tune] : 0, turn = [...Array(n).keys()].map(i => (Math.abs(last) + 1 + i) % n);
  return turn.find(k => !have.includes(k)) ?? turn.find(k => !same.includes(k)) ?? turn[0];
}
/** Only once a film is there, or one that failed or was stopped would use up a song. */
function used(tune, song) { if (!tune) return; sung[tune] = song; try { localStorage.songs = JSON.stringify(sung); } catch {} }
/** The music means nothing without highlights. */
function follows() { $('k-music').disabled = off.has('highlight'); }
follows();
function drawLengths() {
  $('lengths').replaceChildren(...[15, 30, 60].map(s => { const b = el('button', '', s + ' s'); b.setAttribute('role', 'radio'); b.setAttribute('aria-label', s + ' seconds'); b.setAttribute('aria-checked', App.length() === s); b.onclick = () => { App.setLength(s); drawLengths(); }; return b; }));
}
$('report').onclick = () => App.shareReport();
$('gear').onclick = () => { drawLengths(); if (!freeing) $('freed').textContent = ''; $('opts').showModal(); }; $('optsDone').onclick = () => $('opts').close();
$('now').onclick = () => { const t = !job && extra?.on && list().find(t => t.id === extra.id); t ? openTake(t, Math.max(0, t.items.findIndex(i => i.name === extra.after))) : job && show('work'); };
// The browser only stops at the end of the part the first time.
$('source').ontimeupdate = () => { if (job?.part && $('source').currentTime >= job.part.to) $('source').pause(); };

let nano = 'none';
const NANO_OFFER = $('nanoText').textContent;
/** `getting` is this page's own download; `nanoTimer` waits on one that was already under way when the app opened. */
let getting = false, nanoTimer = 0;
async function checkNano() {
  nano = await ask('nanoStatus'); showNano();
  clearTimeout(nanoTimer);
  if (nano === 'downloading' && !getting) nanoTimer = setTimeout(async () => { await checkNano(); if (nano === 'ready') toast('Gemini Nano is ready'); }, 5000);
}
const size = n => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB';
function showNano(p) {
  const busy = getting || nano === 'downloading', bar = $('nanoBar');
  $('nano').hidden = !busy && nano !== 'download'; $('nanoGet').hidden = busy; bar.hidden = !busy;
  if (!busy) { $('nanoText').textContent = NANO_OFFER; return; }
  // Without a size, or before the first report, the bar just moves.
  if (!p) { if (!bar.hasAttribute('aria-valuenow')) { bar.classList.add('unsure'); $('nanoText').textContent = 'Downloading. You can carry on using the app.'; } return; }
  const part = p.of > 0 ? Math.min(1, p.got / p.of) : 0;
  bar.classList.toggle('unsure', !part); bar.firstElementChild.style.width = part ? part * 100 + '%' : '';
  part ? bar.setAttribute('aria-valuenow', Math.round(part * 100)) : bar.removeAttribute('aria-valuenow');
  $('nanoText').textContent = part ? `Downloading: ${Math.floor(part * 100)}% (${size(p.got)} of ${size(p.of)})` : p.got ? `Downloading: ${size(p.got)} so far` : 'Downloading. You can carry on using the app.';
}
$('nanoGet').onclick = async () => {
  getting = true; clearTimeout(nanoTimer); $('nanoBar').removeAttribute('aria-valuenow'); $('nanoBar').firstElementChild.style.width = ''; showNano();
  const ok = await ask('nanoDownload'); getting = false;
  await checkNano(); toast(ok ? 'Gemini Nano is ready' : "Gemini Nano couldn't download. Try again on Wi-Fi.");
};

// ---------- Making a take ----------
const queue = []; let job = null, opening = 0;
function showNow() {
  $('now').hidden = !job && !opening && !extra?.on; $('now').disabled = !job && !extra?.on;
  if (!job && !extra?.on && opening) { $('nowText').textContent = 'Copying your video'; document.querySelectorAll('.bar i').forEach(i => i.style.width = 0); }
  if (opening) $('empty').hidden = true;
}
/** Longer or bigger than this is worth asking about first. */
const LONG = 180, BIG = 700e6;
/** How much of a video a take is made from. */
const lengthOf = t => t.part ? t.part.to - t.part.from : t.seconds, bytesOf = t => t.seconds ? t.bytes * Math.min(1, lengthOf(t) / t.seconds) : t.bytes;
const tooMuch = t => lengthOf(t) > LONG || bytesOf(t) > BIG;
/** The videos the phone has just brought in and still expects to be made. */
const handed = new Set();
/** Tells the phone nothing is being made of this video for now, or the notification stays. Said for this video first, as it goes on expecting one. */
const letGo = t => { if (handed.delete(t.id)) { App.working(t.id); App.working(job?.id || extra?.id || ''); } };
/** Not while a take is being made, which needs the video hardware too, nor under someone's fingers while they're choosing takes or typing a name. */
const canTrim = () => !away && !job && !extra && !queue.length && !ticked && !$('naming').open;
/** Whether a video came in to be trimmed with nobody there. */
let missed = false;
/** Ends the trim screen, if it's open. Anything that shows another screen calls it with null. */
let leaveTrim = null;
/** Lets the person choose the part to use. Gives true once they have, null if they left, or false if the video can't be shown for it. */
async function trim(t) {
  const how = await new Promise(ok => {
    leaveTrim = ok; show('trim');
    const use = async part => {
      const next = { ...t, part }; if (!part) delete next.part;
      if (tooMuch(next) && !await confirm(`${tooLong(next)} A shorter part works better.`, 'Choose again', 'Make it anyway') || leaveTrim !== ok) return;
      if (part || t.part) { delete t.part; Object.assign(t, next); put(t); } // Now, or it's forgotten if the app closes while this one waits.
      ok(true);
    };
    // Said once it can be seen and not before, or the notification would blink.
    openTrim(url(t.id, t.items.find(i => i.kind === 'original').name), t.part, use).then(shown => { if (!shown) ok(false); else if (leaveTrim === ok) letGo(t); });
  });
  leaveTrim = null; closeTrim(); return how;
}
const tooLong = t => `${lengthOf(t) > LONG ? `${t.part ? 'That part' : 'This video'} is about ${Math.round(lengthOf(t) / 60)} minutes long` : t.part ? 'That part is very big' : 'This is a very big video'}, so it may be slow or too much for your phone.`;
/** Asks before starting on a very long video. */
async function longOk(t, can = canTrim()) {
  letGo(t);
  if (!can) return confirm(`${tooLong(t)} Trimming it first works better: with “Not now” it stays here, and you can trim it later.`, 'Not now', 'Make it anyway');
  const go = await confirm(`${tooLong(t)} Trimming it first works better.`, 'Make it anyway', 'Trim it');
  if (!go) return go === false; // Dismissed is null.
  const how = await trim(t); if (how === false) toast(CANT); return how;
}
const CANT = 'This video can’t be shown for trimming';
/** Whatever has to be asked before a take is made of this video. False or null if it's not to be made now. `one` is as in `add`. */
async function mayMake(t, one) {
  if (away) { missed ||= !!one; return true; }
  if (one && canTrim()) {
    const how = await trim(t); if (how !== false) return how;
    if (one === 'again') { toast(CANT); show('home'); return null; }
    toast(CANT + ', so all of it is used');
  } else if (one) toast(job || extra ? 'Next in line, after this one. All of it is used, as you can’t trim while something is being made.' : ticked ? 'All of your video is used, as you were choosing takes' : 'All of your video is used, as you were typing a name');
  return !tooMuch(t) || longOk(t, screen !== 'trim' && canTrim()); // Still on that screen, it couldn't be shown.
}
/** Trimming and questions about videos come one at a time. */
let turns = Promise.resolve(), inTurn = 0;
/**
 * Adds a take to the line. Only the one the person just brought in may change the screen. `one` means they chose or shared just this video,
 * so they can pick a part of it first; 'again' that they asked to, for one that isn't finished.
 */
async function add({ one, ...t }) {
  if (t.seconds && !canCut(t.seconds)) one = false;
  if (away) missed ||= !!one; // Nobody would answer, nor end what's on the screen, so it doesn't wait for a turn.
  else if (one || tooMuch(t)) {
    if (inTurn || answer) letGo(t);
    const last = turns; let done; turns = new Promise(ok => { done = ok; }); inTurn++;
    await last; while (answer) await new Promise(r => setTimeout(r, 300));
    const go = await mayMake(t, one).catch(e => { console.warn('ask', e); return true; }); inTurn--; done();
    if (!go) {
      // It stays on the home screen, not finished, so nothing is lost.
      t.why ||= UNMADE; put(t); letGo(t);
      if (one === true) toast('Your video is kept here for later');
      if (screen === 'trim') show('home'); else if (screen === 'home') drawHome(); return;
    }
  }
  handed.delete(t.id); queue.push(t); if (job || extra?.on) { if (!$('toast').classList.contains('on')) toast('Next in line, after this one'); if (screen === 'trim') show('home'); if (screen === 'home') drawHome(); } else work(!ticked && !picked && !answer && !leaveTrim && !pinning && !$('naming').open); // Not under someone's fingers while they're choosing, answering or typing.
}
const FULL = 'Your phone is out of space. Try “Free up space” in the settings.';
const CLOSED = 'It was stopped, or the app was closed, before this take was done.', UNMADE = 'You haven’t made this one yet.';
function crashed(id) {
  const t = id && list().find(t => t.id === id);
  if (!t) return;
  // It was only one more clip for it. The take is as it was.
  if (t.done !== false) { t.light = true; put(t); return toast('That clip was too much for your phone. The next one you make for this take will be smaller.'); }
  // Next time, make smaller ones.
  t.light = true; t.why = 'It was too much for your phone. Trying again makes smaller photos and clips.';
  put(t); openTake(t);
}
const cell = (id, it) => { const c = el('button', 'cell', '<img alt="">' + (it.type === 'video' ? PLAY : it.best ? CROWN : '')); if (it.thumb) c.querySelector('img').src = url(id, it.thumb); c.setAttribute('aria-label', it.title); return c; };
function progress(p, text) {
  if (p != null) document.querySelectorAll('.bar i').forEach(i => i.style.width = p * 100 + '%');
  $('step').textContent = text; $('nowText').textContent = text + (queue.length ? ` · ${queue.length} more waiting` : '');
  App.progress(p == null ? -1 : Math.round(p * 100), text);
}
const LATER = 'it only works with the app on screen';
/** Shows Nano some photos (as data URLs). `v` is its verdict, or null with why in `says`. */
async function askNano(photos) {
  let why = '';
  // If it can't take them all, it may manage the best three.
  for (const some of photos.length > 3 ? [photos, photos.slice(0, 3)] : [photos]) {
    // Android only lets Nano run for the app on screen.
    if (away) return { v: null, says: LATER };
    const says = await ask('nanoAsk', some.map(p => p.slice(p.indexOf(',') + 1)).join('|'), JUDGE_PROMPT(some.length)), v = says[0] === '!' ? null : readVerdict(says, some.length);
    console.log('Nano:', says.slice(0, 200));
    if (v) return { v, says: '' };
    why = says[0] === '!' ? says.slice(1) : 'its answer made no sense';
    if (why === LATER || /too long/.test(why)) break;
  }
  return { v: null, says: why };
}
/** The take as it is now: on the screen, or else as it's written down. One that was open when something slow began may be an old copy, if it was closed and opened again. */
const current = id => open?.t.id === id ? open.t : list().find(t => t.id === id);
let asking = '';
/** Takes made while the app was off screen have Nano's choice waiting (`later`). Asks for them once it's back. */
async function askLater() {
  if (asking || away || job || extra?.on || nano !== 'ready') return;
  const t = list().find(t => t.done && t.later), shots = t?.items.filter(i => i.kind === 'best');
  if (!t) return;
  asking = t.id; if (open?.t.id === t.id) showBy();
  let r = { v: null, says: 'the photos couldn’t be opened' };
  try { if (shots.length > 1) r = await askNano(await Promise.all(shots.map(i => small(url(t.id, i.name))))); } catch (e) { console.warn('later', e); }
  // Not under someone's fingers: a new order would restart the clip they're watching, or lose what they've selected or how close they're looking.
  const busy = () => open?.t.id === t.id && (picked || touch || near.k > 1 || open.t.items[open.i]?.type === 'video');
  while (r.v && busy()) await new Promise(r => setTimeout(r, 500));
  asking = '';
  // Things may have been saved or deleted meanwhile, so start from how the take is now.
  const now = current(t.id); let kept = true;
  if (now && r.says !== LATER) {
    now.later = false; now.nanoSays = shots.length > 1 ? r.says : '';
    if (r.v) {
      const seen = open?.t === now ? now.items[open.i] : null, left = now.items.filter(i => i.kind === 'best');
      const place = i => { const n = shots.findIndex(s => s.name === i.name); return n === r.v.best ? -1 : r.v.bad.includes(n) ? 100 + n : n; };
      left.sort((a, b) => place(a) - place(b)).forEach((i, n) => { i.title = n ? 'Best shot' : 'Top pick'; if (n) delete i.best; else i.best = true; });
      now.items = [...left, ...now.items.filter(i => i.kind !== 'best')];
      now.nano = left[0]?.name === shots[r.v.best].name; now.title = now.title || r.v.title;
      if (seen) openTake(now, now.items.indexOf(seen));
    }
    kept = put(now);
    if (open?.t === now) showBy(); else if (screen === 'home') drawHome();
  }
  if (r.says !== LATER && kept) askLater(); // Or the same take would be asked about for ever.
}
/** A photo made small enough for Nano. */
async function small(src) {
  const img = await createImageBitmap(await (await fetch(src)).blob()), k = Math.min(1, 640 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img.close();
  return c.toDataURL('image/jpeg', 0.85);
}
async function work(front) {
  if (job || extra?.on) return;
  if (!queue.length) return makeExtra();
  const t = queue.shift(), { id } = t, original = t.items.find(i => i.kind === 'original'), chosen = t.items.filter(i => i.kind === 'kept'), left = t.items.filter(i => i !== original && !chosen.includes(i));
  // Anything left from an earlier try is made again, but not what the person picked out.
  if (left.length) App.removeFiles(id, left.flatMap(i => [i.name, i.thumb]).join(','));
  job = { ...t, ...marks.get(id), title: '', done: false, why: '', items: [...chosen, original] };
  // One that was here already, not finished, stays.
  const again = left.length > 0 || !!t.why; let n = 0, src = null, ready = 0; const began = Date.now();
  App.working(id); $('arrivals').replaceChildren(); peek(null); $('stop').disabled = false; stop(false); progress(0.01, 'Opening your video'); showNow();
  if (front) show('work');
  try {
    writeMeta(job); await rest();
    const blob = await (await fetch(url(id, original.name))).blob();
    src = URL.createObjectURL(blob); $('source').onloadedmetadata = () => tall($('work'), $('source').videoWidth, $('source').videoHeight); $('source').src = src + (t.part ? `#t=${t.part.from},${t.part.to}` : ''); if (screen === 'work') play($('source'));
    // Nano may still be starting up, or may have arrived since. Don't wait long for it.
    if (nano !== 'ready') await Promise.race([checkNano(), new Promise(r => setTimeout(r, 3000))]);
    if (nano === 'ready') App.nanoWarm();
    let nanoSays = ''; ready = Date.now() - began; const likes = taste.n && !off.has('learn') ? taste : null;
    const r = await makeTake(blob, {
      progress, light: !!t.light, skip: [...off], music: !off.has('music'), song: nextSong, evenCalm: off.has('calm'), taken: t.taken, part: t.part, taste: likes,
      wide: t.wide && { shift: t.wide.shift, get: async () => (await fetch(url(id, t.wide.name))).blob() },
      judge: nano === 'ready' ? async photos => { const r = await askNano(photos); nanoSays = r.says; return r.v; } : null,
      emit: async it => {
        const base = String(++n).padStart(2, '0') + '-' + it.kind, item = { name: base + (it.type === 'photo' ? '.jpg' : '.mp4'), thumb: base + '-t.jpg', kind: it.kind, title: it.title, type: it.type, best: it.best, tune: it.tune, song: it.song, at: it.at };
        try { await write(id, item.name, it.blob); await write(id, item.thumb, it.thumb); } catch (e) { App.removeFiles(id, item.name + ',' + item.thumb); throw e; }
        job.items.splice(-1 - chosen.length, 0, item); writeMeta(job); used(it.tune, it.song);
        const c = cell(id, item); c.onclick = () => it.type === 'photo' ? peek(c, url(id, item.name)) : toast('You can play clips once the take is ready'); $('arrivals').append(c); $('arrivals').scrollLeft = $('arrivals').scrollTop = 1e6;
      },
    });
    if (job.items.length < 2 + chosen.length) throw new Error('nothing');
    // For other versions of the highlights, and for pins. Without it they still work, only slower or without knowing where someone is.
    await write(id, MOMENTS, new Blob([r.moments])).catch(e => console.warn('moments', e));
    Object.assign(job, { title: r.title, nano: r.judged, nanoSays, later: nanoSays === LATER, calm: r.calm, hdr: r.hdr, done: true }); writeMeta(job);
    note(() => `take made in ${Math.round((Date.now() - began) / 1000)} s from ${r.duration.toFixed(1)} s${t.part ? ` of ${t.seconds}` : ''}, ${r.width}x${r.height}, ${Math.round(r.fps)} fps${r.hdr ? ', HDR' : ''}${t.light ? ', lighter' : ''}: ${job.items.map(i => i.tune ? `${i.kind} (${i.tune} ${i.song})` : i.kind).join(' ')}; failed: ${r.failed.join('; ') || 'none'}; Nano ${r.judged ? 'chose' : nanoSays || nano}; ${r.quiet}${likes ? `; leaned on ${likes.n} pinned moments` : ''}`);
    // On a line of its own, as the report cuts long ones short.
    note(() => `seconds: getting ready ${(ready / 1000).toFixed(1)}, ${timings()}`);
    const done = job; job = null;
    App.ended(id, 'Your take is ready', (done.items.find(i => i.best) || done.items[0]).thumb);
    if (r.failed.length) toast("Some items couldn't be made on this phone");
    if (screen === 'work' && !queue.length) openTake(done); else if (!r.failed.length) toast('Your take is ready');
  } catch (e) {
    console.warn('take failed', e?.stack || e); note(() => `take failed after ${Math.round((Date.now() - began) / 1000)} s: ${e?.message || e}; seconds: ${timings()}`);
    const t = job, m = e?.message || ''; job = null;
    const why = m === 'storage' ? FULL : m === 'stopped' ? 'You stopped this one.' : m === 'nothing' ? 'Nothing could be made from that video.' : /^[A-Z].*\.$/.test(m) ? m : 'Something went wrong with that video.';
    // A video that's also in the gallery needn't stay here with nothing to show. A recording always stays, and so does anything named or a favourite.
    const goes = t.items.length < 2 && !t.camera && !t.name && !t.star && !again;
    if (goes) App.remove(id); else { t.why = why; put(t); }
    if (m !== 'stopped') { toast(goes ? why : `${why} Your video is still here.`); App.ended(id, why, ''); }
    if (screen === 'work' && !queue.length) show('home');
  }
  // With another one waiting, it goes straight on: Android won't let the work start again from the background.
  if (!queue.length && !extra) App.working('');
  showNow(); peek(null); $('source').removeAttribute('src'); $('source').load(); if (src) URL.revokeObjectURL(src);
  if (screen === 'home') drawHome();
  work(screen === 'work'); askLater();
}
/** Shows a finished photo in place of the video, or with null, or the same one again, the video. Clips have to wait, as playing one needs the video hardware too. */
function peek(c, src) {
  const on = c?.getAttribute('aria-pressed') === 'true' ? null : c;
  for (const x of $('arrivals').children) x.setAttribute('aria-pressed', x === on);
  $('seen').hidden = !on; $('source').hidden = !!on;
  if (on) { $('source').pause(); $('seen').src = src; } else { $('seen').removeAttribute('src'); if (screen === 'work') play($('source')); }
}
$('stop').onclick = async () => {
  // The take may end before the question is answered, and whatever is being made by then isn't what was asked about.
  const j = job;
  if (await confirm('Stop making this take? What’s finished so far is kept.', 'Carry on', 'Stop') && j && job === j) { stopTake(); App.stopping(); }
};
function stopTake() { $('stop').disabled = true; progress(null, 'Stopping'); stop(); }

// ---------- Looking at a take ----------
/** Under the top pick: who chose it. */
function showBy() {
  const { t, i } = open;
  const who = !t.items[i]?.best ? '' : asking === t.id ? 'Asking Gemini Nano for its favourite' : t.nano ? 'Chosen by Gemini Nano'
    : t.later ? 'Gemini Nano hasn’t looked at these yet' : t.nanoSays ? /ErrorCode|Exception|_/.test(t.nanoSays) ? 'Gemini Nano couldn’t help this time' : 'Gemini Nano didn’t help: ' + t.nanoSays : '';
  if (t.items[i]?.kind === 'original') { $('by').textContent = 'Make from this moment'; return; }
  $('by').textContent = [who, t.items[i]?.best && t.calm ? 'Little happened, so highlights were skipped. The settings can change that' : ''].filter(Boolean).join('. ');
}
const GROUPS = { best: 'Photos', wide: 'Photos', crop: 'Photos', filter: 'Looks', collage: 'Looks', kept: 'Kept', original: 'Original' }, groupOf = it => GROUPS[it.kind] || (it.type === 'video' ? 'Clips' : 'Photos');
/** The kinds of items above the strip. A tap goes to the first of a kind; while choosing, it ticks all of them. */
function drawGroups() {
  const { t, i } = open, box = $('groups'), names = ['Photos', 'Looks', 'Clips', 'Kept', 'Original'].filter(n => t.items.some(it => groupOf(it) === n)), of = n => t.items.filter(it => groupOf(it) === n);
  // Only made again if there's another kind, or focus would be lost.
  if ([...box.children].map(b => b.textContent).join() !== names.join()) box.replaceChildren(...names.map(n => {
    const b = el('button'); b.textContent = n;
    b.onclick = () => { const all = open.t.items.filter(it => groupOf(it) === n); if (!picked) return goTo(open.t.items.indexOf(all[0])); pick(all.every(x => picked.includes(x)) ? picked.filter(x => !all.includes(x)) : [...new Set([...picked, ...all])]); }; return b;
  }));
  box.hidden = names.length < 2;
  for (const b of box.children) {
    const n = b.textContent, on = picked ? of(n).every(x => picked.includes(x)) : t.items[i] && groupOf(t.items[i]) === n;
    b.removeAttribute(picked ? 'aria-current' : 'aria-pressed'); b.setAttribute(picked ? 'aria-pressed' : 'aria-current', on); b.setAttribute('aria-label', picked ? `All ${n.toLowerCase()}` : `${n}, ${of(n).length}`);
    if (on && !picked) box.scrollTo({ left: b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2 });
  }
  [...$('film').children].forEach((c, k) => c.classList.toggle('first', k > 0 && !!t.items[k] && groupOf(t.items[k]) !== groupOf(t.items[k - 1])));
}
/** What's in the gallery already says so. */
function drawSaved() {
  const all = open && !picked && !unsaved(open.t).length; $('saveAll').classList.toggle('main', !all); $('saveAll').classList.toggle('soft', all);
  if (!open || picked) return;
  $('save').textContent = open.t.items[open.i]?.saved ? 'Saved' : 'Save'; $('saveAll').textContent = all ? 'All saved' : 'Save all';
}
/** Ticks or unticks an item. */
const flip = it => pick(picked.includes(it) ? picked.filter(x => x !== it) : [...picked, it]);
const goTo = i => $('pager').scrollTo({ left: i * $('pager').clientWidth, behavior: Math.abs(i - open.i) > 2 ? 'instant' : 'smooth' });
function filmCell(t, it) {
  const c = cell(t.id, it); const see = () => goTo(t.items.indexOf(it));
  hold(c, () => { if (!picked) { pick([it]); see(); } });
  c.onclick = () => { if (picked) flip(it); see(); }; return c;
}
/** Whether these lie upright, for the unfolded screen. The picture's place changes with it. */
function tall(box, w, h) {
  if (!w || box.classList.contains('tall') === h > w) return;
  box.classList.toggle('tall', h > w); if (open && box === $('take')) $('pager').scrollLeft = open.i * $('pager').clientWidth;
}
/** The clip that was made for a take while it wasn't open. It's what's shown the next time. */
let fresh = '';
function openTake(t, at = Math.max(0, t.items.findIndex(i => i.name === fresh))) {
  const face = tiles().find(b => b.dataset.id === t.id)?.querySelector('img'); if (face) tall($('take'), face.naturalWidth, face.naturalHeight);
  if (t.items[at]?.name === fresh) fresh = '';
  show('take'); pick(null); open = { t, i: -1 };
  $('takeTitle').textContent = called(t); $('star').setAttribute('aria-pressed', !!t.star);
  $('film').replaceChildren(...t.items.map(it => filmCell(t, it)));
  $('unfinished').hidden = t.done !== false; $('unfinished').querySelector('p').textContent = t.why || CLOSED;
  if (t.part) $('unfinished').querySelector('p').textContent += ` It uses ${clock(t.part.from)} to ${clock(t.part.to)}.`;
  $('finish').textContent = t.why === UNMADE ? 'Make it' : 'Try again';
  $('change').hidden = !!t.seconds && !canCut(t.seconds); $('change').textContent = t.part ? 'Change the part' : 'Choose a part';
  clearPager(); $('pager').append(...t.items.map(() => el('div', 'page')));
  $('pager').scrollLeft = at * $('pager').clientWidth; turn(at);
}
/** Fills the open item's page and those beside it, and empties the rest: a photo of 4K takes 33 MB. */
function keepNear() { const { t, i } = open, pages = $('pager').children; t.items.forEach((it, k) => Math.abs(k - i) <= 1 ? fill(pages[k], t, it) : empty(pages[k])); }
function turn(i) {
  if (!open || i === open.i || !open.t.items[i]) return;
  const was = playing(); if (was?.dataset.kind === 'original') open.at = { time: was.ended ? 0 : was.currentTime, stood: was.paused };
  closer(); open.i = i; const { t } = open, pages = $('pager').children;
  $('label').textContent = t.items[i].title; $('label').classList.toggle('said', t.items[i].kind === 'original'); $('keep').hidden = t.items[i].kind !== 'original';
  showBy(); offer(); drawGroups(); drawSaved();
  [...$('film').children].forEach((c, k) => c.setAttribute('aria-current', k === i));
  $('film').children[i].scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  keepNear();
  for (const p of pages) { const v = p.querySelector('video'); if (v) p === pages[i] ? start(v) : v.pause(); }
}
/** Plays a clip from its start. The original goes on from where it was left, or stands still there. */
function start(v) { const at = v.dataset.kind === 'original' && open.at; v.currentTime = at ? at.time : 0; if (at?.stood) v.pause(); else play(v); if (v.dataset.kind === 'original') scrub(v); }
const clearPager = () => { [...$('pager').children].forEach(empty); $('pager').replaceChildren(); };
const STILL = 'Still saving. Try again in a moment.';
/** Whether it may be made again: asks first if that replaces something. */
const mayReplace = async t => t.items.every(i => i.kind === 'original' || i.kind === 'kept') || confirm('Make this again? The photos and clips here now are replaced. Anything you kept yourself stays.', 'Cancel', 'Make it again');
$('finish').onclick = async () => {
  const { t } = open; if (keeping || saving.has(t.id)) return toast(STILL);
  if (!await mayReplace(t)) return;
  if (open?.t !== t || keeping || saving.has(t.id)) return;
  t.why ||= CLOSED; show('home'); add(t);
};
$('change').onclick = async () => {
  const { t } = open, not = () => keeping || saving.has(t.id) ? STILL : job || extra || queue.length || inTurn ? 'You can trim it once nothing is being made' : '';
  if (!not() && (!await mayReplace(t) || open?.t !== t)) return;
  not() ? toast(not()) : add({ ...t, why: t.why || CLOSED, one: 'again' }); // Asked again, as a video may have come in meanwhile.
};
function empty(p) { if (p.dataset.src) URL.revokeObjectURL(p.dataset.src); p.dataset.src = ''; p.dataset.on = ''; p.replaceChildren(); }
let fills = 0;
async function fill(p, t, it) {
  if (p.dataset.on) return; const mine = p.dataset.on = String(++fills), gone = () => p.dataset.on !== mine || !p.isConnected, shape = (w, h) => { if (!w || !h || gone()) return; p.style.setProperty('--ar', w / h); if (it.kind === 'best' || it.kind === 'original') tall($('take'), w, h); };
  // Its small picture is there at once, in the right shape, until the real thing has loaded.
  if (it.thumb) { const s = el('img'); s.alt = ''; s.onload = () => shape(s.naturalWidth, s.naturalHeight); s.src = url(t.id, it.thumb); p.replaceChildren(s); }
  const v = it.type === 'video' && el('video'), row = it.kind === 'original' && bar(v, url(t.id, it.thumb)); if (row) p.append(row); // At once, or the picture would shrink when the video has loaded.
  if (it.type === 'photo') { const i = el('img'); i.alt = it.title; i.src = url(t.id, it.name); await i.decode().catch(() => {}); if (gone()) return; shape(i.naturalWidth, i.naturalHeight); p.replaceChildren(i); if (near.k > 1 && open?.t.items[open.i] === it) closer(near.k, near.x, near.y); return; }
  // Loaded whole, because Android can't serve part of a file to a page's video player.
  const src = URL.createObjectURL(await (await fetch(url(t.id, it.name))).blob());
  if (gone()) return URL.revokeObjectURL(src);
  p.dataset.src = src; v.onloadedmetadata = () => shape(v.videoWidth, v.videoHeight); if (it.thumb) v.poster = url(t.id, it.thumb); v.src = src; v.loop = it.kind !== 'original'; v.playsInline = true; v.dataset.kind = it.kind; v.setAttribute('aria-label', it.title);
  p.replaceChildren(v, ...row ? [row] : []); if (open?.t.items[open.i] === it) start(v);
}
/** The original's row of frames, with the play button and the steps beside it: its own, as the browser's lies over the picture. */
function bar(v, still) {
  const box = el('div', 'scrub', '<div class="reel"><span aria-hidden="true"></span><input type="range" min="0" step="0.033" aria-label="Moment"><i></i></div>'), line = box.firstChild;
  line.firstChild.style.backgroundImage = `url(${still})`; box.prepend($$.play); box.append($$.prev, $$.next);
  scrubber(v, line, $$.play, play); v.onclick = () => picked || $$.play.onclick(); return box;
}
const $$ = { play: $('play'), prev: $('prev'), next: $('next') };
/** Its frames, once it's on the screen. Not while something is being made, which needs the video hardware too: then its small picture stays. */
function scrub(v) {
  const box = v.parentNode?.querySelector('.reel span'); if (!box || box.children.length || job || extra?.on) return;
  reel(v.src, box, () => box.isConnected).catch(e => console.warn('reel', e));
}
// ---------- A closer look at a photo ----------
/** How much bigger the photo on screen is than it fits, and how far it's moved. */
let near = { k: 1, x: 0, y: 0 }, touch = null, tapped = 0;
const photo = () => open?.t.items[open.i]?.type === 'photo' ? $('pager').children[open.i]?.querySelector('img') : null;
/** Shows the photo `k` times bigger, no further off than its own edges. Without anything, as it fits. */
function closer(k = 1, x = 0, y = 0) {
  const i = photo(), box = $('pager'); k = i ? Math.max(1, Math.min(6, k)) : 1;
  const w = i ? Math.max(0, (i.offsetWidth * k - box.clientWidth) / 2) : 0, h = i ? Math.max(0, (i.offsetHeight * k - box.clientHeight) / 2) : 0;
  near = { k, x: Math.max(-w, Math.min(w, x)), y: Math.max(-h, Math.min(h, y)) };
  if (i) i.style.transform = k > 1 ? `translate(${near.x}px,${near.y}px) scale(${k})` : ''; box.classList.toggle('near', k > 1);
}
/** The middle of the fingers, from the middle of the picture's place, and how far apart they are. */
function fingers(e) { const [a, b = a] = e.touches, r = $('pager').getBoundingClientRect(); return { x: (a.clientX + b.clientX) / 2 - r.x - r.width / 2, y: (a.clientY + b.clientY) / 2 - r.y - r.height / 2, far: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), n: e.touches.length }; }
$('pager').addEventListener('touchstart', e => { if (!photo()) { touch = null; return; } if ((e.touches.length > 1 || near.k > 1) && e.cancelable) e.preventDefault(); touch = { ...fingers(e), was: near, moved: touch?.moved || e.touches.length > 1 }; }, { passive: false });
$('pager').addEventListener('touchmove', e => {
  if (!touch) return; const s = fingers(e); if (s.n !== touch.n) return; if (Math.hypot(s.x - touch.x, s.y - touch.y) > 8) touch.moved = true;
  if (s.n < 2 && near.k === 1) return; if (e.cancelable) e.preventDefault();
  const { was } = touch, k = Math.max(1, Math.min(6, was.k * (s.n > 1 ? s.far / touch.far : 1)));
  closer(k, s.x - (touch.x - was.x) * k / was.k, s.y - (touch.y - was.y) * k / was.k);
}, { passive: false });
$('pager').addEventListener('touchend', e => {
  if (e.touches.length) { if (touch) touch = { ...fingers(e), was: near, moved: true }; return; }
  const t = touch, now = Date.now(); touch = null; if (!t || t.moved || !photo()) return;
  if (picked) { if (near.k > 1) flip(open.t.items[open.i]); return; } // As it fits, the click does it.
  if (now - tapped > 300) { tapped = now; return; }
  tapped = 0; const k = near.k > 1 ? 1 : Math.max(2, $('pager').clientHeight / photo().offsetHeight); closer(k, -t.x * (k - 1), -t.y * (k - 1));
});
$('pager').addEventListener('touchcancel', () => { touch = null; });
// While choosing, a tap on the big picture ticks it too.
$('pager').onclick = e => { if (picked && !e.target.closest('.scrub')) flip(open.t.items[open.i]); };
$('pager').onscroll = () => turn(Math.round($('pager').scrollLeft / $('pager').clientWidth));
addEventListener('resize', () => { if (open) closer(); if (open) $('pager').scrollLeft = open.i * $('pager').clientWidth; });
// ---------- Choosing several ----------
/** The chosen items, or null when not choosing. */
let picked = null;
/** Calls `then` on a long press, and swallows the tap that ends it. */
function hold(c, then) {
  let timer, fired;
  c.addEventListener('pointerdown', e => { if (!e.isPrimary || e.button) return; fired = false; clearTimeout(timer); timer = setTimeout(() => { if (!c.isConnected) return; fired = true; then(); }, 450); });
  // Or letting go would tap whatever has appeared under the finger, such as Delete.
  c.addEventListener('touchend', e => { if (fired) e.preventDefault(); });
  for (const e of ['pointerup', 'pointercancel', 'pointerleave']) c.addEventListener(e, () => clearTimeout(timer));
  c.addEventListener('click', e => { const was = fired; fired = false; if (was && e.detail) e.stopImmediatePropagation(); }, true); // A keyboard or TalkBack clicks without a touch.
  c.addEventListener('contextmenu', e => e.preventDefault());
}
function pick(items) {
  picked = items; const on = !!items, none = on && !items.length;
  $('film').classList.toggle('picking', on); $('row').classList.toggle('picking', on); $('select').textContent = on ? 'Done' : 'Select'; $('bin').hidden = $('star').hidden = $('title').disabled = on;
  $('saveAll').textContent = on ? 'Delete' : 'Save all'; $('saveAll').classList.toggle('bad', on); if (on) $('save').textContent = 'Save'; for (const b of ['share', 'save', 'saveAll']) $(b).disabled = none; $('edit').disabled = on && items.length !== 1;
  if (!open) return;
  [...$('film').children].forEach((c, k) => on ? c.setAttribute('aria-pressed', items.includes(open.t.items[k])) : c.removeAttribute('aria-pressed'));
  $('pager').classList.toggle('picking', on); [...$('pager').children].forEach((p, k) => p.classList.toggle('ticked', on && items.includes(open.t.items[k])));
  $('takeTitle').textContent = on ? `${items.length} selected` : called(open.t);
  drawGroups(); drawSaved();
}
$('star').onclick = () => {
  const { t } = open, star = !t.star;
  if (!mark(t.id, { star })) return toast('That didn’t work. Your phone may be low on space.');
  $('star').setAttribute('aria-pressed', star); toast(star ? 'Favourite: it stays at the top' : 'No longer a favourite');
};
/** The take being named, and what the box said at first. */
let naming = null;
$('title').onclick = () => {
  const { t } = open, i = $('newName'); naming = { t, was: t.name || t.title };
  i.value = naming.was; i.placeholder = t.title || when(t.created); $('nameHint').textContent = 'Leave it empty for the automatic name.';
  $('naming').showModal(); i.focus(); i.select();
};
$('nameNo').onclick = () => $('naming').close();
$('naming').querySelector('form').onsubmit = e => {
  const { t, was } = naming, name = $('newName').value.replace(/\s+/g, ' ').trim();
  // Left as it was, an automatic name stays automatic.
  if (name === was) return;
  if (!mark(t.id, { name: name || undefined })) { e.preventDefault(); $('nameHint').textContent = 'That didn’t work. Your phone may be low on space.'; return; }
  if (open?.t.id === t.id && !picked) $('takeTitle').textContent = called(open.t); else if (screen === 'home') drawHome();
};
$('select').onclick = () => pick(picked ? null : [open.t.items[open.i]]);
const gone = (recording, wide) => (recording && wide ? 'The recording and its wide-angle video aren’t in your gallery, so they' : recording ? 'The recording isn’t in your gallery, so it' : 'The wide-angle video isn’t in your gallery, so it') + ' will be gone for good.';
/** Which of these have no copy in the gallery any more, by name: the person may have deleted it there. Null if the gallery can't tell, or takes too long. */
const goneOf = (t, items) => { const names = items.filter(Boolean).map(i => i.name); return names.length ? Promise.race([ask('gone', t.id, names.join(',')), new Promise(r => setTimeout(r, 3000, null))]) : []; };
/** These takes with `saved` only on what the gallery still has, for asking about. */
const nowSaved = takes => Promise.all(takes.map(async t => {
  const gone = await goneOf(t, [...t.items, t.wide].filter(i => i?.saved)), is = i => i && gone?.includes(i.name) ? { ...i, saved: false } : i;
  return { ...t, items: t.items.map(is), wide: is(t.wide) };
}));
/** Says which of these photos and clips are in the gallery, before they're deleted. */
function copies(items) {
  const made = items.filter(i => i.kind !== 'original'), n = made.length, left = made.filter(i => !i.saved).length;
  const kept = items.filter(i => i.saved).length;
  if (!left) return !kept ? '' : kept === 1 ? 'The copy in your gallery stays there.' : 'The copies in your gallery stay there.';
  if (picked && left === n && n === items.length) return n === 1 ? 'It isn’t saved to your gallery.' : 'They aren’t saved to your gallery.';
  return n === 1 ? `The ${made[0].type === 'photo' ? 'photo' : 'clip'} isn’t saved to your gallery.` : left === n ? `None of the ${n} photos and clips are saved to your gallery.` : `${left} of the ${n} photos and clips ${left === 1 ? 'isn’t' : 'aren’t'} saved to your gallery.`;
}
async function removeItems(items) {
  const { t } = open, original = items.find(i => i.kind === 'original');
  if (saving.has(t.id)) return toast('Still saving to your gallery');
  if (original && t.done === false) return toast('The original is needed to finish this take');
  if (original && items.length < t.items.length && extra?.id === t.id) return toast('The original is needed for the clip being made');
  const [now] = await nowSaved([t]), real = now.items.filter(n => items.some(i => i.name === n.name));
  if (open?.t !== t || picked !== items || answer || saving.has(t.id)) return; // Something else is ticked or being asked by now.
  const only = original && t.camera && !real.find(i => i.kind === 'original').saved, one = items.length === 1, all = items.length === t.items.length;
  // The wide-angle video goes with the original it was filmed beside.
  const wide = (all || original) && t.wide, lost = wide && !now.wide.saved;
  const fav = all && t.star ? 'That’s everything in this favourite. ' : '';
  const what = !one ? `these ${items.length} items` : original ? 'the original video' : items[0].type === 'photo' ? 'this photo' : 'this clip';
  if (!await confirm([`Delete ${what}?`, fav.trim(), only || lost ? gone(only, lost) : '', copies(real), original && !all ? 'This take can’t make more after that.' : ''].filter(Boolean).join(' '), 'Keep', 'Delete')) return;
  // A clip may have been added while the question was open.
  if (all && items.length === t.items.length) { dropExtra(t.id); App.remove(t.id); return show('home'); }
  const at = open.i;
  if (!takeOut(t, items, wide)) return toast('That didn’t work. Your phone may be low on space.');
  openTake(t, Math.min(at, t.items.length - 1));
}
/** Takes items out of a take, and its wide-angle video if given. False if that couldn't be written down, and then nothing is gone. */
function takeOut(t, items, wide) {
  const left = t.items.filter(i => !items.includes(i)), used = new Set(left.map(i => i.thumb));
  // The list first, so a failure can't leave items with no files.
  if (!put({ ...t, items: left, wide: wide ? undefined : t.wide })) return false;
  App.removeFiles(t.id, items.flatMap(i => [i.name, used.has(i.thumb) ? null : i.thumb]).concat(wide ? wide.name : []).filter(Boolean).join(',')); t.items = left; if (wide) delete t.wide;
  return true;
}

// ---------- Freeing up space ----------
let freeing = false;
/** Whether nothing else is using this take, or holds a copy of its list that it may write back. */
const idle = t => t.done !== false && t.id !== job?.id && !queue.some(q => q.id === t.id) && !saving.has(t.id) && keeping !== t.id && extra?.id !== t.id && pinning !== t.id && open?.t.id !== t.id;
const originalOf = t => t.items.find(i => i.kind === 'original');
/** What can go from a take, given the sizes of the videos that are in the gallery right now. The original only goes with its wide-angle video, which nothing could show or delete after it. */
function spare(t, sizes) {
  const { wide } = t, original = originalOf(t), w = !!wide && sizes[wide.name] > 0, o = !!original && t.items.length > 1 && sizes[original.name] > 0 && (!wide || w);
  const names = [o && original.name, w && wide.name].filter(Boolean);
  return { id: t.id, items: o ? [original] : [], wide: w ? wide : null, names, bytes: names.reduce((n, k) => n + sizes[k], 0) };
}
/** Why there's nothing to free. */
function whyNone(takes) {
  const all = takes.filter(t => originalOf(t) || t.wide), ready = all.filter(idle), lone = t => t.items.length < 2 && !t.wide, rest = ready.filter(t => !lone(t));
  return 'Nothing to free up. ' + ([
    rest.some(t => t.camera) && 'Some recordings here aren’t in the gallery’s Single Take folder, so these may be the only copies.',
    rest.some(t => !t.camera) && 'The app can’t check the gallery for videos you chose or shared, so it keeps its copies.',
    ready.some(lone) && 'A take with only its video left keeps it.',
    all.length > ready.length && 'Takes that aren’t finished, or are in use, keep their videos.',
  ].filter(Boolean).join(' ') || (takes.length ? 'No take here has its original video any more.' : 'There are no takes yet.'));
}
const some = n => n === 1 ? 'one take' : `${n} takes`;
async function freeSpace() {
  const say = t => { $('freed').textContent = t; $('freed').scrollIntoView({ block: 'nearest' }); };
  say('Checking your gallery');
  const plan = [];
  for (const t of list().filter(idle)) {
    const names = [originalOf(t)?.name, t.wide?.name].filter(Boolean);
    if (!names.length) continue;
    const s = spare(t, await ask('inGallery', t.id, names.join(',')));
    if (s.names.length) plan.push(s);
  }
  if (!plan.length) return say(whyNone(list()));
  while (answer) await new Promise(r => setTimeout(r, 300));
  if (!$('opts').open) return say('');
  const n = plan.length, lose = plan.filter(p => p.items.length).length, total = l => size(l.reduce((n, p) => n + p.bytes, 0));
  const after = !lose ? 'Photos and clips stay. Only wide-angle videos go.' : `Photos and clips stay, but ${lose < n ? (lose === 1 ? 'one of the takes' : `${lose} of the takes`) : n === 1 ? 'that take' : 'those takes'} can no longer show the original video or make more from it.`;
  const yes = await confirm(`Free up ${total(plan)} from ${some(n)}? ${after} The videos in your gallery will be the only copies.`, 'Not now', 'Free up');
  if (!yes) return say('');
  const done = []; let failed = false;
  for (const p of plan) {
    // The question may have been open for a while, so the gallery is asked again just before each one goes.
    const sizes = await ask('inGallery', p.id, p.names.join(',')), t = list().find(t => t.id === p.id), s = t && idle(t) && spare(t, sizes);
    if (!s || !s.names.length) continue;
    if (!takeOut(t, s.items, s.wide)) { failed = true; break; }
    done.push(s);
  }
  note(() => `freed ${total(done)} from ${done.length} of ${n} takes${failed ? ', then couldn’t write' : ''}`);
  if (screen === 'home') drawHome();
  const less = done.length < n || done.some(s => s.names.length < plan.find(p => p.id === s.id).names.length);
  say((done.length ? `Freed ${total(done)} from ${some(done.length)}.` : 'Nothing was removed.')
    + (failed ? ' Your phone may be too low on space to go on.' : less ? ' Some videos stayed, as they’re no longer in your gallery or are in use.' : ''));
}
$('free').onclick = async () => { if (freeing) return; freeing = true; try { await freeSpace(); } catch (e) { console.warn('free', e); $('freed').textContent = 'Something went wrong. Try again.'; } finally { freeing = false; } };

// ---------- Keeping a frame ----------
const step = by => { const v = playing(); if (v) { v.pause(); v.currentTime = Math.max(0, v.currentTime + by / 30); } };
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1);
/** The take a frame is being added to. */
/** To where a photo is from in the original, to look for a better one just before or after. A hair later than the frame's own time, or the browser may show the one before.
 * A second tap right after it does nothing, as Boomerang is in its place by then. */
$('others').onclick = () => { const { t, i } = open, row = $('acts').style; row.pointerEvents = 'none'; setTimeout(() => { row.pointerEvents = ''; }, 500); open.at = { time: t.items[i].at + 0.001, stood: true }; goTo(t.items.indexOf(originalOf(t))); };
let keeping = '';
$('grab').onclick = async () => {
  const v = playing(), { t } = open, at = open.i; if (!v) return;
  v.pause(); $('grab').disabled = true; keeping = t.id;
  try {
    const time = v.currentTime, after = t.items[at].name, got = await grab(await (await fetch(url(t.id, after))).blob(), time), base = `keep-${Date.now()}`;
    const item = { name: base + '.jpg', thumb: base + '-t.jpg', kind: 'kept', title: 'Your pick', type: 'photo', at: time };
    try {
      await write(t.id, item.name, got.blob); await write(t.id, item.thumb, got.thumb);
      const now = list().find(x => x.id === t.id), place = items => { const n = items.findIndex(i => i.name === after); return n < 0 ? items.length : n; };
      now.items.splice(place(now.items), 0, item); writeMeta(now);
      if (open?.t.id === t.id) slipIn(item, place(open.t.items), after);
    } catch (e) { App.removeFiles(t.id, item.name + ',' + item.thumb); throw e; }
    toast('Added to this take');
  } catch (e) { console.warn('grab', e); toast(e?.message === 'storage' ? FULL : 'That frame couldn’t be kept.'); }
  $('grab').disabled = false; keeping = '';
};

// ---------- More clips for a take that's done ----------
/** What `noteMoments` in engine.js wrote. In its own file, not take.json, which is read for every take each time the home screen is drawn. */
const MOMENTS = 'moments.json';
/**
 * The clip being made for a take that's done, or waiting its turn: `{ id, after, kind, title, doing }` and what `makeClip` needs. `after` is the name of the
 * item it was asked from. Only one at a time, never beside a take being made. `on` once it has started. All that's made of pinned moments counts as one, of the
 * kind 'pins': `{ pins, kinds }` as in `makePins`, and `made` has the items that are in the take already.
 */
let extra = null;
const read = async (id, name) => { const r = await fetch(url(id, name)); if (!r.ok) throw new Error('missing'); return r; };
/** Shows the buttons for making more from the item on screen, or how the clip that's being made is getting on. */
function offer() {
  if (!open) return;
  const { t, i } = open, it = t.items[i], mine = extra?.id === t.id, can = t.done !== false && !mine && !!originalOf(t);
  $('clips').hidden = !can || it?.kind !== 'original'; $('again').hidden = !can || it?.kind !== 'highlight' || it.size === 'pins'; $('others').hidden = mine || it?.at == null || !originalOf(t);
  $('making').hidden = !mine; if (!mine) return;
  $('makingText').textContent = extra.stopped ? 'Stopping' : extra.on ? extra.doing : `${extra.doing}, after the take being made`; $('halt').disabled = !!extra.stopped;
  $('making').querySelector('.bar').hidden = !extra.on;
}
function askExtra(x) {
  if (extra) return toast('Another clip is being made. Try again when it’s done.');
  extra = x; offer(); work(false);
}
/** Forgets the clip being made for this take. What there is of it is thrown away, but not what's in the take already. */
function dropExtra(id) {
  if (extra?.id !== id) return;
  if (extra.on) { extra.stopped = true; stop(); App.stopping(); } else { extra = null; if (!job && !queue.length) App.working(''); }
  offer();
}
$('halt').onclick = () => dropExtra(extra?.id);
function aroundHere(kind, title, name) {
  const v = playing(), { t, i } = open; if (!v) return;
  v.pause(); askExtra({ id: t.id, after: t.items[i].name, kind, title, name, doing: `Making your ${name}`, at: v.currentTime });
}
$('slowHere').onclick = () => aroundHere('slow', 'Your slow motion', 'slow motion');
$('boomHere').onclick = () => aroundHere('boomerang', 'Your boomerang', 'boomerang');
async function makeExtra() {
  const x = extra; if (!x || x.on) return;
  x.on = true; stop(false); App.working(x.id); progress(0.01, x.doing); showNow(); offer();
  const began = Date.now(); let why = '', done = null;
  try {
    await rest();
    const t = list().find(t => t.id === x.id), original = t && originalOf(t);
    if (!original) throw new Error(t ? 'The original video isn’t in the app any more.' : 'stopped');
    const blob = await (await read(t.id, original.name)).blob(), version = x.kind === 'highlight', shots = [], when = [];
    // What a version and pinned moments both need.
    const both = {
      light: !!t.light, taken: t.taken, wide: (version || x.made) && t.wide && !off.has('wide') && { shift: t.wide.shift, get: async () => (await read(t.id, t.wide.name)).blob() },
      progress: (p, text = x.doing) => { progress(p, text); if (extra === x && !x.stopped) $('makingText').textContent = text; },
    };
    if (x.made) done = await makePinned(x, t, blob, both);
    else {
      // The best shots as they are now, so without any that were deleted.
      if (version) for (const i of bests(t)) await read(t.id, i.name).then(r => r.blob()).then(b => { shots.push(b); when.push(i.at); }, e => console.warn('shot', e));
      // One the take doesn't have yet, or else not at this length.
      if (version && x.tune) x.song = nextSong(x.tune, songsIn(t, x.tune), songsIn(t, x.tune, x.size));
      const r = await makeClip(blob, {
        ...x, ...both, shots, when, part: version ? t.part : null, moments: version ? await momentsOf(t.id) : null,
        remember: text => write(t.id, MOMENTS, new Blob([text])).catch(e => console.warn('moments', e)),
      });
      const item = await addExtra(x, r); done = { ...r, item };
      note(() => `extra ${x.kind}${version ? ` ${x.tune ? `${x.tune} ${x.song}` : 'no music'} ${r.size}` : ''} made in ${Math.round((Date.now() - began) / 1000)} s: ${timings()}`);
    }
  } catch (e) {
    const m = e?.message || '';
    if (m !== 'stopped' && !x.stopped) {
      console.warn('clip failed', e?.stack || e); note(() => `extra ${x.kind} failed after ${Math.round((Date.now() - began) / 1000)} s: ${m || e}; ${timings()}`);
      why = m === 'storage' ? FULL : /^[A-Z].*\.$/.test(m) ? m : 'That clip couldn’t be made.';
    }
  }
  if (x.made?.length) endPinned(x);
  extra = null;
  if (why || done) { const text = why || done.text || `Your ${x.name} ${x.kind === 'highlight' ? 'are' : 'is'} ready`; App.ended(x.id, text, done?.item.thumb || ''); toast(done?.note ? `${text}. ${done.note}.` : text); }
  if (!queue.length) App.working(''); // Last, as the page may be put away once there's nothing left to do.
  showNow(); offer(); if (screen === 'home') drawHome();
  work(screen === 'work'); askLater();
}
/** Puts a finished clip, or something made of a pinned moment, in its take, which may have been changed, or deleted, since it was asked for. */
async function addExtra(x, r) {
  const base = x.made ? `pin-${Date.now()}-${x.made.length}` : `${x.kind === 'highlight' ? 'version' : 'keep'}-${Date.now()}`, version = x.kind === 'highlight', film = r.kind === 'highlight';
  const item = x.made ? { name: base + (r.type === 'photo' ? '.jpg' : '.mp4'), thumb: base + '-t.jpg', kind: film ? 'highlight' : 'kept', title: r.title, type: r.type, at: r.at, ...(film ? { tune: r.tune, song: r.song, size: 'pins' } : { pin: r.pin, of: r.kind }) } : { name: base + '.mp4', thumb: base + '-t.jpg', kind: version ? 'highlight' : 'kept', title: version ? versionTitle(x.tune, r.size) : x.title, type: 'video', ...(version && { tune: x.tune, song: x.song, size: r.size }) };
  try {
    await write(x.id, item.name, r.blob); await write(x.id, item.thumb, r.thumb);
    // These hold a copy of the take's list and write it back when they're done.
    while (saving.has(x.id) || keeping === x.id) await new Promise(r => setTimeout(r, 200));
    // From here on nothing waits, so nothing can come in between.
    const t = list().find(t => t.id === x.id); if (!t || x.stopped) throw new Error('stopped');
    const place = items => {
      const n = items.findIndex(i => i.name === x.after), o = items.findIndex(i => i.kind === 'original'), rest = n >= 0 ? version ? n + 1 : n : o >= 0 ? o : items.length;
      // A film of pins goes after the highlights that are there, or else before the other clips.
      const h = items.findLastIndex(i => i.kind === 'highlight'), c = items.findIndex(i => ['Clips', 'Kept'].includes(groupOf(i))); return !film ? rest : h >= 0 ? h + 1 : c >= 0 ? c : rest;
    };
    // A second one with this mood has the same name as the first, and so have those of several pins.
    if (version || x.made) { const { title } = item, taken = k => t.items.some(i => i.title === (k > 1 ? `${title} ${k}` : title)); let k = 1; while (taken(k)) k++; if (k > 1) item.title += ` ${k}`; }
    t.items.splice(place(t.items), 0, item); writeMeta(t); if (version) used(x.tune, x.song);
    // Of several, only the first is shown, once they're all there.
    if (open?.t.id === x.id) slipIn(item, place(open.t.items), !x.made && x.after); else if (!x.made?.length) fresh = item.name;
    return item;
  } catch (e) { App.removeFiles(x.id, item.name + ',' + item.thumb); throw e; }
}
/** Adds an item to the take on screen without disturbing what's being watched or ticked. Goes to it if the person is still where they asked for it. */
function slipIn(item, at, after) {
  const { t } = open, film = $('film'), pager = $('pager'), page = el('div', 'page'), c = filmCell(t, item);
  t.items.splice(at, 0, item); film.insertBefore(c, film.children[at] || null); pager.insertBefore(page, pager.children[at] || null);
  if (picked) c.setAttribute('aria-pressed', false);
  if (at <= open.i) open.i++;
  pager.scrollLeft = open.i * pager.clientWidth;
  keepNear();
  drawGroups(); drawSaved(); goNew(item, after);
}
/** Goes to a new item if the person is still at the one it was asked from, and isn't busy there. */
function goNew(item, after) {
  const { t } = open, here = t.items[open.i], v = playing();
  if (here?.name === after && !picked && !answer && (here.kind !== 'original' || !v || v.paused)) goTo(t.items.indexOf(item));
}

// ---------- Pinned moments ----------
/** The id of the take whose moments are being pinned, or ''. */
let pinning = '';
$('pinHere').onclick = async () => {
  const { t } = open, { name, thumb } = originalOf(t), { id } = t, time = playing()?.currentTime ?? open.at?.time ?? 0;
  show('pins'); pinning = id;
  const shown = await openPins(url(id, name), {
    pins: Array.isArray(t.pins) ? t.pins.filter(Number.isFinite) : [], time, still: thumb && url(id, thumb), busy: !!job || !!extra?.on, say: toast,
    keep: pins => mark(id, { pins: pins.length ? pins : undefined }), make: (pins, kinds) => makeOf(id, pins, kinds),
  });
  if (!shown && pinning === id) { leavePins(); toast('This video can’t be shown for pinning'); }
};
/** Back to the original, standing where the person was. False if the take has gone. */
function leavePins() {
  const t = list().find(t => t.id === pinning), at = t ? t.items.findIndex(i => i.kind === 'original') : -1, time = pinTime();
  if (at < 0) { show('home'); return false; }
  openTake(t, at); if (time != null) open.at = { time, stood: true }; return true;
}
/** Whether the take still has what was made of this pin: the `kind` of thing is in `of`. */
const hasPin = (t, kind, p) => t.items.some(i => i.of === kind && i.pin === p);
function makeOf(id, pins, kinds) {
  if (extra) return toast('Something else is being made. Try again when it’s done.');
  const t = list().find(t => t.id === id); if (t && !kinds.includes('highlight') && pins.every(p => kinds.every(k => hasPin(t, k, p)))) return toast('This take already has all of those');
  if (leavePins()) askExtra({ id, after: originalOf(open.t).name, kind: 'pins', name: 'moments', doing: 'Making your moments', pins, kinds, made: [] });
}
/** Makes what was asked for of the pins. Each item is in the take as soon as it's there. */
async function makePinned(x, t, blob, both) {
  const moments = x.moments = await momentsOf(t.id), began = Date.now(), had = t.items.find(i => i.kind === 'highlight' && i.tune)?.tune;
  const tune = off.has('music') || !x.kinds.includes('highlight') ? '' : moments?.style || had || 'bright', song = tune ? nextSong(tune, songsIn(t, tune), songsIn(t, tune, 'pins')) : 0;
  const { failed } = await makePins(blob, { ...both, pins: x.pins, kinds: x.kinds, had: (k, p) => hasPin(t, k, p), moments, tune, song, emit: async r => { x.made.push(await addExtra(x, r)); if (r.kind === 'highlight') used(r.tune, r.song); } });
  note(() => `pins: ${x.pins.length} moments, ${x.kinds.join(' ')}${tune ? ` (${tune} ${song})` : ''}, ${x.made.length} items made in ${Math.round((Date.now() - began) / 1000)} s; failed: ${failed.join('; ') || 'none'}; ${timings()}`);
  if (!x.made.length) throw new Error('Your moments couldn’t be made.');
  return { item: x.made[0], text: 'Your moments are ready' + (failed.length ? '. Some couldn’t be made on this phone.' : '') };
}
/** Once something was made of the pins, also if it was stopped halfway: goes there, and learns what the person likes. Each moment of a take counts only once. */
function endPinned(x) {
  if (open?.t.id === x.id) { const first = open.t.items.find(i => i.name === x.made[0].name); if (first) goNew(first, x.after); }
  if (off.has('learn')) return; if (!x.moments?.looks.length) return note(() => 'learned nothing: no notes of this take');
  const had = list().find(t => t.id === x.id)?.learnt || [], fresh = x.pins.filter(p => had.every(q => Math.abs(q - p) >= APART)), next = learn(taste, x.moments.looks, fresh);
  if (next === taste || !mark(x.id, { learnt: [...had, ...fresh] })) return;
  taste = next; try { localStorage.taste = JSON.stringify(taste); } catch {} drawLearned(); note(() => `learned ${tell(taste)}`);
}

// ---------- Another version of the highlights ----------
const bests = t => t.items.filter(i => i.kind === 'best');
const momentsOf = async id => { try { return readMoments(await (await read(id, MOMENTS)).text()); } catch { return null; } };
const versionTitle = (tune, size) => ({ short: 'Short highlights', long: 'Long highlights' }[size] || 'Highlights') + (tune ? `, ${TUNES[tune].toLowerCase()} music` : ', no music');
/** The tune to suggest instead of the one it has, not far from it in mood. */
const OTHER = { calm: 'playful', playful: 'bright', bright: 'playful', lively: 'bright' };
/** Whether the take has a version with this tune and length. */
const isThere = (t, tune, size) => t.items.some(i => i.kind === 'highlight' && i.tune === tune && (i.size || 'usual') === size);
/** The songs of this mood that the take has, at any length or this one. Films from before there were more have the first, and the oldest don't say of which mood. */
const songsIn = (t, tune, size) => t.items.filter(i => i.kind === 'highlight' && (i.tune === tune || i.tune == null) && (!size || (i.size || 'usual') === size)).map(i => i.song || 0);
/** Whether another version with this tune and length would have nothing new: every song is there, or there's no music. */
const isFull = (t, tune, size) => isThere(t, tune, size) && (!tune || new Set(songsIn(t, tune, size)).size >= songsOf(tune));
/** What's being chosen: the version it comes from, and the tune and length so far. */
let choice = null;
function chips(box, all, value, then) {
  $(box).replaceChildren(...all.map(([v, name, small, dead]) => {
    const b = el('button'); b.textContent = name; if (small) { b.append(el('small')); b.lastChild.textContent = small; b.setAttribute('aria-label', `${name}, ${small.replace(' s', ' seconds')}`); }
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', v === value); b.disabled = !!dead; b.onclick = () => { then(v); drawVersion(); $(box).querySelector('[aria-checked=true]')?.focus({ preventScroll: true }); }; return b;
  }));
}
function drawVersion() {
  const { t, had, moments } = choice, long = moments && lengths(moments, choice.tune, bests(t).length);
  // Another tune has another beat, so a length that was there may not be any more.
  if (long && long[choice.size] == null) choice.size = 'usual';
  chips('tunes', [...Object.entries(TUNES), ['', 'None']], choice.tune, v => { choice.tune = v; });
  chips('sizes', [['short', 'Short'], ['usual', 'Usual'], ['long', 'Long']].map(([k, name]) => [k, name, long?.[k] ? Math.round(long[k]) + ' s' : '', long && long[k] == null]), choice.size, v => { choice.size = v; });
  const same = choice.tune === had.tune && choice.size === had.size, full = isFull(t, choice.tune, choice.size), now = same ? 'Same mood, a different song.' : full ? 'You already have this one.' : isThere(t, choice.tune, choice.size) ? 'You already have one like this. It gets a different song.' : had.tune == null ? '' : `This one has ${had.tune ? TUNES[had.tune].toLowerCase() : 'no'} music${had.size === 'usual' ? '' : ` and is ${had.size}`}.`;
  const not = long && ['short', 'long'].filter(k => long[k] == null).map(k => k + 'er').join(' or ');
  $('versionNote').textContent = [same && full ? `${had.tune ? 'You already have every song of this mood at this length.' : 'That’s what this one has.'} Change something to make another.` : now, not && `Your video is too short for a ${not} one.`, !moments && 'The app didn’t keep its notes on this video, so it looks at it again first. That takes longer.'].filter(Boolean).join(' ');
  $('versionGo').disabled = same && full;
}
$('again').onclick = async () => {
  if (extra) return toast('Another clip is being made. Try again when it’s done.');
  const { t, i } = open, it = t.items[i], moments = await momentsOf(t.id);
  if (open?.t !== t || t.items[open.i] !== it) return;
  // The first version, or one made without music, says so. One from before this could be chosen doesn't.
  const had = { tune: it.tune, size: it.size || 'usual' };
  // Not one that's there already, at the length it would get with that tune: see drawVersion.
  const sizeFor = tune => !moments || lengths(moments, tune, bests(t).length)[had.size] != null ? had.size : 'usual';
  const first = off.has('music') && had.tune !== '' ? '' : OTHER[had.tune] || 'playful', tune = [first, ...Object.keys(TUNES)].find(k => !isThere(t, k, sizeFor(k))) ?? first;
  choice = { t, had, moments, after: it.name, size: had.size, tune };
  drawVersion(); quiet(); $('version').showModal();
};
$('versionNo').onclick = () => $('version').close();
$('versionGo').onclick = () => {
  $('version').close(); const { t, had, after, tune, size } = choice;
  askExtra({ id: t.id, after, kind: 'highlight', name: 'new highlights', doing: 'Making new highlights', tune, size, had });
};
$('version').onclose = () => { if (screen === 'take' && playing()?.loop) play(playing()); };

$('share').onclick = () => App.share(open.t.id, (picked || [open.t.items[open.i]]).map(i => i.name).join(','));
/** Editing apps want the copy in the gallery, so one without it is saved first. */
$('edit').onclick = async () => {
  const { t } = open, it = (picked || [t.items[open.i]])[0]; if (saving.has(t.id)) return toast('Still saving to your gallery');
  // The app didn't keep a copy of a video that came from the gallery, so that would be a second one, and a big one.
  if (it.kind === 'original' && !t.camera && !(await ask('inGallery', t.id, it.name))[it.name] && !await confirm('This video is in your gallery already. Editing it from here saves another copy there first.', 'Cancel', 'Save and edit')) return;
  if (open?.t.id !== t.id || saving.has(t.id)) return;
  quiet(); saving.add(t.id); const slow = setTimeout(toast, 1500, 'Saving it to your gallery first'), how = await ask('edit', t.id, it.name, String(t.taken || t.created)); clearTimeout(slow); saving.delete(t.id);
  if (!how) return toast('That couldn’t be saved to your gallery, and only what’s there can be edited. Your phone may be low on space.');
  if (how === 'saved') { noteSaved(t.id, [it.name]); toast('Saved to your gallery first, so it can be edited'); }
};
/** Takes whose items are being copied to the gallery, so they can't be deleted halfway. */
const saving = new Set();
async function save(items) {
  // Or the first to end would make the take look idle.
  if (saving.has(open.t.id)) return toast('Still saving to your gallery');
  const b = [$('save'), $('saveAll')], { t } = open; b.forEach(x => x.disabled = true); saving.add(t.id);
  const names = (await ask('save', t.id, items.map(i => i.name).join(','), String(t.taken || t.created))).split(','); b.forEach(x => x.disabled = false); saving.delete(t.id);
  const n = items.filter(i => names.includes(i.name)).length; if (n) noteSaved(t.id, names);
  drawSaved();
  toast(n === items.length ? (n === 1 ? 'Saved to your gallery' : `Saved ${n} items to your gallery`) : n ? `Saved ${n} of ${items.length}. Your phone may be low on space.` : "Couldn't save. Your phone may be low on space.");
  return n === items.length;
}
/** Writes down which items of a take are in the gallery now. */
function noteSaved(id, names) {
  const now = current(id); if (!now) return;
  for (const i of [...now.items, now.wide]) if (i && names.includes(i.name)) i.saved = true;
  put(now); drawSaved();
}
/** Which of these, saved before, are no longer in the gallery. Null if it can't tell, and undefined if there's nothing to go on with. */
let looking = false;
async function goneFrom(items) {
  const { t } = open; if (looking) return;
  if (saving.has(t.id)) { toast('Still saving to your gallery'); return; }
  looking = true; const gone = await goneOf(t, items); looking = false;
  if (open?.t.id !== t.id || answer) return; // The person went elsewhere, or something else is being asked.
  return gone && items.filter(i => gone.includes(i.name));
}
/** Asks whether to save these again. More has just been saved if there's a `too`. */
function askAgain(old, gone, again, too) {
  const one = old.length === 1, n = gone?.length, before = `You’ve saved ${one ? 'this' : 'these'} before`, there = 'in your phone’s gallery';
  const which = n === 1 && !gone[0].kind ? 'the wide-angle video is' : n === old.length ? (too ? 'What you saved before is' : one ? 'it’s' : 'they’re') : `${n === 1 ? 'one' : n} of ${too ? 'those you saved before' : 'them'} ${n === 1 ? 'is' : 'are'}`;
  const it = n === old.length && too ? 'that' : n === 1 || one ? 'it' : 'them';
  return confirm(!gone ? `${before}. Save ${it} again?` : !n ? `${before}, and ${one ? 'it’s' : 'they’re'} still ${there}. Save a second copy${one ? '' : again.length < old.length ? ' of the photos and clips' : ' of each'}?`
    : `${too ? which[0].toUpperCase() + which.slice(1) : `${before}, but ${which}`} no longer ${there}. Save ${it} again${too ? ' too' : ''}?`, 'Not now', 'Save again');
}
/** A video that came from the gallery is there already, and so is anything saved before. */
// The wide-angle video isn't shown, but it's saved and lost like the rest.
const unsaved = t => [...t.items.filter(i => !i.saved && (i.kind !== 'original' || t.camera)), ...(t.wide && !t.wide.saved ? [t.wide] : [])];
// Saved before doesn't mean it's still there: the person may have deleted the gallery's copy since, so the gallery is asked.
$('save').onclick = async () => {
  const { t } = open, items = picked || [t.items[open.i]], old = items.filter(i => i.saved), gone = old.length ? await goneFrom(old) : [];
  if (gone === undefined) return;
  // These were pointed at, so what has gone needs no question.
  const now = items.filter(i => !i.saved || gone?.includes(i));
  if (now.length) save(now); else if (await askAgain(old, gone, old) && open?.t.id === t.id) save(old);
};
$('saveAll').onclick = async () => {
  if (picked) return removeItems(picked);
  const { t } = open, old = [...t.items, t.wide].filter(i => i?.saved), all = unsaved(t);
  if (all.length ? !await save(all) || !old.length || open?.t.id !== t.id : !old.length && !toast('Everything is already in your gallery')) return;
  const gone = await goneFrom(old); if (gone === undefined || all.length && !gone?.length) return;
  // Recordings are big, so a second copy is only of the rest.
  const small = old.filter(i => i.kind && i.kind !== 'original'), again = gone?.length ? gone : gone && small.length ? small : old;
  if (await askAgain(old, gone, again, all.length > 0) && open?.t.id === t.id) save(again);
};
/** Asks, then deletes whole takes: the bin in a take, or those ticked on the home screen. */
async function removeTakes(takes) {
  const busy = () => takes.some(t => saving.has(t.id)), ticks = () => [...ticked || []].sort().join(), at = screen, id = open?.t.id, was = ticks();
  if (busy()) return toast('Still saving to your gallery');
  takes = await nowSaved(takes); if (screen !== at || open?.t.id !== id || ticks() !== was || answer || busy()) return;
  const unsaved = t => t.camera && t.items.some(i => i.kind === 'original' && !i.saved), wide = t => t.wide && !t.wide.saved;
  const [t] = takes, one = takes.length === 1, lost = takes.filter(t => unsaved(t) || wide(t)).length;
  const warning = !lost ? '' : one ? gone(unsaved(t), wide(t))
    : lost === 1 ? 'One has a recording that isn’t in your gallery, so it will be gone for good.' : `${lost === takes.length ? 'They' : lost} have recordings that aren’t in your gallery, so those will be gone for good.`;
  const stars = takes.filter(t => t.star).length, fav = !stars ? '' : one ? 'It’s a favourite. ' : stars === 1 ? 'One is a favourite. ' : `${stars === takes.length ? 'They’re all' : stars + ' are'} favourites. `;
  if (await confirm(`Delete ${one ? `“${called(t)}”` : `these ${takes.length} takes`}? ${[fav.trim(), warning, copies(takes.flatMap(t => t.items))].filter(Boolean).join(' ')}`.trim(), 'Keep', 'Delete')) { for (const t of takes) { dropExtra(t.id); App.remove(t.id); } show('home'); }
}
$('bin').onclick = () => removeTakes([open.t]);
$('ask').querySelectorAll('button').forEach(b => b.onclick = () => answer?.(b.value === 'yes'));
$('ask').onclose = () => { if (!$('ask').open) answer?.(null); };

show('home');
if (!window.VideoEncoder || !window.VideoDecoder) toast('Update "Android System WebView" in the Play Store, then reopen this app.');
App.ready(); checkNano().then(askLater);
