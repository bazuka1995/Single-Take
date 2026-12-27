// Checks where a clip of a chosen moment begins and ends, and how other versions of the highlights and those of pinned moments are cut, on made-up times: node tools/test_clips.mjs
import { readFileSync } from 'node:fs';
const www = new URL('../app/src/main/assets/www/', import.meta.url), src = readFileSync(new URL('engine.js', www), 'utf8'), { beatOf, styleFor, TUNES } = await import(new URL('music.js', www));
const fn = name => { const m = new RegExp(`(?:export )?(function ${name}\\([\\s\\S]*?\\n})`).exec(src); if (!m) throw new Error('engine.js changed: ' + name); return m[1]; };
const line = start => { const a = src.indexOf(start); if (a < 0) throw new Error('engine.js changed: ' + start); return src.slice(a, src.indexOf('\n', a)); };
const { TRAITS } = await import(new URL('taste.js', www));
const E = new Function('beatOf', 'styleFor', 'TRAITS', ['stretchAt', 'busiest', 'cutPlan', 'pinPlan', 'traitsOf', 'lengths', 'noteMoments', 'readMoments', 'subjectOf'].map(fn).join('\n') + '\n' + [line('const clamp ='), line('const SIZES ='), line('const styleOf ='), line('const PETS ='), line('const LIVELY ='), line('const isPet ='), line('const isAlive ='), line('const MOVED ='), line('const isMoving =')].join('\n') + ';return { stretchAt, busiest, cutPlan, pinPlan, lengths, noteMoments, readMoments, subjectOf }')(beatOf, styleFor, TRAITS);
let bad = 0, n = 0; const is = (what, ok, more = '') => { n++; if (!ok) { bad++; console.log('FAIL', what, more); } };

for (const start of [0, 0.4]) for (const long of [0.8, 1, 1.9, 5, 60]) for (const len of [1.2, 2]) for (let k = 0; k <= 20; k++) {
  const end = start + long, L = Math.min(len, long), at = start + long * k / 20, s = E.stretchAt(at, L, start, end), name = `${len} s at ${at.toFixed(2)} of ${start}-${end}`;
  is(name + ': all of it in the video', s.a >= start && s.b <= end + 1e-9 && Math.abs(s.b - s.a - L) < 1e-9, JSON.stringify(s)); is(name + ': the moment is in it', at >= s.a - 1e-9 && at <= s.b + 1e-9);
  if (at - L / 2 >= start && at + L / 2 <= end) is(name + ': in the middle', Math.abs((s.a + s.b) / 2 - at) < 1e-9);
}

let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647, shot = { shot: true };
/** What the cut was up to v0.1.42, but for the room it leaves between moments since, to see that a take still gets the same. */
function before(frames, duration, end, beat, shots) {
  const fps = 30, len = Math.max(2, Math.round(Math.min(1.8, Math.max(1, duration / 6)) / beat)) * beat, clips = [], parts = [];
  const choose = room => { const got = []; while (got.length < 4) { const s = E.busiest(frames, len, got, room); if (!s) break; got.push({ a: s.a, b: Math.min(s.b, end) }); } return got.filter(c => c.b - c.a > 0.6); };
  const apart = choose(Math.min(4, Math.max(0, (duration - 4 * len) / 4))), close = choose(0), cut = l => l.map(c => { const k = dim(frames, c); return k > 1 ? { ...c, a: Math.max(c.a, c.b - Math.floor((c.b - inside(frames, c)[k].t) / beat + 1e-6) * beat) } : c; }).filter(c => c.b - c.a > 0.6), sum = l => cut(l).reduce((n, c) => n + c.b - c.a, 0);
  clips.push(...(cut(apart).length === cut(close).length && Math.abs(sum(apart) - sum(close)) < 0.4 ? apart : close));
  const photos = shots.slice(0, 3); let nth = 0;
  for (const c of clips.filter(c => c.b - c.a > 0.6).sort((a, b) => a.a - b.a)) { c.nth = nth++; parts.push(c); const shot = photos.shift(); if (shot) parts.push({ shot, a: 0, b: 2 * beat }); }
  let total = 0; for (const p of parts) { p.n = Math.max(1, Math.round((p.b - p.a) * fps)); p.at = total; total += p.n / fps; }
  return { parts, total, len, nth };
}
/** How many frames a moment begins with that are black or a blur. */
const inside = (frames, p) => frames.filter(f => f.t >= p.a && f.t < p.b), dim = (frames, p) => { const top = Math.max(...frames.map(f => f.action)); return inside(frames, p).findIndex(f => f.action >= 0.1 * top); };
const near = { short: 0, long: 0 }; let films = 0, later = 0; const early = { moved: 0, stuck: 0 };
for (const long of [5, 6, 8, 10, 15, 20, 30, 60, 180]) for (const photos of [0, 3, 5]) for (let k = 0; k < 8; k++) {
  const count = Math.min(400, Math.round(long * 6)), start = k % 2 * 0.4, end = start + long, amount = 0.01 + 0.015 * k;
  const frames = Array.from({ length: count }, (_, i) => ({ t: start + (i + 0.5) * long / count, action: random(), move: { amount, x: 0.3, y: 0.6 }, faces: random() < 0.3 ? [{ x: 0.2, y: 0.1, w: 0.2, h: 0.3 }] : [], objects: [] }));
  const text = E.noteMoments({ frames }, { start, end }), m = E.readMoments(text), shots = Array(photos).fill(shot), name = `${long} s, ${photos} photos, ${k}`; films++;
  is(name + ': small enough to keep', text.length < 26000, text.length); is(name + ': same subjects after keeping them', m.frames.every((f, i) => { const s = E.subjectOf(frames[i]); return s ? Math.abs(s.x - f.about.x) + Math.abs(s.h - f.about.h) < 1e-3 : !f.about; }));
  for (const tune of Object.keys(TUNES)) {
    const beat = beatOf(tune), same = E.cutPlan(frames, long, end, beat, shots), kept = E.cutPlan(m.frames, m.end - m.start, m.end, beat, shots), all = E.lengths(m, tune, photos);
    const old = before(frames, long, end, beat, shots), late = old.parts.some(p => !p.shot && dim(frames, p) > 1);
    // A photo used to come off the beat after a moment that the end of the video had cut off. That moment now begins earlier, if there's room.
    const off = !late && old.parts.find((p, i) => !p.shot && old.parts[i + 1]?.shot && Math.abs((p.b - p.a) / beat - Math.round((p.b - p.a) / beat)) > 0.01); if (off) {
      const i = old.parts.indexOf(off), p = same.parts[i], need = (Math.ceil((off.b - off.a) / beat) - (off.b - off.a) / beat) * beat;
      // Not over the moment before it, nor onto black.
      const top = Math.max(...frames.map(f => f.action)), room = frames.some(f => f.t < off.a && f.t > off.a - need - 0.1 && f.action < 0.1 * top) ? 0 : off.a - (old.parts.slice(0, i).reverse().find(q => !q.shot)?.b ?? frames[0].t); early[room >= need ? 'moved' : 'stuck']++;
      is(`${name}, ${tune}: a moment cut off by the end begins earlier`, p.b === off.b && Math.abs(off.a - p.a - (room >= need && need > 0.02 ? need : 0)) < 1e-6, JSON.stringify([off, p, room, need]));
      const rest = ps => JSON.stringify(ps.map((q, j) => j === i ? 0 : [q.a, q.b, q.n, q.nth])); is(`${name}, ${tune}: and the rest is as it was`, rest(same.parts) === rest(old.parts));
    }
    else if (!late) is(`${name}, ${tune}: as it always was`, JSON.stringify(same) === JSON.stringify(old));
    // A moment that begins dull begins later, by whole beats, and nothing else changes.
    else { later++; const now = same.parts.filter(p => !p.shot); is(`${name}, ${tune}: as it always was, but for a dull beginning`, old.parts.filter(p => !p.shot).every(o => {
      const p = now.find(p => p.b === o.b), k = dim(frames, o); if (k < 2) return p?.a === o.a; const by = p && (p.a - o.a) / beat; return p ? by > 0 && dim(frames, p) < 2 && (p.b < end ? Math.abs(by - Math.round(by)) < 1e-6 : true) : o.b - inside(frames, o)[k].t < Math.max(beat, 0.6) + beat;
    }), JSON.stringify([old.parts, same.parts].map(l => l.map(p => [p.a, p.b])))); }
    is(`${name}, ${tune}: the same from what was kept`, same.parts.length === kept.parts.length && same.parts.every((p, i) => Math.abs(p.a - kept.parts[i].a) < 1e-3 && Math.abs(p.n - kept.parts[i].n) <= 1));
    for (const size of ['short', 'long']) if (all[size] == null) near[size]++; else is(`${name}, ${tune}: ${size} really is`, size === 'short' ? all.short <= 0.8 * all.usual : all.long >= 1.2 * all.usual);
    if (long >= 20 && photos) is(`${name}, ${tune}: there's room for a long one`, all.long != null);
    if (long > 5) is(`${name}, ${tune}: there's always a short one`, all.short != null, JSON.stringify(all));
    for (const size of ['short', 'usual', 'long']) {
      const { parts } = E.cutPlan(m.frames, long, m.end, beat, shots, size), clips = parts.filter(p => !p.shot).sort((a, b) => a.a - b.a);
      is(`${name}, ${tune}, ${size}: nothing twice`, clips.every((c, i) => !i || c.a >= clips[i - 1].b - 1e-6)); is(`${name}, ${tune}, ${size}: inside the video`, clips.every(c => c.a >= start && c.b <= end + 1e-6));
      // Each cut falls on a beat of the music, to within what rounding to frames can add up to. The last moment may be cut off by the end of the video.
      const cut = parts.findIndex(p => Math.abs((p.b - p.a) / beat - Math.round((p.b - p.a) / beat)) > 0.01);
      is(`${name}, ${tune}, ${size}: cut on the beat`, parts.slice(0, cut < 0 ? undefined : cut + 1).every(p => Math.abs(p.at / beat - Math.round(p.at / beat)) * beat < 0.02), parts.map(p => (p.at / beat).toFixed(2)).join(' '));
    }
  }
}
// The lens covered for any part of the first two seconds, and moments that aren't all as good.
for (const tune of Object.keys(TUNES)) for (const size of ['short', 'usual', 'long']) for (const long of [5, 5.5, 7, 8, 9, 12]) for (const dark of [0.4, 0.8, 1, 1.3, 1.6, 2]) for (let k = 0; k < 4; k++) {
  const frames = Array.from({ length: Math.round(long * 6) }, (_, i) => ({ t: (i + 0.5) / 6, action: (i + 0.5) / 6 < dark ? 0.02 * random() : 0.3 + 0.7 * random(), move: { amount: 0.03, x: 0.3, y: 0.6 }, faces: [], objects: [] }));
  const { parts } = E.cutPlan(frames, long, long, beatOf(tune), Array(3).fill(shot), size); is(`${tune}, ${size}, dark for ${dark} of ${long} s: opens on a picture`, parts.length > 1 && !parts[0].shot && parts.every(p => p.shot || dark - p.a < 0.34), JSON.stringify(parts.map(p => p.a)));
}
// A long video's moments aren't one stretch cut in pieces if another part is nearly as good, but a part that's a lot worse doesn't get in for that.
{
  const film = (level, long = 30) => { const frames = Array.from({ length: long * 6 }, (_, i) => ({ t: (i + 0.5) / 6, action: level((i + 0.5) / 6), move: { amount: 0.03, x: 0.3, y: 0.6 }, faces: [], objects: [] })); return E.cutPlan(frames, long, long, 0.5, []).parts; };
  const touch = parts => parts.slice(1).filter((p, i) => p.a - parts[i].b < 0.4).length;
  is('moments: not all from one stretch', touch(film(t => t > 4 && t < 14 ? 1 : 0.95)) === 0, JSON.stringify(film(t => t > 4 && t < 14 ? 1 : 0.95).map(p => p.a)));
  const burst = film(t => t > 4 && t < 14 ? 1 : 0.6); is('moments: the good stretch still wins from a dull rest', burst.length === 4 && burst.every(p => p.a > 3.5 && p.b < 14.5), JSON.stringify(burst.map(p => p.a)));
  // It gets worse and worse from 7 s on, faster or slower. So right after the one before, or a good deal later, but not a few frames later.
  is('moments: no skipping a few frames', [0, 0.011, 0.012, 0.014, 0.016, 0.02, 0.1].map(k => E.busiest(Array.from({ length: 180 }, (_, i) => ({ t: i / 6, action: i / 6 < 5 ? 0 : 1 - k * Math.max(0, i / 6 - 7) ** 2 })), 2, [{ a: 5, b: 7 }], 4).a - 7).every(gap => gap < 1e-6 || gap >= 1));
  is('moments: a short video still has four', film(t => t % 3 / 3, 8).length === 4);
}
// The best photos, but in the order they were taken, so that the film doesn't jump back. Without times they stay as they were.
{
  const frames = Array.from({ length: 180 }, (_, i) => ({ t: (i + 0.5) / 6, action: 0.5 + 0.5 * Math.sin(i / 9), move: { amount: 0.03, x: 0.3, y: 0.6 }, faces: [], objects: [] })), of = ts => ts.map((t, i) => ({ i, f: { t } }));
  const seen = (shots, size, long = 30) => E.cutPlan(frames.slice(0, long * 6), long, long, 0.5, shots, size).parts.filter(p => p.shot).map(p => p.shot.i).join();
  is('photos: the best three, by time', seen(of([20, 12, 3, 1, 2])) === '2,1,0', seen(of([20, 12, 3, 1, 2]))); is('photos: the best two in a short one', seen(of([20, 12, 3, 1, 2]), 'short') === '1,0');
  for (let k = 0; k < 300; k++) for (const size of ['short', 'usual', 'long']) {
    const shots = of(Array.from({ length: 5 }, () => random() * 30)), { parts } = E.cutPlan(frames, 30, 30, 0.5, shots, size), all = parts.filter(p => p.shot).map(p => p.shot.f.t), most = { short: 2, usual: 3, long: 5 }[size], name = `photos: ${size}, ${shots.map(s => s.f.t.toFixed(1))}`;
    is(name + ': all of them, by time', all.length === Math.min(most, parts.filter(p => !p.shot).length) && all.every((t, i) => !i || t >= all[i - 1]) && !parts.some((p, i) => p.shot && (!i || parts[i - 1].shot)));
    // Only where several follow the same moment does one come before a later moment than its own.
    is(name + ': the last one after what it followed', all.at(-1) < parts[0].a || parts.slice(parts.findLastIndex(p => p.shot)).every(p => p.shot || p.a > all.at(-1)), JSON.stringify(parts.map(p => p.shot ? [p.shot.f.t] : p.a)));
  }
  is('photos: without times as given', seen(of([20, undefined, 3])) === '0,1,2'); const { parts } = E.cutPlan(frames.slice(0, 15), 2.5, 2.5, 0.5, of([2, 1, 0.5]), 'usual');
  is('photos: with two moments it is the best two', parts.filter(p => p.shot).map(p => p.shot.i).join() === '1,0', JSON.stringify(parts.map(p => [p.a, p.shot?.i])));
}
// A lens that's covered at first, in a video too short to choose from.
for (const tune of Object.keys(TUNES)) {
  const dark = Array.from({ length: 60 }, (_, i) => ({ t: (i + 0.5) / 6, action: i < 12 ? 0.05 : 0.6, move: { amount: 0.03, x: 0.3, y: 0.6 }, faces: [], objects: [] }));
  const { parts } = E.cutPlan(dark, 10, 10, beatOf(tune), Array(3).fill(shot)); is(`${tune}: doesn't open on black`, parts.length > 1 && parts.every(p => p.shot || p.a > 1.5), JSON.stringify(parts.map(p => p.a)));
}
// Pinned moments: every one is in the film, all of it in whole beats, in order and nothing twice. `min` is the shortest video that films are made of.
const min = Number(/const FILM = ([\d.]+)/.exec(src)[1]); let joined = 0, alone = 0;
for (const tune of Object.keys(TUNES)) for (const start of [0, 0.4]) for (const long of [min, 6, 9, 15, 30, 60, 180]) for (let count = 1; count <= 8; count++) for (let k = 0; k < 6; k++) {
  // Anywhere, at both ends, or as close together as they can be.
  const end = start + long, beat = beatOf(tune), pins = Array.from({ length: count }, (_, i) => k === 0 ? start + 0.3 * i : k === 1 ? end - 0.3 * i : k === 2 && count > 1 ? start + long * i / (count - 1) : start + long * random()), shots = pins.map((t, i) => k === 5 && i % 2 ? null : { of: t });
  const { parts, total } = E.pinPlan(pins, start, end, beat, shots), clips = parts.filter(p => !p.shot), photos = parts.filter(p => p.shot), name = `pins ${tune}, ${start}-${end}: ${pins.map(t => t.toFixed(2))}`, whole = (p, i) => i === parts.length - 1 || Math.abs((p.b - p.a) / beat - Math.round((p.b - p.a) / beat)) < 0.01;
  is(name + ': each pin once', clips.flatMap(c => c.pins).sort((a, b) => a - b).join() === [...pins].sort((a, b) => a - b).join()); is(name + ': and really in its stretch', clips.every(c => c.pins.every(t => t >= c.a - 1e-9 && t <= c.b + 1e-9)), JSON.stringify(clips));
  is(name + ': all in the video', clips.every(c => c.a >= start - 1e-9 && c.b <= end + 1e-9 && c.b - c.a > 0.6)); is(name + ': in order, nothing twice', clips.every((c, i) => !i || c.a >= clips[i - 1].b + beat - 1e-5));
  is(name + ': cut on the beat', parts.every((p, i) => whole(p, i) && Math.abs(p.at / beat - Math.round(p.at / beat)) * beat < 0.02), parts.map(p => (p.at / beat).toFixed(2)).join(' ')); is(name + ': whole frames', parts.every(p => Number.isInteger(p.n) && p.n > 0) && Math.abs(total * 30 - parts.reduce((n, p) => n + p.n, 0)) < 1e-6);
  is(name + ': photos only of what was just seen, at most four, never two in a row', photos.length <= 4 && photos.every(p => { const q = parts[parts.indexOf(p) - 1]; return q && !q.shot && q.pins.includes(p.shot.of); }));
  is(name + ': not too short, nor too long', total >= Math.min(3, long) && total < Math.min(long, 25) + 8 * beat + 0.1, total.toFixed(1)); joined += clips.length < count; alone += clips.length === count;
}
is('some were joined, some weren\'t', joined > 100 && alone > 100); is('one pin gets a longer stretch than each of eight', E.pinPlan([10], 0, 20, 0.5, []).len > 1.5 * E.pinPlan([1, 3, 5, 7, 9, 11, 13, 15], 0, 20, 0.5, []).len);
// Moments that can have a stretch each do, rather than all of the video in one piece: shorter ones if need be. Close together they still give a film of a few seconds.
for (const tune of Object.keys(TUNES)) {
  const plan = (pins, long) => E.pinPlan(pins, 0, long, beatOf(tune), []).parts, spread = (n, long) => Array.from({ length: n }, (_, i) => (i + 0.5) * long / n);
  for (const [n, long] of [[2, 10], [3, 10], [4, 10], [5, 10], [4, 8]]) is(`${tune}: ${n} pins in ${long} s are ${n} stretches`, plan(spread(n, long), long).length === n, JSON.stringify(plan(spread(n, long), long)));
  let all = 0; for (let k = 0; k < 500; k++) { const pins = []; while (pins.length < 4) { const t = random() * 10; if (pins.every(p => Math.abs(p - t) >= 0.3)) pins.push(t); } all += plan(pins, 10).reduce((s, p) => s + p.b - p.a, 0) > 9.5; }
  is(`${tune}: four of them hardly ever give the whole video back`, all < 5, all); const near = plan([5, 5.4, 5.8], 10); is(`${tune}: close together they make one stretch of 4 to 6 s`, near.length === 1 && near[0].b - near[0].a > 3.9 && near[0].b - near[0].a < 6, JSON.stringify(near)); is(`${tune}: two that just fit apart are two`, plan([2, 5], 10).length === 2);
}
// What the notes say of each moment, for learning. The AI didn't look at every frame.
{
  const face = { x: 0.4, y: 0.3, w: 0.2, h: 0.3, smile: 0.876, facing: 0.5 }, cat = { label: 'cat', score: 0.8, x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, frames = Array.from({ length: 400 }, (_, i) => ({ t: (i + 0.5) / 6, action: 0.123456, move: { amount: 0.03 }, own: i === 10 ? 0.02 : 0, faces: i === 5 ? [face] : [], objects: i === 10 ? [cat] : [], seen: i % 5 === 0 }));
  const text = E.noteMoments({ frames }, { start: 0, end: 66.7 }), m = E.readMoments(text); is('looks: only where the AI looked, and small enough', m.looks.length === 80 && text.length < 26000, `${m.looks.length} ${text.length}`);
  is('looks: someone smiling', JSON.stringify(m.looks[1]) === '[0.92,[0.88,0.5,1,1,0,0.24,0.25,0]]', JSON.stringify(m.looks[1])); is('looks: a cat that moves', JSON.stringify(m.looks[2]) === '[1.75,[0,0,0,0,1,0.5,0,0.45]]', JSON.stringify(m.looks[2]));
  for (const looks of ['7', '{}', '[[1,2]]', '[[0,0,0,0,0,0,0,0,"x"]]', '[null]']) { const got = E.readMoments(text.replace(/"looks":\[\[.*?\]\]/, `"looks":${looks}`)); is('looks that make no sense are left out: ' + looks, got?.looks.length === 0 && got.frames.length === 400); }
}
is('notes from before there were pins still work', E.readMoments('{"v":1,"frames":[[0.5,0.2,0],[1,0.2,0]],"start":0,"end":2,"style":"calm"}')?.looks.length === 0);
{ const old = E.readMoments('{"v":1,"frames":[[-1,0.9,0],[-0.5,0.9,0],[0.5,0.2,0],[1,0.2,0]],"start":-1.5,"end":2,"style":"calm"}'); is('old notes lose what was cut off', old.start === 0 && old.frames.length === 2 && old.frames[0].t === 0.5); }
for (const text of ['', '{', '{}', 'null', '{"v":2,"frames":[[0,0,0]],"start":0,"end":9,"style":"calm"}', '{"v":1,"frames":[],"start":0,"end":9,"style":"calm"}', '{"v":1,"frames":[[0,0,0]],"start":0,"end":9,"style":"waltz"}']) is('unusable notes give nothing: ' + text, E.readMoments(text) === null);
is('no two tunes have the same beat', new Set(Object.keys(TUNES).map(beatOf)).size === Object.keys(TUNES).length); is('a take itself only gets the three it always had', [0, 0.03, 0.1].map(styleFor).join() === 'calm,bright,lively');
console.log(`${early.moved} times the last photo is back on the beat, ${early.stuck} times there was no room`); is('both were tried', early.moved > 5 && early.stuck > 0, JSON.stringify(early)); console.log(`${later} plans had a moment that begins later`); console.log(`no longer version ${near.long} times, no shorter one ${near.short}, of ${films * 4}`); console.log(`${n - bad} of ${n} fine`); process.exit(bad ? 1 : 0);
