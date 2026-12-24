// Checks the timing of slow motion, on steady and uneven videos, of fast forward, and the time limit for made frames: node tools/test_slow.mjs [engine.js]
import { readFileSync } from 'node:fs';
const src = readFileSync(process.argv[2] || new URL('../app/src/main/assets/www/engine.js', import.meta.url), 'utf8');
const code = src.match(/export function slowPlan[\s\S]*?\n}\n/)[0].replace('export ', '');
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), median = a => [...a].sort((x, y) => x - y)[a.length >> 1];
// A loop that never ends would hang this test, so building the plan stops it.
class Plan extends Array { push(x) { if (this.length > 5000) throw new Error('never ends'); return super.push(x); } }
const slowPlan = new Function('clamp', 'median', 'Plan', code.replace('plan = []', 'plan = new Plan()') + ';return slowPlan')(clamp, median, Plan);

let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const video = (fps, keep, jitter = 0) => Array.from({ length: Math.round(3 * fps) }, (_, i) => i).filter(i => i === 0 || keep(i / fps, i)).map(i => i / fps + (i ? jitter * (random() - 0.5) / fps : 0));
const cases = [];
for (const fps of [12, 24, 25, 30, 60, 120, 240]) {
  cases.push([`${fps} steady`, video(fps, () => true)]);
  for (const n of [1, 2, 3, 6, 15]) for (const at of [0.4, 1.4]) cases.push([`${fps}, ${n} dropped at ${at}`, video(fps, (_, i) => i < Math.round(at * fps) || i >= Math.round(at * fps) + n)]);
  for (let k = 0; k < 300; k++) { const drop = random() * 0.6; cases.push([`${fps}, ${Math.round(drop * 100)}% dropped at random`, video(fps, () => random() > drop, random() * 0.4)]); }
}
let bad = 0, held = 0;
for (const [name, times] of cases) {
  let why = '';
  try {
    const { T, fps, plan } = slowPlan(times, 0.9, 2.1), long = plan.length / fps, real = T.at(-1) - T[0];
    if (plan.some((p, i) => i && p.i < plan[i - 1].i)) why = 'goes backwards';
    else if (plan.at(-1).i < T.length - 2 && T.at(-1) - T[plan.at(-1).i] > 2.1 / fps) why = `stops ${(T.at(-1) - T[plan.at(-1).i]).toFixed(2)} s early at ${fps.toFixed(0)} fps`;
    else if (long < real * 0.95 || long > real * 6) why = `${long.toFixed(1)} s from ${real.toFixed(1)} s`;
  } catch (e) { why = e.message; }
  if (why && ++bad <= 10) console.log('FAIL', name, why);
}
// A frame shown twice while the pictures around it move is a hitch. Below 45 fps every missing one is to be made, also where the slow part ends.
for (const fps of [12, 24, 28, 30]) for (let k = 0; k < 300; k++) {
  const times = video(fps, () => true, k % 2 && 0.2), a = 0.5 + random(), { plan } = slowPlan(times, a, a + 0.5 + random() / 2), at = plan.findIndex((p, i) => i && p.i === plan[i - 1].i && !p.mix); held++;
  if (at > 0 && ++bad <= 10) console.log('FAIL', fps, 'steady, stands still at', at, 'of', plan.length);
}
const fastPlan = new Function('clamp', src.match(/export function fastPlan[\s\S]*?\n}\n/)[0].replace('export ', '') + ';return fastPlan')(clamp);
let fast = 0;
for (const long of [5, 10, 20.2, 60, 600, 1800, 5400]) for (const at of [null, 0, 0.4, 0.411, 0.4237, 0.77, 0.93]) for (const slow of [0.5, 1]) {
  const speed = clamp(long / 15, 3, 90), best = at === null ? null : { a: 2 + at * long, b: 2 + Math.min(long, at * long + 1) }, t = fastPlan(2, 2 + long, speed, 30, best, slow), clip = t.length / 30, plain = long / speed; fast++;
  const why = t.some((x, i) => i && x <= t[i - 1]) ? 'goes backwards' : t[0] !== 2 || t.at(-1) >= 2 + long || t.at(-1) < 2 + long - speed / 30 - 0.002 ? 'misses an end' : clip < plain - 0.04 || clip > plain + (best ? 4.5 : 0.04) ? `takes ${clip.toFixed(1)} s` : best && t.filter(x => x >= best.a && x < best.b).length / 30 < 0.9 * (Math.min(best.b, 2 + long) - best.a) / slow ? 'misses the best moment' : '';
  if (why && ++bad <= 10) console.log('FAIL fast forward', long, at, slow, why);
}
const tooLong = new Function(src.match(/export function tooLong[\s\S]*?\n}\n/)[0].replace('export ', '') + ';return tooLong')();
// How many of 30 frames get made, by how long each takes.
const until = secs => { const took = []; for (let i = 0; i < 30; i++) { took.push(secs(i)); if (tooLong(took, 29 - i, 45)) return i + 1; } return 30; };
const limits = [['quick', i => 0.2, 30, 30], ['a slow start', i => i ? 0.2 : 20, 30, 30], ['one hiccup', i => i === 10 ? 3 : 0.5, 30, 30], ['slow', i => 3, 2, 2], ['slower later on', i => i < 10 ? 0.5 : 4, 11, 18]];
for (const [name, secs, least, most] of limits) { const n = until(secs); if ((n < least || n > most) && ++bad) console.log('FAIL time limit', name, n); }
console.log(`${cases.length + held + fast + limits.length - bad} of ${cases.length + held + fast + limits.length} fine`); process.exit(bad ? 1 : 0);
