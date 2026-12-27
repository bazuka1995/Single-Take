// What kind of moments the person likes, learned from the ones they pinned. Only numbers, and only sums: it keeps nothing itself and has no pictures.

/** What each number of a frame says, all from 0 to 1. `traitsOf` in engine.js gives them in this order. */
export const TRAITS = ['smile', 'facing', 'face', 'person', 'pet', 'size', 'faces', 'movement'];
/** How much a score can change at most, how many moments it takes to get halfway there, and after how many the oldest begin to count for less. */
const MOST = 0.15, HALF = 8, LONG = 40;
/** How far a pinned moment may be from a frame that was looked at, in seconds. In a video of 60 s they're 0.67 apart. */
const REACH = 0.5;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), none = () => ({ n: 0, likes: {} });

/** For each number how far a frame is from the usual in its video, in units of how much that varies there. 0 if it hardly does, as then it says nothing. */
function against(rows) {
  const all = TRAITS.map((_, k) => { const mean = rows.reduce((s, r) => s + r[k], 0) / rows.length, sd = Math.sqrt(rows.reduce((s, r) => s + (r[k] - mean) ** 2, 0) / rows.length); return { mean, sd }; });
  return row => all.map(({ mean, sd }, k) => sd < 0.02 ? 0 : clamp((row[k] - mean) / sd, -2, 2));
}
/** What was learned: `n` moments in all, and in `likes` for each number the average and how many moments that is from. Anything that makes no sense is left out. */
export function readTaste(text) {
  try {
    const { n, likes } = JSON.parse(text), out = none();
    if (!Number.isInteger(n) || n < 1) return out;
    for (const k of TRAITS) { const [mean, from] = Array.isArray(likes?.[k]) ? likes[k] : []; if (Number.isFinite(mean) && Number.isInteger(from) && from > 0) out.likes[k] = [clamp(mean, -2, 2), Math.min(from, LONG)]; }
    return Object.keys(out.likes).length ? { ...out, n: Math.min(n, 9999) } : none();
  } catch { return none(); }
}
/** The taste with these moments added, each against the rest of its video. `looks` are a video's frames, `[time, numbers]`. The same taste comes back if they teach nothing. */
export function learn(taste, looks, moments) {
  if (looks.length < 4) return taste;
  const far = against(looks.map(l => l[1])), out = { n: taste.n, likes: { ...taste.likes } };
  for (const at of moments) {
    const near = looks.reduce((a, b) => Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a); if (Math.abs(near[0] - at) > REACH) continue;
    const z = far(near[1]); if (z.every(v => !v)) continue; // All of this video is alike.
    out.n++; z.forEach((v, k) => { if (!v) return; const [mean, n] = out.likes[TRAITS[k]] || [0, 0]; out.likes[TRAITS[k]] = [+(mean + (v - mean) / (n + 1)).toFixed(4), Math.min(n + 1, LONG)]; });
  }
  return out.n === taste.n ? taste : out;
}
/** How much more, or less, the person would like each of these frames than their video as a whole: at most 0.15 either way, and less the fewer moments that's from. Smile, face, person and size go up
 * and down together, so holding back each of them wasn't enough: one moment nearly gave the whole 0.15. What only some moments said something about counts for less. */
export function liking(taste, rows) {
  const far = against(rows), sure = n => n / (n + HALF), all = sure(Math.min(taste.n, LONG));
  return rows.map(r => MOST * clamp(far(r).reduce((s, z, k) => { const [mean, n] = taste.likes[TRAITS[k]] || [0, 0]; return s + mean * z * Math.min(1, sure(n) / (all || 1)); }, 0) / 3, -1, 1) * all);
}
/** For the test report: how many moments it's from, and the numbers. */
export const tell = taste => taste.n ? `from ${taste.n} moment${taste.n === 1 ? '' : 's'}: ${Object.entries(taste.likes).map(([k, [mean]]) => `${k} ${mean.toFixed(2)}`).join(', ')}` : 'nothing yet';
