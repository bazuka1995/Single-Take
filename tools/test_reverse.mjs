// Checks how the reverse clip cuts a video into pieces, on made-up times: node tools/test_reverse.mjs
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../app/src/main/assets/www/engine.js', import.meta.url), 'utf8');
const pieceFrom = new Function(/export (function pieceFrom[\s\S]*?\n})/.exec(src)[1] + ';return pieceFrom')();
let bad = 0;
const is = (what, ok, more = '') => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, more); };
/** The pieces for four seconds, and how many frames are decoded for them. `gap` is the time between key frames. */
function plan(fps, gap, most, start = 0.4, aligned = true) {
  const times = Array.from({ length: 120 }, (_, i) => start + i / 30), keys = Array.from({ length: Math.ceil(8 / gap) }, (_, i) => i * gap).filter(k => k <= times.at(-1)), pieces = []; let decoded = 0;
  for (let end = times.length, from; end > 0; end = from) {
    from = aligned ? pieceFrom(times, keys, end, most) : Math.max(0, end - most); pieces.push([from, end]);
    decoded += Math.floor((times[end - 1] - keys.filter(k => k <= times[from]).pop()) * fps + 1e-6) + 1;
    if (from >= end) throw new Error('A piece with nothing in it');
  }
  return { pieces, decoded };
}
for (const [fps, gap] of [[30, 1], [28, 1.07], [60, 1], [80, 0.33], [30, 0.05], [30, 100]]) for (const start of [0, 0.4, 0.9]) for (const most of [10, 13]) {
  const { pieces, decoded } = plan(fps, gap, most, start), before = plan(fps, gap, 10, start, false).decoded, name = `${fps} fps, a key frame every ${gap} s, from ${start}, ${most} at a time`;
  is(name + ': every frame once', pieces[0][1] === 120 && pieces.at(-1)[0] === 0 && pieces.every(([from], i) => i === pieces.length - 1 || pieces[i + 1][1] === from));
  is(name + ': no more in memory than asked', pieces.every(([a, b]) => b - a <= most)); is(name + ': less to decode', decoded <= before, `${before} -> ${decoded}`);
}
is('without key frames it still works', pieceFrom([0, 1, 2, 3, 4], [], 5, 2) === 3 && pieceFrom([0, 1], [], 2, 13) === 0);
// More than 10 are only held at a time if the boomerang of that video, at 720p, held as much.
const holds = new Function('calm', 'skip', 'src', /const most = .*;/.exec(src)[0] + 'return most');
for (const duration of [0.8, 1.2, 1.9, 2, 3, 12]) {
  const most = holds(false, [], { duration }), loop = Math.max(4, Math.round(Math.min(2, duration) / 2 * 30));
  is(`${duration} s of video: no more in memory than a boomerang`, most <= 10 || most * 1088 * 1920 <= loop * 720 * 1280, `${most} at a time`);
}
is('a longer video holds 13, and 10 without a boomerang', holds(false, [], { duration: 5 }) === 13 && holds(true, [], { duration: 5 }) === 10 && holds(false, ['boomerang'], { duration: 5 }) === 10);
if (bad) process.exit(1);
