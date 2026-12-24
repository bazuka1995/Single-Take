// Checks slow motion's timing on steady and uneven videos: node tools/test_slow.mjs [engine.js]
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
let bad = 0;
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
console.log(`${cases.length - bad} of ${cases.length} fine`); process.exit(bad ? 1 : 0);
