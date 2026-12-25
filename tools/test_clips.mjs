// Checks where a clip of a chosen moment begins and ends, and how other versions of the highlights are cut, on made-up times: node tools/test_clips.mjs
import { readFileSync } from 'node:fs';
const www = new URL('../app/src/main/assets/www/', import.meta.url), src = readFileSync(new URL('engine.js', www), 'utf8'), { beatOf, styleFor, TUNES } = await import(new URL('music.js', www));
const fn = name => { const m = new RegExp(`(?:export )?(function ${name}\\([\\s\\S]*?\\n})`).exec(src); if (!m) throw new Error('engine.js changed: ' + name); return m[1]; };
const line = start => { const a = src.indexOf(start); if (a < 0) throw new Error('engine.js changed: ' + start); return src.slice(a, src.indexOf('\n', a)); };
const E = new Function('beatOf', 'styleFor', ['stretchAt', 'busiest', 'cutPlan', 'lengths', 'noteMoments', 'readMoments', 'subjectOf'].map(fn).join('\n') + '\n' + [line('const clamp ='), line('const SIZES ='), line('const styleOf ='), line('const PETS ='), line('const LIVELY =')].join('\n') + ';return { stretchAt, busiest, cutPlan, lengths, noteMoments, readMoments, subjectOf }')(beatOf, styleFor);
let bad = 0, n = 0; const is = (what, ok, more = '') => { n++; if (!ok) { bad++; console.log('FAIL', what, more); } };

for (const start of [0, 0.4]) for (const long of [0.8, 1, 1.9, 5, 60]) for (const len of [1.2, 2]) for (let k = 0; k <= 20; k++) {
  const end = start + long, L = Math.min(len, long), at = start + long * k / 20, s = E.stretchAt(at, L, start, end), name = `${len} s at ${at.toFixed(2)} of ${start}-${end}`;
  is(name + ': all of it in the video', s.a >= start && s.b <= end + 1e-9 && Math.abs(s.b - s.a - L) < 1e-9, JSON.stringify(s)); is(name + ': the moment is in it', at >= s.a - 1e-9 && at <= s.b + 1e-9);
  if (at - L / 2 >= start && at + L / 2 <= end) is(name + ': in the middle', Math.abs((s.a + s.b) / 2 - at) < 1e-9);
}

let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647, shot = { shot: true };
/** What the cut was up to v0.1.42, to see that a take still gets the same. */
function before(frames, duration, end, beat, shots) {
  const fps = 30, len = Math.max(2, Math.round(Math.min(1.8, Math.max(1, duration / 6)) / beat)) * beat, clips = [], parts = [];
  while (clips.length < 4) { const s = E.busiest(frames, len, clips); if (!s) break; clips.push({ a: s.a, b: Math.min(s.b, end) }); }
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
// A lens that's covered at first, in a video too short to choose from.
for (const tune of Object.keys(TUNES)) {
  const dark = Array.from({ length: 60 }, (_, i) => ({ t: (i + 0.5) / 6, action: i < 12 ? 0.05 : 0.6, move: { amount: 0.03, x: 0.3, y: 0.6 }, faces: [], objects: [] }));
  const { parts } = E.cutPlan(dark, 10, 10, beatOf(tune), Array(3).fill(shot)); is(`${tune}: doesn't open on black`, parts.length > 1 && parts.every(p => p.shot || p.a > 1.5), JSON.stringify(parts.map(p => p.a)));
}
{ const old = E.readMoments('{"v":1,"frames":[[-1,0.9,0],[-0.5,0.9,0],[0.5,0.2,0],[1,0.2,0]],"start":-1.5,"end":2,"style":"calm"}'); is('old notes lose what was cut off', old.start === 0 && old.frames.length === 2 && old.frames[0].t === 0.5); }
for (const text of ['', '{', '{}', 'null', '{"v":2,"frames":[[0,0,0]],"start":0,"end":9,"style":"calm"}', '{"v":1,"frames":[],"start":0,"end":9,"style":"calm"}', '{"v":1,"frames":[[0,0,0]],"start":0,"end":9,"style":"waltz"}']) is('unusable notes give nothing: ' + text, E.readMoments(text) === null);
is('no two tunes have the same beat', new Set(Object.keys(TUNES).map(beatOf)).size === Object.keys(TUNES).length); is('a take itself only gets the three it always had', [0, 0.03, 0.1].map(styleFor).join() === 'calm,bright,lively');
console.log(`${early.moved} times the last photo is back on the beat, ${early.stuck} times there was no room`); is('both were tried', early.moved > 5 && early.stuck > 0, JSON.stringify(early)); console.log(`${later} plans had a moment that begins later`); console.log(`no longer version ${near.long} times, no shorter one ${near.short}, of ${films * 4}`); console.log(`${n - bad} of ${n} fine`); process.exit(bad ? 1 : 0);
