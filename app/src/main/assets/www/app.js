import { makeTake, stop, JUDGE_PROMPT, readVerdict, loadAI } from './engine.js';
const $ = id => document.getElementById(id);
const App = window.App;

// ---------- Talking to Android ----------
const calls = new Map(); let callNo = 0;
const ask = (method, ...args) => new Promise(ok => { const id = 'c' + callNo++; calls.set(id, ok); App[method](id, ...args); });
window.fromApp = (event, d) => {
  if (event === 'reply') { calls.get(d.call)?.(d.value); calls.delete(d.call); }
  if (event === 'insets') for (const k of ['top', 'bottom', 'left', 'right']) document.documentElement.style.setProperty('--' + k[0], d[k] + 'px');
  if (event === 'opening') { opening++; showNow(); }
  if (event === 'problem') { if (opening) opening--; showNow(); toast(d.text); }
  if (event === 'video') { if (opening) opening--; add(d); }
  if (event === 'unsure') confirm('There’s a recording that wasn’t confirmed. Make a take from it?', 'Delete it', 'Use it').then(yes => App.recording(d.file, yes));
  if (event === 'crashed') crashed(d.id);
  if (event === 'hidden') quiet();
  if (event === 'shown') { if (screen === 'work') $('source').play().catch(() => {}); if (screen === 'take') playing()?.play().catch(() => {}); }
};
for (const [k, v] of Object.entries(JSON.parse(App.colours()))) document.documentElement.style.setProperty('--' + k, v);

const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function write(id, name, blob) {
  const size = 3 << 18; // A multiple of 3, so the pieces join up cleanly.
  for (let i = 0; i < blob.size; i += size) if (!App.write(id, name, await base64(blob.slice(i, i + size)), i > 0)) throw new Error('storage');
}
const writeMeta = t => { if (!App.writeMeta(t.id, JSON.stringify(t))) throw new Error('storage'); };
const list = () => JSON.parse(App.list());
const url = (id, name) => `takes/${id}/${name}`;

let toastTimer;
function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3200); }

// ---------- Moving between screens ----------
let screen = 'home', open = null;
const playing = () => open && $('pager').children[open.i]?.querySelector('video');
/** Pauses everything. Hiding a video doesn't stop its sound. */
const quiet = () => document.querySelectorAll('video').forEach(v => v.pause());
function show(s) {
  screen = s; quiet();
  for (const k of ['home', 'work', 'take']) $(k).hidden = k !== s;
  if (s === 'home') { open = null; clearPager(); drawHome(); }
  if (s === 'work') $('source').play().catch(() => {});
}
function confirm(text, no, yes) {
  const d = $('ask'), [n, y] = d.querySelectorAll('button');
  if (d.open) d.close('no');
  d.querySelector('p').textContent = text; n.textContent = no; y.textContent = yes; d.returnValue = 'no'; d.showModal();
  return new Promise(ok => { d.onclose = () => ok(d.returnValue === 'yes'); });
}
window.goBack = () => { if ($('ask').open) { $('ask').close('no'); return true; } if (screen === 'home') return false; show('home'); return true; };
document.querySelectorAll('[data-back]').forEach(b => b.onclick = window.goBack);

// ---------- Home ----------
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l12 7-12 7z"/></svg>', CROWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18.500h18l1-11-5.500 4L12 4.500 7.500 11.500 2 7.500z"/></svg>';
const when = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function drawHome() {
  const busy = new Set([job?.id, ...queue.map(t => t.id)]), takes = list().filter(t => !busy.has(t.id) && t.items.length);
  showNow();
  $('empty').hidden = takes.length > 0 || !!job || opening > 0;
  $('takes').replaceChildren(...takes.map(t => {
    const b = el('button', 'take', '<span class="stack"><img alt=""></span><b></b><small></small>');
    const face = t.items.find(i => i.best) || t.items.find(i => i.thumb); if (face) b.querySelector('img').src = url(t.id, face.thumb);
    b.querySelector('b').textContent = t.title || when(t.created);
    b.querySelector('small').textContent = (t.done === false ? 'Not finished' : `${t.items.length} items`) + (t.title ? ' · ' + when(t.created) : '');
    b.onclick = () => openTake(t); return b;
  }));
}
$('record').onclick = () => App.record();
$('pick').onclick = () => App.pick();
$('now').onclick = () => show('work');

let nano = 'none';
async function checkNano() { nano = await ask('nanoStatus'); $('nano').hidden = nano !== 'download'; }
$('nanoGet').onclick = async () => {
  $('nanoGet').disabled = true; $('nanoGet').textContent = 'Downloading';
  const ok = await ask('nanoDownload'); $('nanoGet').disabled = false; $('nanoGet').textContent = 'Download';
  await checkNano(); toast(ok ? 'Gemini Nano is ready' : "Gemini Nano couldn't download. Try again on Wi-Fi.");
};

// ---------- Making a take ----------
const queue = []; let job = null, opening = 0;
function showNow() {
  $('now').hidden = !job && !opening; $('now').disabled = !job;
  if (!job && opening) { $('nowText').textContent = 'Copying your video'; document.querySelectorAll('.bar i').forEach(i => i.style.width = 0); }
  if (opening) $('empty').hidden = true;
}
/** Adds a take to the line. Only the one the person just brought in may change the screen. */
function add(t) { queue.push(t); if (job) { toast('Next in line, after this one'); if (screen === 'home') drawHome(); } else work(true); }
function crashed(id) {
  const t = id && list().find(t => t.id === id);
  if (!t) return;
  // Next time, make smaller ones.
  t.light = true; t.why = 'It was too much for your phone. Trying again makes smaller photos and clips.';
  App.writeMeta(id, JSON.stringify(t)); openTake(t);
}
const cell = (id, it) => { const c = el('button', 'cell', '<img alt="">' + (it.type === 'video' ? PLAY : it.best ? CROWN : '')); if (it.thumb) c.querySelector('img').src = url(id, it.thumb); c.setAttribute('aria-label', it.title); return c; };
function progress(p, text) {
  if (p != null) document.querySelectorAll('.bar i').forEach(i => i.style.width = p * 100 + '%');
  $('step').textContent = $('nowText').textContent = text;
}
async function work(front) {
  if (job || !queue.length) return;
  const t = queue.shift(), { id } = t, original = t.items.find(i => i.kind === 'original'), left = t.items.filter(i => i !== original);
  // Anything left from an earlier try is made again.
  if (left.length) App.removeFiles(id, left.flatMap(i => [i.name, i.thumb]).join(','));
  job = { ...t, title: '', done: false, why: '', items: [original] };
  let n = 0, src = null;
  App.working(id); $('arrivals').replaceChildren(); $('stop').disabled = false; progress(0.01, 'Opening your video'); showNow();
  if (front) show('work');
  try {
    writeMeta(job);
    const blob = await (await fetch(url(id, original.name))).blob();
    $('source').src = src = URL.createObjectURL(blob); if (screen === 'work') $('source').play().catch(() => {});
    if (nano === 'downloading') await checkNano();
    const r = await makeTake(blob, {
      progress, light: !!t.light,
      judge: nano === 'ready' ? async photos => readVerdict(await ask('nanoAsk', photos.map(p => p.slice(p.indexOf(',') + 1)).join('|'), JUDGE_PROMPT(photos.length)), photos.length) : null,
      emit: async it => {
        const base = String(++n).padStart(2, '0') + '-' + it.kind, item = { name: base + (it.type === 'photo' ? '.jpg' : '.mp4'), thumb: base + '-t.jpg', kind: it.kind, title: it.title, type: it.type, best: it.best };
        await write(id, item.name, it.blob); await write(id, item.thumb, it.thumb);
        job.items.splice(-1, 0, item); writeMeta(job);
        const c = cell(id, item); c.disabled = true; c.style.opacity = 1; $('arrivals').append(c); $('arrivals').scrollLeft = 1e6;
      },
    });
    if (job.items.length < 2) throw new Error('nothing');
    Object.assign(job, { title: r.title, nano: r.judged, done: true }); writeMeta(job);
    const done = job; job = null;
    if (r.failed.length) toast("Some items couldn't be made on this phone");
    if (screen === 'work' && !queue.length) openTake(done); else if (!r.failed.length) toast('Your take is ready');
  } catch (e) {
    console.warn('take failed', e?.stack || e);
    const t = job, m = e?.message || ''; job = null;
    const why = m === 'storage' ? 'Your phone is out of space.' : m === 'stopped' ? 'You stopped this one.' : m === 'nothing' ? 'Nothing could be made from that video.' : /^[A-Z].*\.$/.test(m) ? m : 'Something went wrong with that video.';
    // A video that's also in the gallery needn't stay here with nothing to show. A recording always stays.
    if (t.items.length < 2 && !t.camera) App.remove(id);
    else { t.why = why; App.writeMeta(id, JSON.stringify(t)); }
    if (m !== 'stopped') toast(why);
    if (screen === 'work' && !queue.length) show('home');
  }
  App.working(''); showNow(); $('source').removeAttribute('src'); $('source').load(); if (src) URL.revokeObjectURL(src);
  if (screen === 'home') drawHome();
  work(screen === 'work');
}
$('stop').onclick = async () => { if (await confirm('Stop making this take? What’s finished so far is kept.', 'Carry on', 'Stop')) { $('stop').disabled = true; $('step').textContent = 'Stopping'; stop(); } };

// ---------- Looking at a take ----------
function openTake(t) {
  show('take'); open = { t, i: -1 };
  $('takeTitle').textContent = t.title || when(t.created);
  $('film').replaceChildren(...t.items.map((it, i) => { const c = cell(t.id, it); c.onclick = () => $('pager').scrollTo({ left: i * $('pager').clientWidth, behavior: Math.abs(i - open.i) > 2 ? 'instant' : 'smooth' }); return c; }));
  $('unfinished').hidden = t.done !== false; $('unfinished').querySelector('p').textContent = t.why || 'The app was closed before this take was done.';
  clearPager(); $('pager').append(...t.items.map(() => el('div', 'page')));
  $('pager').scrollLeft = 0; turn(0);
}
function turn(i) {
  if (!open || i === open.i || !open.t.items[i]) return;
  open.i = i; const { t } = open, pages = $('pager').children;
  $('label').textContent = t.items[i].title;
  [...$('film').children].forEach((c, k) => c.setAttribute('aria-current', k === i));
  $('film').children[i].scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  t.items.forEach((it, k) => Math.abs(k - i) <= 1 ? fill(pages[k], t, it, k) : empty(pages[k]));
  for (const p of pages) { const v = p.querySelector('video'); if (v) p === pages[i] ? (v.currentTime = 0, v.play().catch(() => {})) : v.pause(); }
}
const clearPager = () => { [...$('pager').children].forEach(empty); $('pager').replaceChildren(); };
$('finish').onclick = () => { const { t } = open; show('home'); add(t); };
function empty(p) { if (p.dataset.src) URL.revokeObjectURL(p.dataset.src); p.dataset.src = ''; p.dataset.on = ''; p.replaceChildren(); }
async function fill(p, t, it, k) {
  if (p.dataset.on) return; p.dataset.on = 1;
  if (it.type === 'photo') { const i = el('img'); i.alt = it.title; i.src = url(t.id, it.name); return p.replaceChildren(i); }
  // Loaded whole, because Android can't serve part of a file to a page's video player.
  const src = URL.createObjectURL(await (await fetch(url(t.id, it.name))).blob());
  if (!p.dataset.on || !p.isConnected) return URL.revokeObjectURL(src);
  const v = el('video'); p.dataset.src = src; v.src = src; v.loop = it.kind !== 'original'; v.playsInline = true; v.controls = it.kind === 'original'; v.setAttribute('aria-label', it.title);
  p.replaceChildren(v); if (open?.i === k) v.play().catch(() => {});
}
$('pager').onscroll = () => turn(Math.round($('pager').scrollLeft / $('pager').clientWidth));
addEventListener('resize', () => { if (open) $('pager').scrollLeft = open.i * $('pager').clientWidth; });
$('share').onclick = () => App.share(open.t.id, open.t.items[open.i].name);
async function save(items) {
  const b = [$('save'), $('saveAll')], { t } = open; b.forEach(x => x.disabled = true);
  const names = (await ask('save', t.id, items.map(i => i.name).join(','), String(t.taken || t.created))).split(','); b.forEach(x => x.disabled = false);
  const done = items.filter(i => names.includes(i.name)), n = done.length; done.forEach(i => { i.saved = true; });
  if (n) App.writeMeta(t.id, JSON.stringify(t));
  toast(n === items.length ? (n === 1 ? 'Saved to your gallery' : `Saved ${n} items to your gallery`) : n ? `Saved ${n} of ${items.length}. Your phone may be low on space.` : "Couldn't save. Your phone may be low on space.");
}
/** A video that came from the gallery is there already, and so is anything saved before. */
const unsaved = t => t.items.filter(i => !i.saved && (i.kind !== 'original' || t.camera));
$('save').onclick = () => { const i = open.t.items[open.i]; i.saved ? toast('Already in your gallery') : save([i]); };
$('saveAll').onclick = () => { const all = unsaved(open.t); all.length ? save(all) : toast('Everything is already in your gallery'); };
$('bin').onclick = async () => { const { t } = open; if (await confirm('Delete this take? Anything you saved to your gallery stays there.', 'Keep', 'Delete')) { App.remove(t.id); show('home'); } };
$('ask').querySelectorAll('button').forEach(b => b.onclick = () => $('ask').close(b.value));

show('home');
if (!window.VideoEncoder || !window.VideoDecoder) toast('Update "Android System WebView" in the Play Store, then reopen this app.');
App.ready(); checkNano();
setTimeout(() => { if (!job) loadAI().catch(e => console.warn('AI', e)); }, 600);
