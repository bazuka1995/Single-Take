// Checks what counts as something happening, and as nearly the same photo, on made-up frames: node tools/test_pick.mjs
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../app/src/main/assets/www/engine.js', import.meta.url), 'utf8');
const part = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); if (a < 0 || b < 0) throw new Error('engine.js changed: ' + from); return src.slice(a, b); };
const { ownMove, isCalm, alike } = new Function((part('const PETS', 'const isPet') + part('/** Blurs a little', 'const facesOf') + part('/** The finder calls', 'function score') + part('/** A quarter of the size', '/** Picks good moments')).replace(/export /g, '') + ';return { ownMove, isCalm, alike }')();

const W = 192, H = 108, at = (x, y) => 120 + 45 * Math.sin(x / 9) * Math.cos(y / 7) + 30 * Math.sin((x + 2 * y) / 23) + 12 * Math.sin(x / 2.3 + y / 3.1);
/** A scene seen with the camera moved by dx, dy and turned a little, and a bright square at `box` that isn't part of it. */
function frame(dx, dy, turn = 0, box = null) {
  const l = new Float32Array(W * H); let sum = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = x + dx + turn * (y - H / 2), Y = y + dy - turn * (x - W / 2); let v = at(X, Y);
    if (box && Math.abs(X - box[0]) < 11 && Math.abs(Y - box[1]) < 11) v = 245;
    sum += l[y * W + x] = v;
  }
  return { m: { l, w: W, h: H, mean: sum / l.length }, faces: [], objects: [] };
}
const film = (n, f) => { const a = Array.from({ length: n }, (_, i) => f(i)); a.forEach((x, i) => { x.own = i ? ownMove(a[i - 1].m, x.m) : 0; }); return a; };
const shake = i => [3 * Math.sin(i * 1.3), 2.5 * Math.cos(i * 1.7), 0.01 * Math.sin(i)], step = 1 / 6;
const still = film(30, () => frame(0, 0)), shaken = film(30, i => frame(...shake(i))), pan = film(30, i => frame(i * 3, 0)), lively = film(30, i => frame(...shake(i), [30 + i * 4, 55]));
const face = (smile, eyes = 1) => ({ x: 0.4, y: 0.3, w: 0.2, h: 0.3, smile, eyes, facing: 1 }), withFace = f => ({ ...frame(0, 0), faces: [f] }), person = x => ({ ...frame(0, 0), objects: [{ label: 'person', score: 0.7, x, y: 0.4, w: 0.05, h: 0.2 }] });
let bad = 0;
const is = (what, got, want) => { if (got !== want) bad++; console.log(got === want ? 'ok  ' : 'FAIL', what); };
is('nothing happens: held still', isCalm(still, step), true); is('nothing happens: shaken', isCalm(shaken, step), true); is('nothing happens: slow pan', isCalm(pan, step), true);
is('something moves, shaken', isCalm(lively, step), false); is('someone sits still', isCalm(still.map(f => ({ ...f, faces: [face(0)] })), step), false);
is('a stray face in one frame', isCalm(still.map((f, i) => i === 9 ? { ...f, faces: [face(0)] } : f), step), true);
is('same photo: shaken', alike(shaken[0], shaken[7]), true); is('different: something moved', alike(lively[0], lively[20]), false); is('different: panned away', alike(pan[0], pan[25]), false);
is('different: a smile', alike(withFace(face(0)), withFace(face(0.9))), false); is('different: a blink', alike(withFace(face(0, 1)), withFace(face(0, 0.2))), false); is('same face', alike(withFace(face(0.5)), withFace(face(0.6))), true);
is('different: someone small has walked on', alike(person(0.1), person(0.7)), false);
process.exit(bad ? 1 : 0);
