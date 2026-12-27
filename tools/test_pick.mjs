// Checks what counts as something happening, and as nearly the same photo, and how what the person pins leans the choice, on made-up frames: node tools/test_pick.mjs
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../app/src/main/assets/www/engine.js', import.meta.url), 'utf8');
const part = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); if (a < 0 || b < 0) throw new Error('engine.js changed: ' + from); return src.slice(a, b); };
const line = start => { const a = src.indexOf(start); if (a < 0) throw new Error('engine.js changed: ' + start); return src.slice(a, src.indexOf('\n', a) + 1); };
const { ownMove, compare, isCalm, alike, pickBest } = new Function('clamp', (part('const PETS', 'const isPet') + part('/** How much light and dark', 'const LOOK') + part('/** The share of the picture', 'function score') + part('/** A quarter of the size', '/** Sharpness at the size the canvas')).replace(/export /g, '') + ';return { ownMove, compare, isCalm, alike, pickBest }')((v, a = 0, b = 1) => Math.min(b, Math.max(a, v)));

const W = 192, H = 108, at = (x, y) => 120 + 45 * Math.sin(x / 9) * Math.cos(y / 7) + 30 * Math.sin((x + 2 * y) / 23) + 12 * Math.sin(x / 2.3 + y / 3.1);
/** A scene seen with the camera moved by dx, dy and turned a little, and a bright square at `box` that isn't part of it. */
function frame(dx, dy, turn = 0, box = null, half = 11) {
  const l = new Float32Array(W * H); let sum = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = x + dx + turn * (y - H / 2), Y = y + dy - turn * (x - W / 2); let v = at(X, Y);
    if (box && Math.abs(X - box[0]) < half && Math.abs(Y - box[1]) < half) v = 245;
    sum += l[y * W + x] = v;
  }
  return { m: { l, w: W, h: H, mean: sum / l.length }, faces: [], objects: [] };
}
const film = (n, f) => { const a = Array.from({ length: n }, (_, i) => f(i)); a.forEach((x, i) => { x.own = i ? ownMove(a[i - 1].m, x.m) : 0; x.move = i ? compare(a[i - 1].m, x.m) : { amount: 0 }; }); return a; };
const shake = i => [3 * Math.sin(i * 1.3), 2.5 * Math.cos(i * 1.7), 0.01 * Math.sin(i)], step = 1 / 6;
const still = film(30, () => frame(0, 0)), shaken = film(30, i => frame(...shake(i))), pan = film(30, i => frame(i * 3, 0)), lively = film(30, i => frame(...shake(i), [30 + i * 4, 55]));
const face = (smile, eyes = 1) => ({ x: 0.4, y: 0.3, w: 0.2, h: 0.3, smile, eyes, facing: 1 }), withFace = f => ({ ...frame(0, 0), faces: [f] }), person = x => ({ ...frame(0, 0), objects: [{ label: 'person', score: 0.7, x, y: 0.4, w: 0.05, h: 0.2 }] });
let bad = 0;
const is = (what, got, want) => { if (got !== want) bad++; console.log(got === want ? 'ok  ' : 'FAIL', what); };
is('nothing happens: held still', isCalm(still, step), true); is('nothing happens: shaken', isCalm(shaken, step), true); is('nothing happens: slow pan', isCalm(pan, step), true);
is('something moves, shaken', isCalm(lively, step), false); is('a small ball rolls past', isCalm(film(30, i => frame(...shake(i), [30 + i * 4, 55], 3)), step), false); is('someone sits still', isCalm(still.map(f => ({ ...f, faces: [face(0)] })), step), false);
is('a stray face in one frame', isCalm(still.map((f, i) => i === 9 ? { ...f, faces: [face(0)] } : f), step), true);
is('same photo: shaken', alike(shaken[0], shaken[7]), true); is('different: something moved', alike(lively[0], lively[20]), false); is('different: panned away', alike(pan[0], pan[25]), false);
is('different: a smile', alike(withFace(face(0)), withFace(face(0.9))), false); is('different: a blink', alike(withFace(face(0, 1)), withFace(face(0, 0.2))), false); is('same face', alike(withFace(face(0.5)), withFace(face(0.6))), true);
is('different: someone small has walked on', alike(person(0.1), person(0.7)), false);
const dim = f => { const l = f.m.l.map(v => v * 0.2); return { ...f, m: { ...f.m, l, mean: f.m.mean * 0.2, contrast: undefined } }; }, dark = film(30, i => dim(frame(...shake(i), [30 + i * 4, 55])));
is('something moves in the dark', isCalm(dark, step), false); is('different in the dark', alike(dark[0], dark[20]), false); is('nothing happens in the dark', isCalm(film(30, i => dim(frame(...shake(i)))), step), true);
const thing = (label, score) => still.map(f => ({ ...f, objects: [{ label, score, x: 0, y: 0, w: 1, h: 0.95 }] }));
is('a dog filling the picture', isCalm(thing('dog', 0.8), step), false); is('a floor taken for a zebra', isCalm(thing('zebra', 0.8), step), true);
is('different: someone small has come in', alike(frame(0, 0), person(0.4)), false);
const smiles = Array.from({ length: 54 }, (_, i) => ({ ...withFace(face(0.9, i % 9 === 4 ? 0.1 : 1)), t: i / 6, score: i % 9 === 4 ? 0.6 : 0.92 }));
is('a blink is not added to a steady smile', pickBest(smiles, 6).every(f => f.score > 0.9), true);
const swept = lively.map(f => ({ ...f, own: 0.01, move: { amount: 0.12 } }));
is('walking past things', isCalm(swept, step), true); is('something moves while walking', isCalm(swept.map(f => ({ ...f, own: 0.03 })), step), false); is('a small thing crosses while panning', isCalm(swept.map(f => ({ ...f, own: 0.0139 })), step), false);
/** A still street seen by a lens that turns sideways as well, by `yaw` and `tilt`, as fast as a hand swings it. Its lines are hard, and slant as it turns. */
const turned = (yaw, tilt, box = null) => {
  const l = new Float32Array(W * H), F = 0.6 * W, c = Math.cos(tilt), s = Math.sin(tilt); let sum = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0; for (const [i, j] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) {
      const X = x + i - W / 2, Y = (y + j - H / 2) * c + F * s, Z = F * c - (y + j - H / 2) * s, a = Math.atan2(X, Z) + yaw, b = Y / Math.hypot(X, Z);
      v += (Math.floor(a / 0.11) * 7 + Math.floor(b / 0.09) * 5) % 4 * 45 + 40 + 8 * Math.sin(a * 60);
      if (box && Math.abs(a - box[0]) < 0.13 && Math.abs(b - box[1]) < 0.16) v += 200 - ((Math.floor(a / 0.11) * 7 + Math.floor(b / 0.09) * 5) % 4 * 45 + 40 + 8 * Math.sin(a * 60));
    }
    sum += l[y * W + x] = v / 4;
  }
  return { m: { l, w: W, h: H, mean: sum / l.length }, faces: [], objects: [] };
};
for (const [name, yaw, tilt] of [['sideways', 0.07, 0], ['up', 0, 0.05], ['both', 0.05, 0.04]]) {
  is('looking around a still street: ' + name, isCalm(film(18, i => turned(i * yaw, i % 6 * tilt - 0.1)), step), true);
  is('and something crosses it: ' + name, isCalm(film(18, i => turned(i * yaw, i % 6 * tilt - 0.1, [i * yaw + 0.05 * i - 0.4, 0])), step), false);
}
const pocket = film(18, i => frame(i * 997 % 4001, i * 613 % 3001, i % 3 * 0.7));
is('a phone taken out of a pocket: nothing fits, so that is nothing', isCalm(pocket, step), true);
/** Held in place, but for a little shake, while something as high as most of the picture goes by in a second and a half. */
const bus = film(30, i => {
  const f = frame(0.6 * Math.sin(i * 1.3), 0.5 * Math.cos(i * 1.7)), { l } = f.m, at = -230 + (i - 9) * 47; let sum = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = x - at; if (y > 6 && y < 104 && u >= 0 && u < 230) l[y * W + x] = y > 20 && y < 50 && u % 26 > 3 ? 35 : y > 58 && y < 65 ? 90 : 225; sum += l[y * W + x]; }
  f.m.mean = sum / l.length; return f;
});
is('a bus goes by close to a phone held in place: it does change most of the picture', bus.filter(f => f.own > 0.15 && f.move.amount > 0.09).length > 4, true); is('and that is something', isCalm(bus, step), false);
/** Held still over plain ground with a few marks far away, and a small ball that rolls for two seconds. */
const ground = i => {
  const l = new Float32Array(W * H), at = 10 + 3 * (i - 9); let sum = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 130 + 0.1 * x; if (y < 30) v += (x >> 3) % 2 * 60; if (i >= 9 && i < 21) { const k = Math.min(1, Math.max(0, 3 - Math.hypot(x - at, y - 80))); v = v * (1 - k) + 40 * k; } sum += l[y * W + x] = v; }
  return { m: { l, w: W, h: H, mean: sum / l.length }, faces: [], objects: [] };
};
is('a small ball rolls over plain ground', isCalm(film(30, ground), step), false);
is('someone far back for a moment', isCalm(film(72, i => ({ ...frame(0, 0), objects: i > 30 && i < 37 ? person(0.5).objects : [] })), step), true);
is('a sleeping baby for two seconds', isCalm(film(180, i => i > 60 && i < 73 ? withFace(face(0, 0)) : frame(0, 0)).map(f => ({ ...f, own: 0 })), step), false);
const passing = o => film(72, i => ({ ...frame(0, 0), objects: i > 30 && i < 40 ? [{ x: 0.2, y: 0.3, w: 0.5, h: 0.5, ...o }] : [] }));
is('a cat close by for a moment', isCalm(passing({ label: 'cat', score: 0.7 }), step), false); is('a sofa taken for a person', isCalm(passing({ label: 'person', score: 0.55 }).map((f, i) => i > 36 ? { ...f, objects: [] } : f), step), true);
const views = Array.from({ length: 30 }, (_, i) => ({ ...frame(i * 9, 0), t: i / 6, score: 0.9 }));
is('never more photos than asked for', pickBest(views, 2).length, 2);
const { wideShare } = new Function((part('const PETS', 'const isPet') + part('/** Finders can take', '/** Whether there') + part('/**\n * How much of a wide picture', '/** Opens it.')).replaceAll('export ', '') + 'return { wideShare };')();
const someone = (y, h, score = 0.6) => ({ label: 'person', score, x: 0.4, w: 0.2, y, h }), share = (seen, W = 1080, H = 1920, faces = 0) => +wideShare(seen, W, H, faces).toFixed(2);
is('a wide view loses its bottom quarter', share([]), 0.75); is('but not held sideways', share([], 1920, 1080), 1); is('nor in a 3:4 video', share([], 1080, 1440), 1);
is('someone standing in it keeps their feet', share([someone(0.3, 0.6)]), 1); is('legs at the very bottom', share([someone(0.8, 0.2, 0.32)]), 0.75);
is('legs a little higher', share([someone(0.7, 0.3, 0.32)]), 0.69); is('too much of the legs', share([someone(0.55, 0.45, 0.32)]), 0); is('unless there is a face', share([someone(0.55, 0.45, 0.32)], 1080, 1920, 1), 0.75);
is('a child low in the picture', share([someone(0.65, 0.26, 0.82)]), 1); is('a child at the very bottom', share([someone(0.65, 0.33, 0.86)]), 1);
is('a dog lying there', share([{ ...someone(0.6, 0.3, 0.8), label: 'dog' }]), 1); is('a child held sideways', share([someone(0.54, 0.42, 0.84)], 1920, 1080), 1);
is('legs it is a little surer of', share([someone(0.57, 0.43, 0.47)]), 0);
{ const near = frame(0, 0), far = { ...near, m: { ...near.m, l: near.m.l.map((v, i) => v + ((i % W) > 60 && (i % W) < 80 ? 26 : 0)), quarter: null } }; is('a small change is another photo', alike(near, far), false); is('but not another wide view', alike(near, far, 2), true); }
const lit = (dx, dy, more = {}) => { const f = frame(dx, dy); return { ...f, m: { ...f.m, l: f.m.l.map((v, i) => v + ((i % W) > 60 && (i % W) < 80 ? 26 : 0)) }, ...more }; }, spot = frame(0, 0);
is('same place, the light a little different', alike(spot, lit(8, 4)), true); is('the same, further along', alike(spot, lit(20, 4)), false); is('the same, but something moves', alike(spot, lit(8, 4, { own: 0.03, move: { amount: 0.05 } })), false);
is('the same, but perhaps someone is there', alike(spot, lit(8, 4, { objects: [{ label: 'person', score: 0.4, x: 0.3, y: 0.3, w: 0.1, h: 0.3 }] })), false); is('the same spot after a swing', alike({ ...spot, move: { amount: 0.13 } }, lit(0, 0, { move: { amount: 0.13 } })), true); is('the same spot, standing still', alike({ ...spot, move: { amount: 0.01 } }, lit(0, 0, { move: { amount: 0.01 } })), false);
is('the same, but something moved in between', alike({ ...spot, moves: 2 }, lit(8, 4, { moves: 3 })), false); is('the same with a face', alike({ ...spot, faces: [face(0)] }, lit(8, 4, { faces: [face(0)] })), false);
is('a sofa there', share([{ ...someone(0.55, 0.45), label: 'couch' }]), 0.75);
const { score, busiest } = new Function('clamp', (part('const median', '// ---------- Opening') + part('function score', '/** A quarter of the size') + part('/** The most eventful', '/** Two seconds at')).replaceAll('export ', '') + ';return { score, busiest }')((v, a = 0, b = 1) => Math.min(b, Math.max(a, v)));
/** Where the liveliest second starts, when from 1 to 2 s the picture changes a lot but is `sharp` instead of 1000. From 4 to 5 s it changes less. */
const liveliest = (sharp, extra) => { const a = Array.from({ length: 48 }, (_, i) => ({ t: i / 6, m: { sharp: i > 5 && i < 12 ? sharp : 1000, light: 0.5, clip: 0, colour: 0.2 }, move: { amount: i > 5 && i < 12 ? 0.2 : i > 23 && i < 30 ? 0.1 : 0.01 + i / 1e4 }, faces: [], objects: [], ...(i > 5 && i < 12 ? extra : {}) })); score(a); return busiest(a, 1).a; };
is('a blurry swing is not the best moment', liveliest(500), 4); is('a sharp one can be', liveliest(1000), 1); is('nor are your own feet, blurred', liveliest(500, { objects: [someone(0.6, 0.4, 0.72)] }), 4);
is('a cat by a plain wall can be', liveliest(300, { objects: [{ ...someone(0.3, 0.4, 0.78), label: 'cat' }] }), 1); is('and someone seen from behind', liveliest(300, { objects: [someone(0.2, 0.7, 0.8)] }), 1); is('and a face', liveliest(300, { faces: [{ ...face(0.8), sharp: 1 }] }), 1);

// What the person pinned leans the choice a little, and only among good frames.
const { TRAITS, readTaste, learn, liking, tell } = await import(new URL('../app/src/main/assets/www/taste.js', import.meta.url)), none = readTaste('');
const { leanTo, traitsOf } = new Function('clamp', 'liking', (part('const PETS', 'const isPet') + line('const isPet') + part('/** The share of the picture', 'function score') + part('/** What kind of moment', '/** A quarter of the size')).replaceAll('export ', '') + ';return { leanTo, traitsOf }')((v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), liking);
/** Different views, some with a smile, some with a dog, some with nobody. */
const mixed = Array.from({ length: 30 }, (_, i) => ({ ...frame(i * 9, 0), t: i / 6, own: 0, move: { amount: 0.03 }, faces: i % 3 ? [] : [face(0.9)], objects: i % 3 === 1 ? [{ label: 'dog', score: 0.8, x: 0.3, y: 0.3, w: 0.3, h: 0.3 }] : [], score: 0.8 + 0.01 * (i % 7) })), copy = () => mixed.map(f => ({ ...f })), looksOf = frames => frames.map(f => [f.t, traitsOf(f)]);
const dogs = learn(none, looksOf(mixed), mixed.filter((_, i) => i % 3 === 1).map(f => f.t)), picked = frames => pickBest(frames, 3).map(f => f.i ?? frames.indexOf(f)).join();
is('one number for each trait, from 0 to 1', mixed.every(f => { const r = traitsOf(f); return r.length === TRAITS.length && r.every(v => v >= 0 && v <= 1); }), true);
{ const a = copy(); leanTo(a, none); is('nothing learned changes nothing', [a.every(f => f.lean * 1 === 0), picked(a)].join(), [true, picked(mixed)].join()); }
{ const a = copy(); leanTo(a, dogs); is('someone who pins their dog gets more of the dog', [pickBest(mixed, 3).filter(f => f.objects.length).length < 3, pickBest(a, 3).filter(f => f.objects.length).length].join(), 'true,3'); is('never by more than 15%', a.every(f => Math.abs(f.lean) <= 0.15), true); is('and it does count', a.some(f => f.lean > 0.05) && a.some(f => f.lean < -0.02), true); }
{ const far = { n: 9999, likes: Object.fromEntries(TRAITS.map(k => [k, [2, 40]])) }, by = liking(far, mixed.map(traitsOf)), one = learn(none, looksOf(mixed), [mixed[1].t]), first = liking(one, mixed.map(traitsOf)); is('not even when everything points the same way', Math.max(...by.map(Math.abs)) <= 0.15 + 1e-9, true); is('one moment counts for little', Math.max(...first.map(Math.abs)) > 0 && Math.max(...first.map(Math.abs)) <= 0.15 / 9 + 1e-9, true); }
// Someone who's hardly in the video: smile, face, person and size all stand out together there. One pin of them once gave nearly the whole 15%.
{ const rare = Array.from({ length: 40 }, (_, i) => ({ ...frame(i * 9, 0), t: i / 6, own: 0, move: { amount: 0.03 }, faces: i % 10 ? [] : [face(0.9)], objects: i % 10 ? [{ label: 'dog', score: 0.8, x: 0.3, y: 0.3, w: 0.3, h: 0.3 }] : [] })), most = t => Math.max(...liking(t, mixed.map(traitsOf)).map(Math.abs)), after = n => learn(none, looksOf(rare), Array(n).fill(rare[0].t));
  is('one pin of someone rare counts for little too', most(after(1)) > 0 && most(after(1)) <= 0.15 / 9 + 1e-9, true); is('eight count for half at most', most(after(8)) <= 0.075 + 1e-9 && most(after(8)) > 0.05, true);
  const once = { n: 40, likes: { ...after(40).likes, pet: [2, 1] } }, always = { ...once, likes: { ...once.likes, pet: [2, 40] } }, pet = t => liking({ ...t, likes: { pet: t.likes.pet } }, mixed.map(traitsOf))[1]; is('what one moment of many said counts for less', pet(once) < pet(always) / 5, true); }
// A blur, shut eyes or an empty place: under 72% of the best. Here they're all of the dog.
{ const a = copy().map((f, i) => i % 3 === 1 ? { ...f, score: 0.61 } : f); leanTo(a, dogs); is('a frame that isn\'t good is never lifted', a.every((f, i) => i % 3 !== 1 || f.lean <= 0), true); is('so it isn\'t chosen either', pickBest(a, 3).some(f => f.objects.length), false); }
{ const a = copy().map((f, i) => ({ ...f, score: [0.9, 0, 0, 0, 0.9 * 0.715][i] || 0.66 })), b = a.map((f, i) => ({ ...f, lean: i === 4 ? 0.15 : 0 })), c = b.map((f, i) => i === 4 ? { ...f, score: 0.65 } : f); is('not even just below the limit, though it would be the next best', [pickBest(b, 5).includes(b[4]), pickBest(c, 5).includes(c[4])].join(), 'false,true'); }
{ const a = copy().map(f => ({ ...f, faces: [], objects: [] })); leanTo(a, dogs); is('where everything is alike it says nothing', a.every(f => !f.lean), true); }
is('a moment counts by the nearest frame, and only once', [learn(none, looksOf(mixed), [mixed[1].t + 0.05]).n, dogs.n, dogs.likes.pet[0] > 1].join(), '1,10,true'); is('one that nobody looked at teaches nothing', learn(none, looksOf(mixed), [30]) === none, true); is('nor do notes without looks', learn(none, [], [1]) === none, true);
{ const three = learn(learn(none, looksOf(mixed), [mixed[1].t, mixed[4].t]), looksOf(mixed), [mixed[0].t]), pet = three.likes.pet; is('an average of all of them', three.n === 3 && pet[1] === 3 && Math.abs(pet[0] - (2 * traitZ(1) + traitZ(0)) / 3) < 2e-3, true); }
function traitZ(i) { const v = mixed.map(f => traitsOf(f)[4]), m = v.reduce((a, b) => a + b) / v.length; return (v[i] - m) / Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); }
{ let t = none; for (let i = 0; i < 300; i++) t = learn(t, looksOf(mixed), [mixed[1].t]); const kept = JSON.stringify(t); is('it stays small, and reads back the same', kept.length < 400 && JSON.stringify(readTaste(kept)) === kept && t.likes.pet[1] === 40, true); for (let i = 0; i < 60; i++) t = learn(t, looksOf(mixed), [mixed[0].t]); is('and a new liking wins in the end', t.likes.smile[0] > 0.5 && t.likes.pet[0] < 0, true); }
is('nonsense gives nothing', ['', '{', 'null', '[]', '3', '{"n":2}', '{"n":2.5,"likes":{"pet":[1,1]}}', '{"n":-1,"likes":{"pet":[1,1]}}', '{"n":2,"likes":{"pet":[null,1],"smile":7}}', undefined, null].every(t => JSON.stringify(readTaste(t)) === '{"n":0,"likes":{}}'), true); is('and too much is held back', JSON.stringify(readTaste('{"n":1e9,"likes":{"pet":[50,1000],"nose":[1,1]}}')), '{"n":9999,"likes":{"pet":[2,40]}}');
is('the report has a count and numbers', tell(learn(none, looksOf(mixed), [mixed[1].t])), 'from 1 moment: smile -0.71, facing -0.71, face -0.71, person -0.71, pet 1.41, size 0.91, faces -0.71');
// Nano's reply. An empty line isn't filled with what's under it: "3 cats" used to throw out photo 3.
{ const read = new Function(part('export function readVerdict', '/** Nano\'s favourite').replace('export ', '') + ';return readVerdict')(), say = (t, n = 5) => JSON.stringify(read(t, n));
  is('an ordinary reply', say('BEST: 2\nBAD: 1, 4\nTITLE: Cat on a chair.'), '{"best":1,"bad":[0,3],"title":"Cat on a chair"}'); is('nothing bad, and a number in the title', say('BEST: 2\nBAD:\nTITLE: 3 cats playing'), '{"best":1,"bad":[],"title":"3 cats playing"}');
  is('the same with stars', say('**BEST:** 2\n**BAD:** \n**TITLE:** 3 cats playing'), '{"best":1,"bad":[],"title":"3 cats playing"}'); is('the number under its label', say('BEST:\n2\nBAD:\nnone\nTITLE:\nTwo dogs'), '{"best":1,"bad":[],"title":"Two dogs"}');
  is('no best one means no verdict', say('BAD: 1\nTITLE: A 2 day trip'), 'null'); is('an empty best one too', say('BEST:\nBAD: 1\nTITLE: 2 dogs'), 'null'); is('photos that aren\'t there', say('BEST: 9\nBAD: 1\nTITLE: x'), 'null'); is('nothing at all', say(null), 'null'); }
process.exit(bad ? 1 : 0);
