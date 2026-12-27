// Turns one video into a set of photos and clips. Everything runs on the phone.
import * as MB from './lib/mediabunny.min.mjs';
import * as finder from './detect.js';
import { between } from './between.js';
import { compose, styleFor, beatOf } from './music.js';
import { TRAITS, liking } from './taste.js';
export { TUNES, songsOf } from './music.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const even = v => Math.max(2, Math.round(v / 2) * 2);
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); return c; };
/** Seconds spent on each part of the take, for the test report. A part spent during a job is kept in that job's `parts`. */
let spent = {}, during = null;
const tally = (all, part, s) => { const p = all[part] ??= { s: 0, n: 0, parts: {} }; p.s += s; p.n++; return p; };
/** Adds the time since `from` to a part and gives the time now. */
const spend = (part, from) => { const now = performance.now(); tally(during?.parts || spent, part, (now - from) / 1000); return now; };
/**
 * What each part took and, if more than once, how often: `Reverse 12.1 (decoding 4.0 x120, encoding 6.2 x120)`. What a job's parts don't add up to
 * is its own. Asking also clears it, so a take that fails before it starts doesn't show the times of the one before.
 */
export const timings = () => {
  const line = (all, least = 0) => Object.entries(all).filter(([, p]) => p.s >= least).map(([k, p]) => { const inside = line(p.parts, 0.05); return `${k} ${p.s.toFixed(1)}${p.n > 1 ? ' x' + p.n : ''}${inside && ` (${inside})`}`; }).join(', ');
  const all = line(spent); spent = {}; return all || 'none';
};
async function toBlob(c, q = 0.94) {
  const at = performance.now();
  try {
    // Not the canvas's own toBlob: that waits, for seconds, until the page has nothing to do. While a take is made on a phone that hardly happens, and a small picture took up to 13 s.
    const text = c.toDataURL('image/jpeg', q), head = 'data:image/jpeg;base64,';
    if (text.startsWith(head)) return new Blob([bytes(text.slice(head.length))], { type: 'image/jpeg' });
    return await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not write photo')), 'image/jpeg', q));
  } finally { spend('writing JPEGs', at); }
}
const bytes = text => { if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text); const s = atob(text), a = new Uint8Array(s.length); for (let i = 0; i < a.length; i++) a[i] = s.charCodeAt(i); return a; };
/** Errors that end the whole take. Anything else only loses the item it happened in. */
const ENDS = new Set(['storage', 'stopped']);
let stopping = false;
/** Ends the take being made as soon as it can: makeTake then fails with 'stopped'. Call stop(false) before each take. */
export const stop = (on = true) => { stopping = on; if (!on) { alive = () => {}; said = performance.now(); } };
const check = () => { if (stopping) throw new Error('stopped'); };
let gate = null, release = null;
/** Pauses the making, while something else needs the phone's video hardware, and lets it go on again. */
export const pauseMaking = on => {
  if (on && !gate) gate = new Promise(r => { release = r; });
  if (!on && gate) { gate = null; release(); }
};
/** Says once a minute what's being made, as one clip of a long video can take many minutes without a word, and Android then thinks the page is stuck. */
let alive = () => {}, said = 0;
const living = progress => { let text = ''; said = performance.now(); alive = () => { said = performance.now(); if (text) progress(null, text); }; return (p, words) => { said = performance.now(); if (words) text = words; return words ? progress(p, words) : progress(p); }; };
/** Waits out a pause. Fails if the take was stopped. */
export const rest = async () => { if (performance.now() - said > 60_000) alive(); if (gate) { const at = performance.now(); while (gate) await gate; spend('paused', at); } check(); };
/** Lets the screen update. Not setTimeout, which slows right down once the app is in the background. */
const breathe = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
const thumb = img => { const k = Math.min(1, 420 / Math.min(img.width, img.height)), c = canvas(img.width * k, img.height * k), x = c.getContext('2d'); x.imageSmoothingQuality = 'medium'; x.drawImage(img, 0, 0, c.width, c.height); return toBlob(c, 0.82); };
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const PETS = new Set(['cat', 'dog', 'bird', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);
const LIVELY = new Set(['person', ...PETS]);
const isPet = o => PETS.has(o.label) && o.score > 0.45;
/** Turns values into their rank within this video, 0..1. */
const ranks = a => { const s = [...a].sort((x, y) => x - y); return a.map(v => s.length < 2 ? 1 : s.indexOf(v) / (s.length - 1)); };

// ---------- Opening ----------

/** `part` is the only stretch to use, `{ from, to }` in seconds on the video's own clock. One that isn't in the video, or hardly, is ignored. */
export async function open(blob, part = null) {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('That file has no video in it.');
  if (!(await video.canDecode())) throw new Error("This phone can't decode that video's format.");
  const audio = await input.getPrimaryAudioTrack().catch(() => null);
  let start = Math.max(0, await video.getFirstTimestamp()), end = await video.computeDuration();
  if (part && Math.min(end, part.to) - Math.max(start, part.from) >= 0.8) { start = Math.max(start, part.from); end = Math.min(end, part.to); }
  const stats = await video.computePacketStats(120);
  return {
    input, video, start, end, duration: end - start,
    audio: audio && await audio.canDecode().catch(() => false) ? audio : null,
    width: await video.getDisplayWidth(), height: await video.getDisplayHeight(),
    fps: clamp(stats.averagePacketRate || 30, 5, 240), hdr: await video.hasHighDynamicRange().catch(() => false),
  };
}

const fitSize = (src, longest) => {
  const s = Math.min(1, longest / Math.max(src.width, src.height));
  return { w: even(src.width * s), h: even(src.height * s) };
};
const sinkFor = (src, longest, poolSize = 0, forClip = false) => {
  let { w, h } = fitSize(src, longest);
  // Some phones' encoders only take sizes that divide by 16. 1080 becomes 1088, a stretch too small to see.
  if (forClip) { w = Math.max(16, Math.round(w / 16) * 16); h = Math.max(16, Math.round(h / 16) * 16); }
  const sink = Object.assign(new MB.CanvasSink(src.video, { width: w, height: h, fit: 'fill', poolSize }), { w, h });
  for (const k of ['canvases', 'canvasesAtTimestamps']) { const all = sink[k]; sink[k] = (...a) => timed(all.apply(sink, a)); }
  return sink;
};
/** How long the clip being made has waited for frames, in milliseconds. */
let waited = 0;
/** The same frames, with the wait for each counted as decoding. */
const timed = frames => ({
  next: async () => { const at = performance.now(); try { return await frames.next(); } finally { waited += spend('decoding', at) - at; } },
  return: v => frames.return(v), [Symbol.asyncIterator]() { return this; },
});
/** One frame at full size. Close it straight after use. */
const sampleAt = async (sink, t) => { const at = performance.now(); try { return await sink.getSample(t); } finally { spend('decoding', at); } };

// ---------- Looking at the video ----------

let human;
async function startAI() {
  // Only now, as reading 2 MB of it held up the home screen.
  const { Human } = await import('./lib/human.esm.js');
  if (human) return human;
  const h = new Human({
    backend: 'webgl', modelBasePath: new URL('./models/', import.meta.url).href,
    cacheModels: false, cacheSensitivity: 0, warmup: 'none', debug: false, async: true,
    // Its brightness was set by the first picture it ever saw, for good, so a video beginning in the dark cost the next ones their faces.
    filter: { enabled: false, autoBrightness: false },
    face: {
      enabled: true, detector: { modelPath: 'blazeface.json', rotation: false, maxDetected: 6, minConfidence: 0.25, skipFrames: 0, skipTime: 0 },
      mesh: { enabled: true }, attention: { enabled: false }, iris: { enabled: false }, description: { enabled: false },
      emotion: { enabled: true, minConfidence: 0.05, skipFrames: 0, skipTime: 0 }, antispoof: { enabled: false }, liveness: { enabled: false },
    },
    body: { enabled: false }, hand: { enabled: false }, gesture: { enabled: false }, segmentation: { enabled: false },
    // Only used if detect.js can't be. It's loaded when first needed.
    object: { enabled: false, modelPath: 'centernet.json', minConfidence: 0.3, maxDetected: 8, skipFrames: 0, skipTime: 0 },
  });
  await h.load();
  // With this on, Human's models can end up sharing each other's shaders, and then the finder sees nonsense for the whole run.
  h.tf.env().set('WEBGL_USE_SHAPES_UNIFORMS', false);
  await finder.load(h);
  return human = h;
}
let loading = null;
/** Loads the AI once, however many ask for it at the same time. The page can't do anything else meanwhile, so not before it's needed. */
export const loadAI = () => loading ??= startAI().catch(e => { loading = null; throw e; });

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** How open an eye is: its height over its width. About 0.25+ is open, under 0.15 is shut. */
const eyeRatio = (m, [a, b, c, d, e, f]) => (dist(m[b], m[f]) + dist(m[c], m[e])) / (2 * dist(m[a], m[d]) || 1);

function readFace(f, w, h) {
  const [x, y, bw, bh] = f.box;
  const m = f.mesh, full = m && m.length >= 468;
  const eyes = full ? (eyeRatio(m, [33, 160, 158, 133, 153, 144]) + eyeRatio(m, [362, 385, 387, 263, 373, 380])) / 2 : 0.25;
  const a = f.rotation?.angle || {};
  const happy = f.emotion?.find(e => e.emotion === 'happy')?.score || 0;
  return {
    x: x / w, y: y / h, w: bw / w, h: bh / h, score: f.boxScore || f.score,
    eyes: clamp((eyes - 0.12) / 0.13), smile: happy,
    facing: clamp(1 - Math.abs(a.yaw || 0) / 0.8) * clamp(1.2 - Math.abs(a.pitch || 0) / 1.2),
  };
}

/** Sharpness, light, colour and a tiny thumbnail for comparing frames. No AI, so it's quick. */
const SM = 192;
const meter = canvas(SM, SM), meterCtx = meter.getContext('2d', { willReadFrequently: true });
function measure(cv) {
  const s = SM / Math.max(cv.width, cv.height), w = Math.round(cv.width * s), h = Math.round(cv.height * s);
  meterCtx.drawImage(cv, 0, 0, w, h);
  const d = meterCtx.getImageData(0, 0, w, h).data, n = w * h, l = new Float32Array(n);
  let sum = 0, clip = 0, col = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p], g = d[p + 1], b = d[p + 2], y = l[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    sum += y; if (y > 250 || y < 6) clip++;
    col += Math.max(r, g, b) - Math.min(r, g, b);
  }
  let e = 0, e2 = 0, k = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, v = 4 * l[i] - l[i - 1] - l[i + 1] - l[i - w] - l[i + w];
    e += v; e2 += v * v; k++;
  }
  return { l, w, h, mean: sum / n, sharp: e2 / k - (e / k) ** 2, light: sum / n / 255, clip: clip / n, colour: col / n / 255 };
}

/** How sharp the faces themselves are. A moving person can be blurred while the wall behind them is crisp. */
const FS = 72, faceMeter = canvas(FS, FS), faceCtx = faceMeter.getContext('2d', { willReadFrequently: true });
function faceSharpness(cv, f) {
  faceCtx.drawImage(cv, f.x * cv.width, f.y * cv.height, f.w * cv.width, f.h * cv.height, 0, 0, FS, FS);
  const d = faceCtx.getImageData(0, 0, FS, FS).data, g = i => d[i * 4 + 1];
  let e = 0, light = 0, n = 0;
  for (let y = 1; y < FS - 1; y++) for (let x = 1; x < FS - 1; x++) {
    const i = y * FS + x; e += (g(i + 1) - g(i - 1)) ** 2 + (g(i + FS) - g(i - FS)) ** 2; light += g(i); n++;
  }
  return Math.sqrt(e / n) / (light / n + 12);
}

/** How much light and dark there is, against an ordinary picture: 1, or less when it's dim or flat. What counts as a change goes by this. */
const contrast = m => m.contrast ??= clamp(Math.sqrt(m.l.reduce((s, v) => s + (v - m.mean) ** 2, 0) / m.l.length) / 40, 0.2, 1);

/** How much changed between two frames, and where. */
function compare(a, b) {
  const off = b.mean - a.mean || 0;
  let sum = 0, sx = 0, sy = 0, sw = 0, many = 0;
  for (let y = 0, i = 0; y < a.h; y++) for (let x = 0; x < a.w; x++, i++) {
    const v = Math.abs(b.l[i] - a.l[i] - off); sum += v;
    if (v > 24) { sx += v * x; sy += v * y; sw += v; many++; }
  }
  return { amount: sum / a.l.length / 255, area: many / a.l.length, x: sw ? sx / sw / a.w : 0.5, y: sw ? sy / sw / a.h : 0.5 };
}

/** Blurs a little (3x3), so noise and fine texture don't count. */
function soften(l, w, h) { const o = new Float32Array(l.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { s += l[j * w + i]; n++; } o[y * w + x] = s / n; } return o; }
/** How much moved by itself between two frames: the camera's own movement (shift, turn, zoom, and the slant a turning lens gives) is found and taken out first. */
function ownMove(a, b, TH = Math.max(5, 16 * Math.min(contrast(a), contrast(b)))) {
  const { w, h } = a, A = soften(a.l, w, h), B = soften(b.l, w, h);
  // A rough shift first, on every fourth pixel.
  let best = 1e9, dx = 0, dy = 0; const off = b.mean - a.mean, R = 28;
  for (const [step, r] of [[4, R], [1, 4]]) { const cx = dx, cy = dy; best = 1e9;
    for (let v = cy - r; v <= cy + r; v += step) for (let u = cx - r; u <= cx + r; u += step) {
      let s = 0, n = 0;
      for (let y = Math.max(0, -v) + 1; y < Math.min(h, h - v); y += 4) for (let x = Math.max(0, -u) + 1; x < Math.min(w, w - u); x += 4) { s += Math.min(30, Math.abs(B[y * w + x] - A[(y + v) * w + x + u] - off)); n++; }
      if (n < 120) continue; const c = s / n + 0.004 * (Math.abs(u) + Math.abs(v)); if (c < best) { best = c; dx = u; dy = v; }
    } }
  // Then the exact shift, turn, zoom, slant and light, ignoring whatever doesn't fit. Without the slant, edges all over a still street count as moving when the camera turns.
  // A turn always shifts the picture too. If nothing shifted, the slant would only bend towards whatever small thing moves, which then counts for less.
  let p = [dx, 0, 0, dy, 0, 0, 1, off, 0, 0]; // q = p8*x' + p9*y'; X = x + p0 + p1*x' + p2*y' + q*x'; Y = y + p3 + p4*x' + p5*y' + q*y'
  const at = (I, X, Y) => { const i = X | 0, j = Y | 0, f = X - i, g = Y - j, k = j * w + i; return (I[k] * (1 - f) + I[k + 1] * f) * (1 - g) + (I[k + w] * (1 - f) + I[k + w + 1] * f) * g; };
  const pos = (x, y) => { const u = (x - w / 2) / w, v = (y - h / 2) / w, q = p[8] * u + p[9] * v; return [x + p[0] + p[1] * u + p[2] * v + q * u, y + p[3] + p[4] * u + p[5] * v + q * v, u, v]; };
  for (let it = 0; it < 12; it++) {
    const N = dx || dy ? 10 : 8, M = Array.from({ length: N }, () => new Float64Array(N + 1)), J = new Float64Array(N), k2 = (it < 4 ? 30 : 12) ** 2;
    for (let y = 2; y < h - 2; y += 2) for (let x = 2; x < w - 2; x += 2) {
      const [X, Y, u, v] = pos(x, y); if (X < 1 || Y < 1 || X >= w - 2 || Y >= h - 2) continue;
      const c = at(A, X, Y), gx = (at(A, X + 1, Y) - at(A, X - 1, Y)) / 2, gy = (at(A, X, Y + 1) - at(A, X, Y - 1)) / 2, e = B[y * w + x] - p[6] * c - p[7], W = 1 / (1 + e * e / k2) ** 2;
      J[0] = gx; J[1] = gx * u; J[2] = gx * v; J[3] = gy; J[4] = gy * u; J[5] = gy * v; J[6] = c / 100; J[7] = 1; J[8] = (gx * u + gy * v) * u; J[9] = (gx * u + gy * v) * v;
      for (let i = 0; i < N; i++) { for (let j = i; j < N; j++) M[i][j] += W * J[i] * J[j]; M[i][N] += W * J[i] * e; }
    }
    for (let i = 0; i < N; i++) { for (let j = 0; j < i; j++) M[i][j] = M[j][i]; M[i][i] = M[i][i] * 1.001 + 50; }
    for (let i = 0; i < N; i++) for (let r = 0; r < N; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= N; c++) M[r][c] -= f * M[i][c]; }
    const d = M.map((m, i) => m[N] / m[i]); d[6] /= 100; p = p.map((v, i) => v + (d[i] || 0));
    if (Math.abs(d[0]) + Math.abs(d[3]) < 0.01) break;
  }
  // What's left moved by itself. A pixel only counts if it is unlike everything right beside where it came from, both ways round.
  const G = new Float32Array(w * h).fill(NaN); let n = 0, own = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [X, Y] = pos(x, y); if (X >= 0 && Y >= 0 && X < w - 1 && Y < h - 1) G[y * w + x] = p[6] * at(A, X, Y) + p[7]; }
  const out = (v, I, k) => { let lo = 1e9, hi = -1e9; for (const o of [-w - 1, -w, -w + 1, -1, 0, 1, w - 1, w, w + 1]) { const q = I[k + o]; if (q < lo) lo = q; if (q > hi) hi = q; } return v < lo - TH || v > hi + TH; };
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const k = y * w + x; if (G[k] !== G[k]) continue; n++; if (Math.abs(G[k] - B[k]) > TH && out(B[k], G, k) && out(G[k], B, k)) own++; }
  // If hardly anything fits and the best shift is a far one, the two frames have nothing in common, as after a very fast swing, and that says nothing.
  // Something big close to a camera that's held in place, a bus going by, doesn't fit either, but then the rest shows that the camera stayed.
  const lost = own > 0.15 * n && Math.hypot(p[0], p[3]) > 0.05 * w && compare(a, b).amount >= 0.09;
  return n > w * h * 0.35 && !lost ? own / n : 0;
}

/**
 * Whether something that might be a face is one. The finder takes car wheels for faces, often in many frames in a row, so it looks
 * again at just that part of the picture, enlarged and not squashed to a square. A real face is nearly always found again there.
 * Asking for a higher score instead doesn't do: turned, dark or downcast faces score as low as wheels. Nor does the face mesh being
 * sure (`meshSure`), as it sometimes is of wheels too, but then a weaker second find is enough.
 */
const LOOK = 256, look = canvas(LOOK, LOOK), lookCtx = look.getContext('2d');
async function isFace(ai, cv, [x, y, w, h], meshSure) {
  ai.config.object.enabled = false;
  const middle = ([x, y, w, h]) => Math.abs(x + w / 2 - 0.5) < 0.25 && Math.abs(y + h / 2 - 0.5) < 0.25;
  for (const wide of [2, 3]) {
    const s = Math.max(w * cv.width, h * cv.height) * wide;
    lookCtx.fillStyle = '#777'; lookCtx.fillRect(0, 0, LOOK, LOOK);
    lookCtx.drawImage(cv, (x + w / 2) * cv.width - s / 2, (y + h / 2) * cv.height - s / 2, s, s, 0, 0, LOOK, LOOK);
    ai.config.face.emotion.enabled = false; // Only whether it's a face matters here.
    const r = await ai.detect(look).catch(() => null); ai.config.face.emotion.enabled = true;
    if (!r || r.error) return true; // Losing a real face is worse than keeping a wheel.
    if (r.face.some(f => f.boxScore > (meshSure ? 0.55 : 0.7) && middle(f.boxRaw))) return true;
  }
  return false;
}
/** The faces in what the AI found. This turns `object.enabled` off, so set it again before each `detect` that should look for things. */
async function facesOf(ai, r, cv) {
  const faces = [];
  for (const raw of r?.face || []) {
    const f = readFace(raw, cv.width, cv.height);
    if (f.score > 0.4 && f.w > 0.02 && (f.score > 0.75 || await isFace(ai, cv, raw.boxRaw, raw.faceScore > 0.985))) faces.push({ ...f, sharp: faceSharpness(cv, f) });
  }
  return faces;
}

export async function analyse(src, tick = () => {}) {
  let at = performance.now(); const ai = await loadAI().catch(e => { console.warn('AI unavailable', e); return null; }); await rest(); // It can take long, and Stop may have been tapped.
  at = spend('starting AI', at);
  // Long videos get more looks, to find the action, but the AI only sees up to 90 of them.
  const count = Math.round(clamp(src.duration * 6, 12, 400)), every = Math.ceil(count / 90), step = src.duration / count;
  const times = Array.from({ length: count }, (_, i) => src.start + (i + 0.5) * step);
  const sink = sinkFor(src, 640, 2), frames = [];
  let i = 0, prev = null, objects = [], faces = [], looked = 0;
  for await (const got of sink.canvasesAtTimestamps(times)) {
    const t = times[i]; at = performance.now();
    if (got) {
      const m = measure(got.canvas), move = prev ? compare(prev, m) : { amount: 0, x: 0.5, y: 0.5 };
      const seen = i % every === 0, own = prev ? ownMove(prev, m) : 0; at = spend('measuring', at);
      if (ai && seen) {
        // Things and people change slowly, so looking for them every third frame is enough.
        const things = i % (3 * every) === 0; ai.config.object.enabled = things && !finder.ready();
        const part = name => { if (i) at = spend(name, at); }; // The first one also gets the models ready.
        const r = await ai.detect(got.canvas).catch(() => null); part('finding faces');
        faces = await facesOf(ai, r, got.canvas); if (r) looked++; part('checking faces');
        if (things && finder.ready()) objects = await finder.find(got.canvas).catch(e => { console.warn('Finder stopped', e); finder.unload(); return []; });
        // Human's own finder is less sure of itself: 0.35 there is about as good as 0.45 here.
        else if (things) objects = (r?.object || []).map(o => ({ label: o.label, score: Math.min(1, o.score * 1.3), x: o.boxRaw[0], y: o.boxRaw[1], w: o.boxRaw[2], h: o.boxRaw[3] }));
        if (!i) at = spend('first AI look', at); else if (things) part('finding things');
      }
      frames.push({ i, t, m, move, own, faces, objects, seen });
      prev = m;
    }
    tick(++i / count);
    await breathe(); await rest();
  }
  if (!frames.length) throw new Error("Couldn't read any frames from that video.");
  if (frames[1]) frames[0].move = frames[1].move;
  // How often something had moved by then, so two frames can tell whether anything did between them.
  // Not during a swing of the camera, when even a still room seems to move.
  let moves = 0; for (const f of frames) f.moves = moves += isMoving(f) && f.move.amount < 0.09 ? 1 : 0;
  score(frames);
  const time = test => (frames.filter(test).length * step).toFixed(1), quiet = `faces ${time(f => f.faces.length)} s, people or pets ${time(f => f.objects.some(isAlive))} s, moving ${time(isMoving)} s (most ${(100 * Math.max(...frames.map(f => f.own))).toFixed(1)}%)${ai && !finder.ready() ? ', older finder' : ''}`;
  console.log(quiet);
  return { frames, step, quiet, calm: looked * every >= frames.length / 2 && isCalm(frames, step) };
}

/** The share of the picture that has to move by itself to count: about a ball 30 pixels wide in a picture 960 wide. */
const MOVED = 0.001;
/**
 * Whether something moves by itself. Walking along with the phone makes near things pass far ones, which looks a little like that, but
 * then nearly the whole picture changes by 10% or more, against 8% for a shaky hand. In such a sweep, more has to move to count.
 */
const isMoving = f => f.own > MOVED && (f.move.amount < 0.09 || f.own > 0.1 * f.move.amount);
/** Finders can take a whole picture of a floor or a wall for a wild animal, so something that fills the picture only counts if it's likely. */
const isAlive = o => LIVELY.has(o.label) && o.score > 0.45 && (o.w * o.h < 0.8 || ['person', 'cat', 'dog', 'bird'].includes(o.label));
/** Whether there's someone to look at: a face, a person or an animal. */
const isLively = f => f.faces.length > 0 || f.objects.some(isAlive);
/** Whether nothing happens: no face, person or pet, and nothing moving by itself, for a second in all. Camera movement doesn't count. */
export function isCalm(frames, step) {
  const long = (test, least = 1) => { const n = frames.filter(test).length; return n >= clamp(Math.ceil(1 / step), 2, 3) && n * step >= least; };
  // Someone far back in the room for a moment, who doesn't move, doesn't make it a video of them. Someone close by does,
  // but only if the finder is surer than it is of a brown sofa (0.55).
  const near = f => f.faces.some(x => x.w * x.h > 0.02) || f.objects.some(o => isAlive(o) && o.score > 0.6 && o.w * o.h > 0.1);
  const alive = long(near) || long(isLively, clamp(0.1 * frames.length * step, 1, 3)), moving = long(isMoving);
  return !alive && !moving;
}

function score(frames) {
  const sharp = ranks(frames.map(f => f.m.sharp)), top = Math.max(...frames.map(f => f.m.sharp)) || 1;
  const move = ranks(frames.map(f => f.move.amount)), usual = median(frames.map(f => f.m.sharp)) || 1;
  const topFace = Math.max(1e-6, ...frames.flatMap(f => f.faces.map(x => x.sharp)));
  const mostFaces = Math.max(...frames.map(f => f.faces.length)) || 1;
  // One face in a corner of one frame shouldn't decide everything, so who's in view counts more the longer they're there.
  const present = frames.filter(f => f.faces.length || f.objects.some(isPet)).length / frames.length;
  const who = 0.46 * clamp(present / 0.2), rest = 0.46 - who;
  frames.forEach((f, i) => {
    f.sharp = 0.5 * sharp[i] + 0.5 * Math.sqrt(f.m.sharp / top);
    const exposure = clamp(1 - Math.abs(f.m.light - 0.48) * 1.8) * (1 - clamp(f.m.clip * 2));
    let people = 0;
    if (f.faces.length) {
      const area = f.faces.map(x => Math.sqrt(x.w * x.h)), total = area.reduce((a, b) => a + b, 0);
      const avg = k => f.faces.reduce((s, x, j) => s + (k === 'beam' ? x.smile * (0.3 + 0.7 * x.eyes) : x[k]) * area[j], 0) / total;
      const cut = f.faces.some(x => x.x < 0.005 || x.y < 0.005 || x.x + x.w > 0.995 || x.y + x.h > 0.995);
      f.sharp *= 0.4 + 0.6 * clamp((avg('sharp') / topFace - 0.35) / 0.4);
      // Smiling at the camera comes first. A smile with the eyes shut counts for much less.
      people = 0.25 * avg('eyes') + 0.33 * avg('beam') + 0.28 * avg('facing') + 0.14 * f.faces.length / mostFaces - (cut ? 0.25 : 0);
    }
    f.people = people;
    const pets = f.objects.filter(isPet).map(o => 0.45 * clamp(o.score / 0.6) + 0.35 * clamp(Math.sqrt(o.w * o.h) / 0.45)
      + (o.x < 0.005 || o.y < 0.005 || o.x + o.w > 0.995 || o.y + o.h > 0.995 ? 0 : 0.2));
    // A person together with their pet beats either alone.
    const pet = Math.max(0, ...pets), subject = Math.max(people, pet) + 0.15 * Math.max(0, Math.min(people, pet)), thing = Math.max(0, ...f.objects.map(o => o.score));
    f.score = (0.36 + 0.41 * rest) * f.sharp + who * subject + (0.12 + 0.17 * rest) * exposure + 0.33 * rest * thing + (0.06 + 0.09 * rest) * f.m.colour;
    // A swing of the camera changes the most but only shows a blur. With someone or a pet in view that says little: the wall behind may just be plain.
    // Someone who starts below the middle is probably the owner's own feet.
    const clear = f.faces.length || f.objects.some(o => isPet(o) || o.label === 'person' && o.score > 0.6 && o.y < 0.5) ? 1 : clamp(f.m.sharp / usual / 0.8, 0.1);
    f.action = clear * (0.7 * move[i] + 0.3 * f.sharp + 0.3 * subject);
  });
}
/** What kind of moment a frame is, in the numbers of `TRAITS` in taste.js. */
export function traitsOf(f) {
  const alive = f.objects.filter(isAlive), most = k => Math.max(0, ...f.faces.map(x => x[k]));
  return [most('smile'), most('facing'), +(f.faces.length > 0), +(f.faces.length > 0 || alive.some(o => o.label === 'person')), +alive.some(isPet),
    clamp(Math.sqrt(Math.max(0, ...[...f.faces, ...alive].map(o => o.w * o.h)))), clamp(f.faces.length / 4), isMoving(f) ? clamp(Math.sqrt(10 * f.own)) : 0];
}
/** The least a frame may score, against the best, to be a good one, as in `pickBest`. A blur, shut eyes or a place that everyone has left scores less. */
const GOOD = 0.72;
/**
 * Leans a little towards what the person likes, from the moments they pinned before: `lean` is by how much each frame counts for more or less. One that
 * isn't good never counts for more, however much it's what they like, and whether it's good goes by its own score.
 */
export function leanTo(frames, taste) {
  const top = Math.max(...frames.map(f => f.score)), by = liking(taste, frames.map(traitsOf));
  frames.forEach((f, i) => { f.lean = f.score < GOOD * top ? Math.min(0, by[i]) : by[i]; });
}

/** A quarter of the size of what `measure` keeps, for lining frames up quickly. */
function quarter(m) {
  if (m.quarter) return m.quarter;
  const w = m.w >> 2, h = m.h >> 2, l = new Float32Array(w * h);
  for (let y = 0; y < h * 4; y++) for (let x = 0; x < w * 4; x++) l[(y >> 2) * w + (x >> 2)] += m.l[y * m.w + x] / 4080;
  return m.quarter = { l, w, h };
}
/** Whether it's surely only a place: nobody there, not even perhaps, and nothing moving by itself. */
const isPlace = f => !f.faces.length && !f.objects.some(o => LIVELY.has(o.label)) && !isMoving(f);
/**
 * Whether two frames would make nearly the same photo. They're lined up first, so a hand that isn't still doesn't make them
 * different, and then compared in patches. A different look on someone's face always makes a different photo. `slack` is how many times
 * as different they may be: two views through the wide lens have much more in common.
 */
export function alike(a, b, slack = 1) {
  if (a.faces.length !== b.faces.length) return false;
  const avg = (f, k) => f.faces.reduce((s, x) => s + x[k], 0) / f.faces.length;
  if (a.faces.length && ['eyes', 'smile', 'facing'].some(k => Math.abs(avg(a, k) - avg(b, k)) > 0.3)) return false;
  // Someone small in a wide view changes few patches, but where they are matters.
  // Which of several people the finder is surest of changes all the time, so it's enough if someone is still in the same place.
  const who = f => [...f.faces, ...f.objects.filter(isAlive)], one = who(a), two = who(b);
  const gone = (o, all) => all.every(q => Math.hypot(o.x + o.w / 2 - q.x - q.w / 2, o.y + o.h / 2 - q.y - q.h / 2) > 0.18);
  if (one.length && two.length ? gone(one[0], two) || gone(two[0], one) : (one[0] || two[0])?.score > 0.5) return false;
  const p = quarter(a.m), q = quarter(b.m), { w, h } = p, R = 6, P = 4; let best = Infinity, dx = 0, dy = 0, light = 0;
  for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++) {
    let s = 0, n = 0, off = 0;
    for (let y = Math.max(0, -v); y < Math.min(h, h - v); y++) for (let x = Math.max(0, -u); x < Math.min(w, w - u); x++) { off += p.l[y * w + x] - q.l[(y + v) * w + x + u]; n++; }
    off /= n;
    for (let y = Math.max(0, -v); y < Math.min(h, h - v); y++) for (let x = Math.max(0, -u); x < Math.min(w, w - u); x++) s += Math.abs(p.l[y * w + x] - q.l[(y + v) * w + x + u] - off);
    if (s / n < best) { best = s / n; dx = u; dy = v; light = off; }
  }
  // Patches rather than points, because fine texture never lines up exactly.
  let sum = 0, most = 0, n = 0;
  for (let y = Math.max(0, -dy); y + P <= Math.min(h, h - dy); y += P) for (let x = Math.max(0, -dx); x + P <= Math.min(w, w - dx); x += P) {
    let d = 0; for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) d += p.l[(y + j) * w + x + i] - q.l[(y + j + dy) * w + x + i + dx] - light;
    d = Math.abs(d) / P / P; sum += d; n++; if (d > most) most = d;
  }
  const k = Math.min(contrast(a.m), contrast(b.m)), far = Math.max(Math.abs(dx), Math.abs(dy));
  // Two photos of a place from nearly the same spot are the same, though the light and what's near have changed a little. If the camera
  // stood still, or something moved between the two, a change is something new.
  const swung = far > 0 || a.move?.amount > 0.05 && b.move?.amount > 0.05;
  if (slack === 1 && swung && far <= 3 && isPlace(a) && isPlace(b) && (a.moves || 0) === (b.moves || 0)) slack = 2.5;
  return sum / n < 0.02 * k * slack && most < 0.12 * k * slack;
}

/** Picks good moments that are apart in time and don't look alike. */
export function pickBest(frames, want) {
  const span = frames[frames.length - 1].t - frames[0].t || 1, chosen = [];
  const liked = f => f.score * (1 + (f.lean || 0)), order = frames.filter(f => f.seen !== false).sort((a, b) => liked(b) - liked(a)), top = Math.max(...order.map(f => f.score)), above = k => order.filter(f => f.score >= top * k);
  // Rather a few different shots than a full set of near copies: the last, loosest passes only make it up to three. The very last is
  // for videos with hardly any good frames. If the good ones are just alike, it would only add blinks and people looking away.
  for (const [gap, differ, enough, good] of [[span / (want * 1.6), 0.03, want, 0.72], [span / (want * 2), 0.018, want, 0.72], [span / (want * 4), 0, Math.min(3, want), 0.72], [span / (want * 4), 0, Math.min(3, want), 0.5]])
    for (const f of above(good)) {
      if (chosen.length >= enough || good < 0.72 && above(0.72).length >= 3) break;
      if (chosen.every(c => Math.abs(c.t - f.t) >= gap && compare(c.m, f.m).amount >= differ && !alike(c, f))) chosen.push(f);
    }
  return chosen;
}

/** Sharpness at the size the canvas is, inside a box if there is one. `measure` works on too small a picture to see slight blur. */
const crispCanvas = canvas(640, 640), crispCtx = crispCanvas.getContext('2d', { willReadFrequently: true });
function crisp(cv, box) {
  const b = box || { x: 0, y: 0, w: 1, h: 1 }, x = clamp(b.x) * cv.width, y = clamp(b.y) * cv.height;
  const w = Math.max(8, Math.min(640, Math.floor(Math.min(b.w * cv.width, cv.width - x)))), h = Math.max(8, Math.min(640, Math.floor(Math.min(b.h * cv.height, cv.height - y))));
  crispCtx.drawImage(cv, x, y, w, h, 0, 0, w, h);
  const d = crispCtx.getImageData(0, 0, w, h).data, W = w * 4; let e = 0;
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const p = (j * w + i) * 4 + 1; e += (4 * d[p] - d[p - 4] - d[p + 4] - d[p - W] - d[p + W]) ** 2; }
  return e / ((w - 2) * (h - 2));
}

/**
 * The sharpest frame right around a chosen moment, since the first look skips frames. Sharpness is judged on the subject,
 * and a neighbour with people in it is only used if their eyes and smiles are still as good. `keep` leaves its picture in `view`.
 */
async function refine(src, f, step, keep = false) {
  const sink = sinkFor(src, 640), r = Math.min(step * 0.6, 0.12), near = [], sub = subjectOf(f), box = sub && sub.kind !== 'action' ? sub : null;
  for await (const g of sink.canvases(Math.max(src.start, f.t - r), Math.min(src.end, f.t + r + 0.001))) {
    const at = performance.now(); const t = Math.max(g.timestamp, src.start); near.push({ t, canvas: g.canvas, s: crisp(g.canvas, box) * (1 - 0.05 * Math.abs(t - f.t) / r) }); spend('measuring', at);
  }
  if (!near.length) return f;
  // The frame that was on screen at f.t is the last one that started before it.
  const own = near.filter(n => n.t <= f.t + 0.001).pop() || near[0], mood = a => a.reduce((n, x) => n + x.eyes + 0.9 * x.smile + 0.7 * x.facing, 0) / (a.length || 1);
  let best = { ...f, t: own.t };
  for (const n of near.sort((a, b) => b.s - a.s).slice(0, 3)) {
    if (n === own || n.s < own.s * 1.08) break;
    if (!f.faces.length || !human) { best = { ...f, t: n.t }; break; }
    human.config.object.enabled = false;
    const at = performance.now(), faces = await facesOf(human, await human.detect(n.canvas).catch(() => null), n.canvas); spend('finding faces', at);
    if (faces.length >= f.faces.length && mood(faces) >= mood(f.faces) - 0.12 && Math.min(...faces.map(x => x.eyes)) >= Math.min(...f.faces.map(x => x.eyes)) - 0.2) { best = { ...f, t: n.t, faces }; break; }
  }
  if (keep) best.view = near.find(n => n.t === best.t).canvas;
  near.forEach(n => { if (n.canvas !== best.view) n.canvas.width = 0; });
  return best;
}

// ---------- Photos ----------

const LOOKS = {
  mono: { css: 'grayscale(1)', punch: 0.6, vignette: 0.34 },
  film: { css: 'saturate(0.86) contrast(1.06) sepia(0.14)', warm: 'rgba(255,170,90,.16)', fade: 'rgba(38,46,66,.22)', vignette: 0.22 },
  vivid: { css: 'saturate(1.28) contrast(1.08) brightness(1.02)', vignette: 0.12 },
};
function paint(ctx, img, w, h, look, box) {
  const L = LOOKS[look], c = box || { x: 0, y: 0, w: img.width, h: img.height };
  if (L) ctx.filter = L.css;
  ctx.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, w, h);
  // Contrast from itself, as the filter's own turned a black cat into a flat black shape.
  if (L?.punch) { ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = L.punch; ctx.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, w, h); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
  ctx.filter = 'none';
  if (!L) return;
  const wash = (fill, op) => { ctx.globalCompositeOperation = op; ctx.fillStyle = fill; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = 'source-over'; };
  if (L.warm) wash(L.warm, 'soft-light');
  if (L.fade) wash(L.fade, 'lighten');
  if (L.vignette) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.hypot(w, h) / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${L.vignette})`); wash(g, 'source-over');
  }
}
const styled = (img, look, box) => {
  const c = canvas(box ? box.w : img.width, box ? box.h : img.height);
  paint(c.getContext('2d'), img, c.width, c.height, look, box); return c;
};

/** What the photo is about: faces first, then people and animals, then things, then whatever moved. */
export function subjectOf(f) {
  const join = a => { const x = Math.min(...a.map(b => b.x)), y = Math.min(...a.map(b => b.y)); return { x, y, w: Math.max(...a.map(b => b.x + b.w)) - x, h: Math.max(...a.map(b => b.y + b.h)) - y }; };
  if (f.faces.length) {
    const big = Math.max(...f.faces.map(a => a.w * a.h));
    return { kind: 'face', ...join(f.faces.filter(a => a.w * a.h > big * 0.3)) };
  }
  const live = f.objects.filter(o => LIVELY.has(o.label) && o.score > 0.45);
  if (live.length) return { kind: live[0].label, ...join(live.sort((a, b) => b.score - a.score).slice(0, 3)) };
  const thing = [...f.objects].sort((a, b) => b.score * b.w * b.h - a.score * a.w * a.h)[0];
  if (thing && thing.score > 0.45) return { kind: thing.label, x: thing.x, y: thing.y, w: thing.w, h: thing.h };
  if (f.move.amount > 0.02) return { kind: 'action', x: f.move.x - 0.15, y: f.move.y - 0.15, w: 0.3, h: 0.3 };
  return null;
}
export function cropFor(s, W, H, ratio) {
  const face = s.kind === 'face', px = { x: s.x * W, y: s.y * H, w: s.w * W, h: s.h * H };
  // Leave shoulders and headroom around a face; keep everything else fairly tight.
  let h = Math.max(px.h * (face ? 3.2 : 1.35), px.w * (face ? 2.6 : 1.35) / ratio);
  // Below about 900 pixels a crop looks soft, so small subjects get more around them instead.
  h = Math.min(Math.max(h, Math.min(W, H) * 0.45, 900), H, W / ratio);
  const w = h * ratio, cx = px.x + px.w / 2, cy = px.y + px.h / 2 + (face ? h * 0.1 : 0);
  return { x: Math.round(clamp(cx - w / 2, 0, W - w)), y: Math.round(clamp(cy - h / 2, 0, H - h)), w: Math.round(w), h: Math.round(h) };
}

/** Only the best face, or the clearest animal or person. */
function oneOf(f) {
  if (f.faces.length > 1) { const [b] = [...f.faces].sort((a, b) => b.w * b.h * (1 + b.eyes + b.smile) - a.w * a.h * (1 + a.eyes + a.smile)); return { kind: 'face', x: b.x, y: b.y, w: b.w, h: b.h }; }
  const [o] = f.objects.filter(o => LIVELY.has(o.label) && o.score > 0.45).sort((a, b) => b.score - a.score);
  return o && !f.faces.length ? { kind: o.label, x: o.x, y: o.y, w: o.w, h: o.h } : null;
}
/** A crop that doesn't cut anyone's face: of everyone if they fit, else of one person, else nothing. */
export function goodCrop(f, W, H, ratio) {
  const whole = (s, b) => s.x * W >= b.x - 1 && s.y * H >= b.y - 1 && (s.x + s.w) * W <= b.x + b.w + 1 && (s.y + s.h) * H <= b.y + b.h + 1;
  const apart = (s, b) => s.x * W >= b.x + b.w || (s.x + s.w) * W <= b.x || s.y * H >= b.y + b.h || (s.y + s.h) * H <= b.y;
  // A close-up of a pet can be wider than any upright crop, which would cut off an eye. A paw or the tip of a tail may go.
  const kept = (s, b) => Math.max(0, Math.min((s.x + s.w) * W, b.x + b.w) - Math.max(s.x * W, b.x)) * Math.max(0, Math.min((s.y + s.h) * H, b.y + b.h) - Math.max(s.y * H, b.y)) / (s.w * W * s.h * H);
  const all = subjectOf(f), alone = f.objects.filter(isAlive).length < 2; if (!all) return null;
  for (const s of [all, oneOf(f)]) {
    if (!s) continue;
    const b = cropFor(s, W, H, ratio), people = s.kind === 'face';
    if (people ? whole(s, b) && f.faces.every(x => whole(x, b) || apart(x, b)) : whole(s, b) || !LIVELY.has(s.kind) || alone && kept(s, b) > 0.8) return b;
  }
  return null;
}

async function collage(shots, opened) {
  // One big shot and up to three beside it, each filled around its subject.
  const wide = shots[0].w > shots[0].h, L = 2160, S = 1620, g = 18, rest = shots.slice(1, 4);
  const c = wide ? canvas(S, L) : canvas(L, S), x = c.getContext('2d'), W = c.width, H = c.height;
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  const cells = wide
    ? [[g, g, W - 2 * g, H * 0.6 - g], ...rest.map((_, i) => { const w = (W - g * (rest.length + 1)) / rest.length; return [g + i * (w + g), H * 0.6 + g, w, H * 0.4 - 2 * g]; })]
    : [[g, g, W * 0.6 - g, H - 2 * g], ...rest.map((_, i) => { const h = (H - g * (rest.length + 1)) / rest.length; return [W * 0.6 + g, g + i * (h + g), W * 0.4 - 2 * g, h]; })];
  for (const [i, s] of shots.slice(0, cells.length).entries()) {
    const [cx, cy, cw, ch] = cells[i], iw = s.w, ih = s.h, k = Math.max(cw / iw, ch / ih), sw = cw / k, sh = ch / k;
    let sub = subjectOf(s.f) || { x: 0.35, y: 0.35, w: 0.3, h: 0.3 };
    if (sub.w * iw > sw || sub.h * ih > sh) sub = oneOf(s.f) || sub;
    await opened(s, img => x.drawImage(img, clamp((sub.x + sub.w / 2) * iw - sw / 2, 0, iw - sw), clamp((sub.y + sub.h / 2) * ih - sh * 0.45, 0, ih - sh), sw, sh, cx, cy, cw, ch));
  }
  return c;
}

// ---------- Clips ----------

// Everything plays H.264. The other kinds are for phones whose encoder won't do it.
const CODECS = [['avc'], ['avc', 'avc1.4d0028'], ['avc', 'avc1.42e028'], ['hevc'], ['vp9']];
let codecAt = 0;
/**
 * Encodes a clip. `draw` paints each output frame on the canvas it is given, then yields. It may be started again. With `loose` it yields the time
 * of each frame, in seconds, instead of `fps` evenly spaced ones a second.
 */
async function encode(w, h, fps, draw, audio, loose = false) {
  const bitrate = Math.round(clamp(w * h * fps * 0.16, 2.5e6, 18e6)); let last = null;
  for (let i = codecAt; i < CODECS.length; i++) {
    const [codec, fullCodecString] = CODECS[i], rest = { bitrate, ...(fullCodecString ? { fullCodecString } : {}) }, kind = { codec, ...rest };
    if (!await MB.canEncodeVideo(codec, { width: w, height: h, ...rest }).catch(() => false)) continue;
    // A clip without its sound is better than none.
    for (const sound of audio ? [audio, null] : [null]) {
      try { const r = await encodeAs(kind, w, h, fps, draw, sound, loose); if (codecAt !== i) console.log('clips use', fullCodecString || codec); codecAt = i; return r; }
      catch (e) { if (ENDS.has(e?.message) || e?.message === 'No frames') throw e; console.warn('encode', fullCodecString || codec, e); last = e; }
    }
  }
  throw last || new Error('No video encoder');
}
let filmed = null;
/** Hears how far a single clip is: `tell` gets the share of its frames that are done, once the clip has said how many there will be. */
let counting = null;
const expect = n => { if (counting) counting.of = n; };
async function encodeAs(kind, w, h, fps, draw, audio, loose) {
  const c = canvas(w, h), ctx = c.getContext('2d', { alpha: false });
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
  // Dated when the video was filmed, so galleries file it there.
  if (filmed) output.setMetadataTags({ creationTime: filmed });
  const v = new MB.CanvasSource(c, { ...kind, keyFrameInterval: 1 });
  output.addVideoTrack(v, loose ? {} : { frameRate: fps }); // A frame rate makes it round every time to that.
  let a = null;
  if (audio) {
    const ac = await MB.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate });
    if (ac) output.addAudioTrack(a = new MB.AudioBufferSource({ codec: ac, bitrate: 128e3 }));
  }
  try {
    await output.start();
    const sound = a ? a.add(audio).then(() => a.close()) : null;
    sound?.catch(() => {});
    // Drawing is what's left of the wait for each frame. The graphics chip may do some of it later, and then it counts as encoding.
    let n = 0, poster = null, at = performance.now(); waited = 0;
    const drawn = () => { spend('drawing', at + waited); waited = 0; };
    for await (const t of draw(ctx, w, h)) { drawn(); await rest(); if (!n) poster = await thumb(c); at = performance.now(); await v.add(loose ? t : n / fps, 1 / fps); n++; at = spend('encoding', at); if (counting?.of) counting.tell(Math.min(1, n / counting.of)); }
    drawn(); at = performance.now(); v.close(); await sound;
    if (!n) throw new Error('No frames');
    await output.finalize(); spend('finishing clips', at);
    return { blob: new Blob([output.target.buffer], { type: 'video/mp4' }), poster };
  } catch (e) { await output.cancel().catch(() => {}); throw e; }
}

/** The most eventful stretch of the given length. With `room` (seconds), one closer than that to those in `avoid` counts for less, up to 15%.
 * Under a second nothing is gained: a moment that goes straight on is better than one that skips a few frames. */
export function busiest(frames, len, avoid = [], room = 0) {
  let best = null;
  const last = frames[frames.length - 1].t;
  for (const f of frames) {
    const a = f.t, b = a + len;
    if (b > last + 0.2 && best) break;
    if (avoid.some(s => a < s.b && b > s.a)) continue;
    const inside = frames.filter(x => x.t >= a && x.t < b);
    const s = inside.reduce((n, x) => n + x.action, 0) / inside.length, gap = Math.min(room, ...avoid.map(o => Math.max(a - o.b, o.a - b))), worth = room ? s * (gap < Math.min(1, room) ? 0.85 : 0.85 + 0.15 * gap / room) : s;
    if (!best || worth > best.worth) best = { a, b, s, worth };
  }
  return best;
}

/** The stretch of the given length with a chosen moment in the middle, or as near to that as the ends of the video allow. */
export function stretchAt(at, len, start, end) {
  const a = clamp(at - len / 2, start, Math.max(start, end - len));
  return { a, b: Math.min(end, a + len) };
}
/** Around `at` if a moment was chosen, else the most eventful stretch. */
const stretch = (src, A, len, at) => at == null ? busiest(A.frames, len) : stretchAt(at, len, src.start, src.end);

/** Two seconds at double speed, forwards and back, twice. */
async function boomerang(src, A, at = null) {
  const s = stretch(src, A, Math.min(2, src.duration), at), fps = 30, n = Math.max(4, Math.round((s.b - s.a) / 2 * fps));
  // These frames are all held in memory to play backwards, so they're kept to about 720p.
  const sink = sinkFor(src, 1280, 0, true), hold = [];
  for await (const g of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, i) => Math.min(s.a + 2 * i / fps, src.end - 0.01)))) if (g) hold.push(g.canvas);
  const loop = [...hold, ...hold.slice(1, -1).reverse()]; expect(2 * loop.length + 1);
  return encode(sink.w, sink.h, fps, async function* (ctx) {
    for (let r = 0; r < 2; r++) for (const f of loop) { ctx.drawImage(f, 0, 0); yield; }
    ctx.drawImage(hold[0], 0, 0); yield;
  }).finally(() => hold.forEach(c => { c.width = c.height = 0; }));
}

/** The times in the video that decoding can start from, over one stretch. Without them things only take longer. */
async function keyTimes(src, from, to) {
  const packets = new MB.EncodedPacketSink(src.video), only = { metadataOnly: true }, keys = [];
  try { for (let p = await packets.getKeyPacket(from, only); p && p.timestamp <= to; p = await packets.getNextKeyPacket(p, only)) keys.push(p.timestamp); } catch (e) { console.warn('key frames', e); }
  return keys;
}
/**
 * Where to begin the piece of `times` that ends before `end`, to play backwards. Each piece is decoded from the key frame before it, so it begins
 * right at one if it can: a piece that begins just before one has everything since the key frame before that decoded too.
 */
export function pieceFrom(times, keys, end, most) {
  const least = Math.max(0, end - most);
  for (let i = Math.max(1, least); i < end; i++) if (keys.some(k => k > times[i - 1] && k <= times[i])) return i;
  return least;
}
/** The liveliest few seconds played backwards. Only `most` frames are held in memory at a time. */
async function reverse(src, A, longest, most) {
  const s = busiest(A.frames, Math.min(4, src.duration)), fps = 30, sink = sinkFor(src, longest, most, true), used = new Set();
  const times = Array.from({ length: Math.max(4, Math.round((Math.min(s.b, src.end) - s.a) * fps)) }, (_, i) => s.a + i / fps).filter(t => t < src.end), keys = await keyTimes(src, times[0], times.at(-1));
  return encode(sink.w, sink.h, fps, async function* (ctx) {
    for (let end = times.length, from; end > 0; end = from) {
      const held = []; from = pieceFrom(times, keys, end, most);
      for await (const g of sink.canvasesAtTimestamps(times.slice(from, end))) if (g) { held.push(g.canvas); used.add(g.canvas); }
      for (const c of held.reverse()) { ctx.drawImage(c, 0, 0); yield; }
    }
  }).finally(() => used.forEach(c => { c.width = c.height = 0; }));
}

/** When to take each frame of the fast forward: `speed` times as fast, easing down to `slow` times between `a` and `b`. */
export function fastPlan(start, end, speed, fps, best = null, slow = 1) {
  const times = [], EASE = 0.5;
  for (let t = start; t < end - 0.001 && times.length < 5000;) {
    times.push(t);
    const away = best ? Math.max(best.a - t, t - best.b, 0) / EASE : 1, k = clamp(away), ease = k * k * (3 - 2 * k);
    // At high speeds one step could jump right over the best moment, so it never goes past where that starts.
    const next = t + (slow + (speed - slow) * ease) / fps; t = best && t < best.a && next > best.a ? best.a : next;
  }
  return times;
}
/** The whole video quickly. It slows down for the best moment if there's someone in it to see. */
async function fastForward(src, A, longest) {
  const speed = clamp(src.duration / 15, 3, 90), fps = 30, sink = sinkFor(src, longest, 3, true), long = Math.min(1.5, src.duration / 5);
  const s = busiest(A.frames, long), here = A.frames.filter(f => f.t >= s.a && f.t < s.b), alive = here.filter(isLively).length > here.length / 2;
  // Below 50 fps there aren't enough frames for real slow motion, so it only drops to the ordinary speed.
  const times = fastPlan(src.start, src.end, speed, fps, alive ? s : null, src.fps >= 50 ? 0.5 : 1);
  return { speed, ...await encode(sink.w, sink.h, fps, async function* (ctx) {
    for await (const g of sink.canvasesAtTimestamps(times)) if (g) { ctx.drawImage(g.canvas, 0, 0); yield; }
  }) };
}

/**
 * Works out slow motion from when the frames near the action were really taken, since phones change frame rate with the
 * light. Each output frame is a real one, `i`. Where a slow part has too few frames, `mix` is how far on it is to the next.
 */
export function slowPlan(times, a, b) {
  const T = [...times].sort((x, y) => x - y), gaps = T.slice(1).map((t, i) => t - T[i]).filter(g => g > 0), rate = 1 / (median(gaps) || 1 / 30);
  const per = Math.max(1, Math.round(rate / 30)), fps = clamp(rate / per, 10, 60), slow = per === 1 ? 0.5 : Math.max(1, Math.floor(per / 4)) / per, plan = [];
  for (let t = T[0], i = 0; t <= T[T.length - 1] + 1e-6;) {
    while (i + 1 < T.length && T[i + 1] <= t + 1e-6) i++;
    const gap = i + 1 < T.length ? T[i + 1] - T[i] : 0, part = gap ? (t - T[i]) / gap : 0;
    // Close enough to a real frame counts as being on it, so uneven timing can't build up. Only once for each frame, or a
    // gap where the camera dropped some would hold it there for ever.
    if (part > 0.75) t = T[++i]; else if (part < 0.25 && plan.at(-1)?.i !== i) t = T[i];
    const isSlow = t >= a && t < b;
    // The slow part can end halfway between two frames. That one is made as well, or the picture stands still for a moment.
    plan.push({ i, mix: t >= a && t < b + slow / fps && part >= 0.25 && part <= 0.75 && gap > 1 / 45 && part });
    if (plan.length > 5000) throw new Error('Slow motion never ends');
    t += (isSlow ? slow : 1) / fps;
  }
  return { T, fps, plan };
}
/** The most seconds to spend on frames in between, for a phone whose GPU is slow. */
export const patience = { seconds: 20 };
/** Whether the frames in between take too long, from the seconds each took so far. The first also gets the GPU ready, so it doesn't count. */
export function tooLong(took, left, most) {
  const used = took.slice(1).reduce((a, s) => a + s, 0);
  return took.length > 1 && used + used / (took.length - 1) * left > most;
}
/**
 * Normal speed, slowing down for the peak. The frames a slow part lacks are made (between.js). Where that can't be done it
 * blends if little has moved, since blending fast movement shows it twice, and else shows the real frame a bit longer.
 */
async function slowMotion(src, A, longest, at = null) {
  const s = stretch(src, A, Math.min(1.2, src.duration), at), from = Math.max(src.start, s.a - 0.9), to = Math.min(src.end, s.b + 0.9), times = [];
  for await (const p of new MB.EncodedPacketSink(src.video).packets(undefined, undefined, { metadataOnly: true })) if (p.timestamp >= from && p.timestamp < to) times.push(p.timestamp);
  if (times.length < 2) throw new Error('No frames');
  const { T, fps, plan } = slowPlan(times, s.a, s.b), sink = sinkFor(src, longest, 3, true); expect(plan.length);
  return encode(sink.w, sink.h, fps, async function* (ctx) {
    const frames = sink.canvases(T[0], to), pull = async () => (await frames.next()).value, took = [];
    let now = null, next = await pull(), maker = null, left = plan.filter(p => p.mix).length, made = 0;
    const make = part => {
      if (!maker) return null;
      const at = performance.now(); let c = null;
      try { c = maker.make(now.canvas, now.timestamp, next.canvas, next.timestamp, part); took.push((performance.now() - at) / 1000); if (tooLong(took, left - 1, patience.seconds)) throw new Error('too slow here'); }
      catch (e) { console.warn('In-between frames stopped', e); c = null; maker.close(); maker = null; }
      left--; if (c) made++; spend('in-between frames', at); return c;
    };
    try {
      if (left) try { maker = between(sink.w, sink.h); } catch (e) { console.warn('No in-between frames', e); }
      for (const { i, mix } of plan) {
        while (next && (!now || next.timestamp <= T[i] + 1e-4)) { now = next; next = await pull(); }
        if (!now) return;
        const c = mix && next ? make(mix) : null; ctx.drawImage(c || now.canvas, 0, 0);
        if (mix && next && !c && compare(measure(now.canvas), measure(next.canvas)).area < 0.004) { ctx.globalAlpha = 0.5; ctx.drawImage(next.canvas, 0, 0); ctx.globalAlpha = 1; }
        yield;
      }
    } finally { maker?.close(); if (took.length) console.log(`${made} of ${plan.filter(p => p.mix).length} in-between frames made`); await frames.return?.(); }
  });
}

/** The video's own sound for each part, at the time it plays in the clip, with the music under it. */
async function soundOf(src, parts, total, style, song) {
  const rate = src.audio ? await src.audio.getSampleRate() : 48000, fade = 0.08;
  const music = style ? await compose(style, total, rate, song).catch(e => { console.warn('music', e); return null; }) : null;
  if (!src.audio && !music) return null;
  const mix = new AudioBuffer({ length: Math.ceil(total * rate), numberOfChannels: 2, sampleRate: rate });
  if (src.audio) try {
    const sink = new MB.AudioBufferSink(src.audio);
    // Without music, the sound of a moment goes on under the photo after it. It would be dead silent there, as if the clip were broken.
    const under = i => !style && parts[i + 1]?.shot ? parts[i + 1].n / 30 : 0, heard = parts.map((p, i) => ({ ...p, b: Math.min(src.end, p.b + under(i)) })).filter(p => !p.shot);
    for (const p of heard) for await (const { buffer, timestamp } of sink.buffers(p.a, p.b)) {
      const F = fade * rate, p0 = Math.round((timestamp - p.a) * rate), len = Math.round((p.b - p.a) * rate), base = Math.round(p.at * rate);
      for (let c = 0; c < 2; c++) {
        const i = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)), o = mix.getChannelData(c);
        for (let k = 0; k < i.length; k++) {
          const q = p0 + k; if (q < 0 || q >= len || base + q >= o.length) continue;
          o[base + q] = i[k] * Math.min(1, q / F, (len - q) / F);
        }
      }
    }
  } catch (e) { console.warn('sound', e); if (!music) return null; }
  if (music) for (let c = 0; c < 2; c++) { const o = mix.getChannelData(c), m = music.getChannelData(c); for (let k = 0; k < o.length; k++) o[k] = Math.tanh(0.9 * o[k] + 1.5 * (m[k] || 0)); }
  return mix;
}

/** What comes in over what was there before. `k` goes from 0 to 1. */
const TRANSITIONS = [
  (x, old, w, h, k) => { x.globalAlpha = 1 - k; x.drawImage(old, 0, 0); x.globalAlpha = 1; },
  (x, old, w, h, k) => { x.drawImage(old, -w * k * k * (3 - 2 * k), 0); },
  (x, old, w, h, k) => { const z = 1 + 0.35 * k; x.globalAlpha = 1 - k; x.drawImage(old, (w - w * z) / 2, (h - h * z) / 2, w * z, h * z); x.globalAlpha = 1; },
];

/** What goes into each length of the highlights: how many moments at most, how long each is against the usual, and how many photos at most. */
const SIZES = { short: [3, 0.7, 2], usual: [4, 1, 3], long: [8, 1, 5] };
/** Which moments and photos, in order, and when each comes. Everything lasts a whole number of beats. */
export function cutPlan(frames, duration, end, beat, shots, size = 'usual') {
  const [many, share, pics] = SIZES[size], fps = 30, len = Math.max(2, Math.round(share * clamp(duration / 6, 1, 1.8) / beat)) * beat, parts = [];
  // A few seconds hardly hold more than three moments anyway, so then a short one has two.
  const wanted = size === 'short' && duration < 8 ? 2 : many;
  const dull = 0.1 * Math.max(...frames.map(f => f.action));
  const choose = room => {
    const got = []; let top = 0;
    // Fewer moments rather than one that's black or a blur.
    while (got.length < wanted) { const s = busiest(frames, len, got, room); if (!s || s.s < 0.2 * top) break; top ||= s.s; got.push({ a: s.a, b: Math.min(s.b, end) }); }
    // One that begins black or as a blur begins later, by whole beats.
    for (const c of got) { const f = frames.filter(f => f.t >= c.a && f.t < c.b), k = f.findIndex(f => f.action >= dull); if (k > 1) c.a = Math.max(c.a, c.b - Math.floor((c.b - f[k].t) / beat + 1e-6) * beat); }
    return got.filter(c => c.b - c.a > 0.6).sort((a, b) => a.a - b.a);
  };
  // Rather one from elsewhere that's nearly as good than the next piece of the same stretch, if the video is long enough to choose. Only if they're as many and as long, or a
  // short video loses one and the lengths no longer differ.
  const apart = choose(clamp((duration - many * len) / many, 0, 4)), close = choose(0), sum = l => l.reduce((n, c) => n + c.b - c.a, 0), used = apart.length === close.length && Math.abs(sum(apart) - sum(close)) < 0.4 ? apart : close;
  const photos = shots.slice(0, Math.min(pics, used.length)); let nth = 0, had = frames[0].t;
  // The best photos, but in the order they were taken, each after the moment it belongs to or came after. Those from older takes have no time.
  const after = photos.map((_, i) => i);
  if (photos.every(p => p.f?.t != null)) { photos.sort((a, b) => a.f.t - b.f.t); for (let i = photos.length - 1; i >= 0; i--) after[i] = Math.max(i, Math.min(used.filter(c => c.a <= photos[i].f.t).length, after[i + 1] ?? used.length) - 1); }
  for (const c of used) {
    const shot = photos[after.indexOf(nth)], beats = (c.b - c.a) / beat, short = (Math.ceil(beats - 0.01) - beats) * beat;
    // One cut off by the end of the video begins a little earlier, if nothing is in the way, or the photo after it comes off the beat.
    if (shot && short > 0.02 && c.a - short >= had && frames.every(f => f.action >= dull || f.t < c.a - short - 0.1 || f.t >= c.a)) c.a -= short;
    had = c.b; c.nth = nth++; parts.push(c);
    if (shot) parts.push({ shot, a: 0, b: 2 * beat });
  }
  // Times are rounded to whole frames so the sound stays with the picture.
  let total = 0; for (const p of parts) { p.n = Math.max(1, Math.round((p.b - p.a) * fps)); p.at = total; total += p.n / fps; }
  return { parts, total, len, nth };
}
/** The shortest video that highlights are made of, in seconds. */
export const FILM = 5;
/**
 * The same for moments the person pinned: a stretch around each, in order. The fewer there are the longer each is, or a single one would hardly be a film. Those
 * that overlap, or have less than a beat between them, become one. After a moment may come its own photo: `shots` has one for each pin, or nothing.
 */
export function pinPlan(pins, start, end, beat, shots) {
  const fps = 30, parts = []; let best;
  // Whole beats, all of it in the video. Longer than the video is all of the video.
  const fit = c => { const long = Math.ceil((c.b - c.a) / beat - 0.01) * beat, a = clamp((c.a + c.b - long) / 2, start, Math.max(start, end - long)); return { ...c, a, b: Math.min(end, a + long) }; };
  // As many cuts as there can be, in a film that isn't too short. Then as close as possible to the length that suits so many.
  for (let n = 2; n <= Math.max(2, Math.round(4 / beat)); n++) {
    const len = n * beat; let clips = [...pins].sort((a, b) => a - b).map(t => ({ a: t - len / 2, b: t + len / 2, pins: [t] }));
    for (let before = 0; before !== clips.length;) {
      before = clips.length;
      clips = clips.map(fit).reduce((all, c) => { const last = all.at(-1); if (last && c.a - last.b < beat - 1e-6) { last.b = Math.max(last.b, c.b); last.pins = [...last.pins, ...c.pins]; } else all.push(c); return all; }, []);
    }
    const enough = clips.reduce((s, c) => s + c.b - c.a, 0) >= 2.5, off = Math.abs(n - (1 + 3 / clips.length) / beat);
    if (!best || enough > best.enough || enough === best.enough && (clips.length > best.clips.length || clips.length === best.clips.length && off < best.off)) best = { len, clips, enough, off };
  }
  const { len, clips } = best;
  // Up to four photos, evenly spread, the last at the end. Not after a stretch that the end of the video cut off, as it would come off the beat.
  const many = Math.min(4, clips.length);
  clips.forEach((c, i) => {
    c.nth = i; parts.push(c); const [shot] = c.pins.slice(c.pins.length >> 1).concat(c.pins).map(t => shots[pins.indexOf(t)]).filter(Boolean), whole = Math.abs((c.b - c.a) / beat - Math.round((c.b - c.a) / beat)) < 0.01;
    if (shot && whole && Math.floor((i + 1) * many / clips.length) > Math.floor(i * many / clips.length)) parts.push({ shot, a: 0, b: 2 * beat });
  });
  let total = 0; for (const p of parts) { p.n = Math.max(1, Math.round((p.b - p.a) * fps)); p.at = total; total += p.n / fps; }
  return { parts, total, len, nth: clips.length };
}
/** How many seconds each length would be with this tune, or null where it wouldn't really differ from the usual. */
export function lengths(m, tune, photos) {
  const all = {}, shots = Array(photos).fill({});
  for (const k in SIZES) all[k] = cutPlan(m.frames, m.end - m.start, m.end, beatOf(tune || m.style), shots, k).total;
  if (all.short > 0.8 * all.usual) all.short = null;
  if (all.long < 1.2 * all.usual) all.long = null;
  return all;
}
/** Which tune suits a video, by how much the picture changes. */
const styleOf = frames => styleFor(frames.reduce((n, f) => n + f.move.amount, 0) / frames.length);
/** The little of the analysis that the highlights need, as text, so another version doesn't have to look at the whole video again. */
export function noteMoments(A, { start, end }) {
  const r = v => +v.toFixed(4); // Not the times: evenly spaced, a rounded one can fall just outside a stretch.
  // For learning from what's pinned: what kind of moment each frame is that the AI looked at.
  const looks = A.frames.filter(f => f.seen).map(f => [+f.t.toFixed(2), ...traitsOf(f).map(v => +v.toFixed(2))]);
  return JSON.stringify({ v: 1, start, end, style: styleOf(A.frames), ...looks.length && { looks }, frames: A.frames.map(f => { const s = subjectOf(f); return [f.t, ...[f.action, f.move.amount, ...s ? [s.x, s.y, s.w, s.h] : []].map(r)]; }) });
}
/** What `noteMoments` wrote. Gives null if the highlights can't use it. `looks` is empty in notes from before there were pins. */
export function readMoments(text) {
  try {
    const m = JSON.parse(text), start = Math.max(0, m.start), kept = m.frames.filter(([t]) => t >= 0); if (m.v !== 1 || !kept.length || !(m.end > start)) return null;
    beatOf(m.style);
    // Notes from before v0.1.44 may hold what another app had cut off, before 0. See `open`.
    const looks = (Array.isArray(m.looks) ? m.looks : []).filter(l => Array.isArray(l) && l.length === TRAITS.length + 1 && l.every(Number.isFinite)).map(([t, ...traits]) => [t, traits]);
    return { ...m, start, looks, frames: kept.map(([t, action, amount, x, y, w, h]) => ({ t, action, move: { amount, x: 0.5, y: 0.5 }, faces: [], objects: [], about: w == null ? null : { x, y, w, h } })) };
  } catch { return null; }
}

/**
 * The best few moments with the best photos between them, cut on the beat, with a slow push in on each and a film look. With a wide
 * video too, it opens on that, and a later moment starts wide and then cuts in close without a break. `tune` is the music, '' for none,
 * and `song` which one of that mood. With `pins` it's made of those moments, and `shots` has the photo of each.
 */
async function highlights(src, A, longest, shots, tune, W, size = 'usual', song = 0, pins = null) {
  const beat = beatOf(tune || A.style || styleOf(A.frames)), fps = 30, { parts, total, len, nth } = pins ? pinPlan(pins, src.start, src.end, beat, shots) : cutPlan(A.frames, src.duration, src.end, beat, shots, size); expect(parts.reduce((n, p) => n + p.n, 0));
  // How many frames of each moment come from the wide video. The cut comes on a beat. A pinned moment is seen as it was pinned, so there it comes before the pin, also in the first one.
  for (const p of parts) {
    const n = !W || p.shot ? 0 : p.pins ? (p.nth === 0 || p.nth === 2) && Math.round(Math.floor((clamp(p.pins[0] - p.a, 0, len / 2) + 1e-6) / beat) * beat * fps) : p.nth === 0 && nth > 1 ? p.n : p.nth === 2 || nth === 1 ? Math.min(p.n, Math.round(Math.floor(len / beat / 2) * beat * fps)) : 0;
    p.wide = n && W.has(p.a, p.a + (n - 1) / fps) && await wideShows(src, W, [0, 0.5, 1].map(k => p.a + k * (n - 1) / fps)) ? n : 0;
  }
  const share = W && wideShare([], W.width, W.height), wideSink = W && sinkFor(W, longest / share, 3);
  const sink = sinkFor(src, longest, 3, true), soundAt = performance.now(), sound = await soundOf(src, parts, total, tune || null, song).catch(e => { console.warn('sound', e); return null; }); spend('sound', soundAt);
  const old = canvas(sink.w, sink.h), oldCtx = old.getContext('2d');
  // The camera with two lenses films a little under 30 frames a second, or 60. Fitted to 30, a frame would come twice every half second and the
  // picture seem to stop, so then each frame keeps its own time. Of 53 a second, every other one is used.
  const loose = src.fps > 22 && src.fps < 29 || src.fps > 31 && src.fps < 58;
  return encode(sink.w, sink.h, fps, async function* (ctx, w, h) {
    for (const [pi, p] of parts.entries()) {
      // A moment that goes on where the last one ended is the same shot: a transition would show it twice over. The push in just turns back.
      const q = parts[pi - 1], same = q && !q.shot && !p.shot && p.a - q.b < 0.05 && q.wide < q.n && !p.wide;
      const at = p.pins?.[0] ?? p.a, f = p.f = same ? q.f : p.shot?.f || A.frames.reduce((x, y) => Math.abs(y.t - at) < Math.abs(x.t - at) ? y : x);
      const s = f.about || subjectOf(f) || { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, cx = clamp(s.x + s.w / 2), cy = clamp(s.y + s.h / 2);
      if (pi) oldCtx.drawImage(ctx.canvas, 0, 0);
      const still = p.shot && await createImageBitmap(p.shot.blob, { resizeWidth: Math.round(w * 1.1), resizeQuality: 'high' });
      const show = (img, i, wide) => {
        // The wide picture is cut like the photos, and moves towards what the normal lens sees: the middle half of it.
        const k = i / p.n, z = pi % 2 ? 1.1 - 0.1 * k : 1 + 0.1 * k, s = wide ? share : 1, iw = img.width, ih = img.height * s, bw = img.width * s / z, bh = ih / z;
        const mid = (c, whole) => wide ? clamp((0.25 + c / 2) / whole) : c;
        paint(ctx, img, w, h, 'film', { x: (iw - bw) * mid(cx, 1), y: (ih - bh) * mid(cy, s), w: bw, h: bh });
        if (pi && !same && i < 8) TRANSITIONS[pi % 3](ctx, old, w, h, (i + 1) / 9);
      };
      if (still) { for (let i = 0; i < p.n; i++) { show(still, i); yield p.at + i / fps; } still.close(); continue; }
      let i = 0;
      const times = (to, end, at) => Array.from({ length: to - i }, (_, k) => Math.min(at(p.a + (i + k) / fps), end - 0.001));
      /**
       * The frames from `i` up to `to`, each at its own time. Not one that comes right after another or right before a cut. While the video has no new
       * ones, as when nothing changes in a recording of a screen, the last is shown again: the transition and the push in go on.
       */
      const own = async function* (from, V, to, at, wide) {
        const first = at(p.a), least = V.fps > 45 ? 0.8 : 0.3, begin = i; let last = begin - 1, held = null;
        const put = j => { last = j; show(held, j, wide); i = Math.min(to, j + 1); return p.at + j / fps; };
        const hold = function* (until) { while (held && until - last > 1.9) yield put(last + 1); };
        for await (const g of from.canvases(first + begin / fps, Math.min(V.end, first + to / fps))) {
          const j = Math.max(begin, (g.timestamp - first) * fps); yield* hold(j);
          held = g.canvas; if (j - last >= least && to - j >= 0.3) yield put(j);
        }
        // Where the wide video ends, the normal one takes over.
        if (!wide) yield* hold(to);
      };
      // If the wide video stops working, the normal one takes over.
      if (p.wide) try {
        if (loose) { yield* own(wideSink, W, p.wide, W.at, true); if (p.wide - i < 3) i = p.wide; }
        else for await (const g of wideSink.canvasesAtTimestamps(times(p.wide, W.end, W.at))) { if (!g) break; show(g.canvas, i, true); i++; yield; }
      } catch (e) { console.warn('wide', e); }
      if (loose) { yield* own(sink, src, p.n, t => t); continue; }
      for await (const g of sink.canvasesAtTimestamps(times(p.n, src.end, t => t))) { if (g) show(g.canvas, i); i++; yield; }
    }
  }, sound, loose);
}

// ---------- The wide-angle video filmed beside it ----------

/**
 * How much of a wide picture to show, as a share of its height from the top. Held upright, the bottom quarter is mostly ground and the
 * legs of whoever is filming, and everything the normal lens sees is above it. It stays if a person or pet reaches into it. Gives 0 if whoever
 * is filming takes up too much. `seen` is what the finder saw in it. It often takes such legs for a sofa, and is never sure of them (0.47
 * at most, against 0.8 for a real person), so doubtful people low in the picture are legs, and only sure ones are someone.
 */
export function wideShare(seen, W, H, faces = 0) {
  const usual = Math.min(1, W * 4 / 3 / H), low = o => o.y + o.h;
  if (seen.some(o => isAlive(o) && o.score > (o.y < 0.5 ? 0.45 : 0.6) && o.y < usual && low(o) > usual)) return 1;
  const legs = faces ? [] : seen.filter(o => o.label === 'person' && o.score < 0.6 && o.y > 0.5 && low(o) > 0.95 && o.w > 0.05), share = Math.min(usual, ...legs.map(o => o.y - 0.01));
  return share < 0.65 ? 0 : share;
}
/** Opens it. `shift` plus a time in it is the same moment in the main video, so the same `part` is used. Gives null if it can't be used: the take does without. */
async function openWide(wide, part) {
  const shift = wide.shift || 0;
  try { const w = await open(await wide.get(), part && { from: part.from - shift, to: part.to - shift }); return { ...w, at: t => t - shift, has: (a, b) => a - shift >= w.start && b - shift < w.end }; }
  catch (e) { console.warn('No wide video', e); return null; }
}
/** Whether the wide lens shows next to nothing beside the normal one: a finger over it, say. In four real pairs it never had less than 0.47 of the detail. */
const isCovered = (wide, normal) => wide.sharp < 0.25 * normal.sharp;
/** Whether it shows something at each of these times. */
async function wideShows(src, W, times) {
  const a = sinkFor(src, 640), b = sinkFor(W, 640);
  try { for (const t of times) { const x = await a.getCanvas(t), y = await b.getCanvas(W.at(t)); if (!y || x && isCovered(measure(y.canvas), measure(x.canvas))) { console.log('nothing to see through the wide lens at', t.toFixed(1)); return false; } } }
  catch (e) { console.warn('wide', e); }
  return true;
}
/** The same moments as the best shots, seen wide. The first `most` that are any good and don't look alike. */
async function wideViews(W, shots, step, most, use) {
  const full = new MB.VideoSampleSink(W.video), little = sinkFor(W, 640), had = [];
  for (const { f } of shots) {
    if (had.length >= most) break;
    await rest(); if (!W.has(f.t, f.t)) continue;
    // With faces it stays at the very moment that was picked, or someone may blink. Otherwise the sharpest one nearby.
    const { t, view } = f.faces.length ? { t: W.at(f.t) } : await refine(W, { ...f, t: W.at(f.t), faces: [], objects: [] }, step, true), pic = view || (await little.getCanvas(t))?.canvas;
    if (!pic) continue;
    const look = { m: measure(pic), faces: [], objects: [] }; if (isCovered(look.m, f.m)) continue;
    const share = wideShare(finder.ready() ? await finder.find(pic).catch(() => []) : [], W.width, W.height, f.faces.length);
    if (!share || had.some(h => alike(h, look, 2))) continue;
    const sample = await sampleAt(full, t); if (!sample) continue;
    const img = canvas(W.width, W.height * share);
    try { sample.draw(img.getContext('2d'), 0, 0, W.width, W.height); } finally { sample.close(); }
    had.push(look); await use(img); img.width = img.height = 0; await breathe();
  }
}

// ---------- A second opinion from Gemini Nano ----------

export const JUDGE_PROMPT = n => `These are ${n} photos from the same short video, numbered 1 to ${n}. Pick the one that works best as a photo: a clear subject, people smiling and looking at the camera with open eyes, babies, children and pets at their best, nice timing and framing. Also list any that are clearly bad (subject blurred, eyes shut, subject missing or cut off).
Reply with exactly three lines and nothing else:
BEST: <number>
BAD: <numbers separated by commas, or none>
TITLE: <what is happening, in 2 to 5 plain words>`;

/** Reads Nano's reply. Anything that doesn't make sense is ignored. */
export function readVerdict(text, n) {
  // After an empty "BAD:" comes the next label, and a number in the title isn't a photo.
  const line = k => (new RegExp(`${k}[^\\w\\n]*[:：]\\s*(?![^\\w\\n]*(?:BEST|BAD|TITLE)[^\\w\\n]*[:：])(.+)`, 'i').exec(text || '') || [])[1] || '';
  const nums = s => (s.match(/\d+/g) || []).map(Number).filter(x => x >= 1 && x <= n).map(x => x - 1);
  const best = nums(line('BEST'))[0];
  if (best == null) return null;
  const title = line('TITLE').replace(/["*_#`]/g, '').replace(/\.$/, '').trim();
  return { best, bad: nums(line('BAD')).filter(x => x !== best), title: title.length <= 48 ? title : '' };
}
/** Nano's favourite goes first and its rejects go, as long as at least three shots stay. */
export function applyVerdict(shots, v) {
  const order = [shots[v.best], ...shots.filter((_, i) => i !== v.best && !v.bad.includes(i)), ...v.bad.map(i => shots[i]).filter(Boolean)];
  return order.slice(0, Math.max(Math.min(3, shots.length), shots.length - v.bad.length));
}

// ---------- The whole take ----------

/**
 * Makes everything. `emit` gets each finished item: {kind, title, type, blob, best?}. One that fails is skipped, so a
 * phone that can't make one sort of clip still gives the rest. `light` makes smaller photos and clips, for a video that was
 * too much for the phone the first time. `skip` lists kinds not to make. `wide` is the wide-angle video filmed at the same time, if
 * there is one: { get, shift }, where `get` gives its blob. `part` is the stretch to use, as in `open`. `taste` is what was learned from pins, as in
 * taste.js: it leans the choice of the photos and of what's in the Highlights, a little.
 */
export async function makeTake(blob, { emit, judge, light = false, skip = [], music = true, song = () => 0, evenCalm = false, wide = null, part = null, taken = null, taste = null, progress = () => {} }) {
  progress = living(progress); await rest(); counting = null; filmed = taken ? new Date(taken) : null; spent = {}; during = null; let at = performance.now();
  const keep = emit; emit = async item => { const from = performance.now(); try { return await keep(item); } finally { spend('saving', from); } };
  const src = await open(blob, part), failed = [], longest = light ? 1280 : 1920;
  if (src.duration < 0.8) throw new Error('That video is too short. Try one of at least a second.');
  at = spend('opening', at);
  progress(0.02, src.duration > 120 ? 'Watching your video. It’s a long one, so this takes a while' : 'Watching your video');
  const A = await analyse(src, p => progress(0.02 + p * 0.48, 'Finding the best moments'));
  if (taste) leanTo(A.frames, taste);
  // What the Highlights choose from. The notes get the same, so that another version has the same moments.
  const film = taste ? { ...A, frames: A.frames.map(f => ({ ...f, action: f.action * (1 + f.lean) })) } : A;
  // When nothing happens, a photo or two and the fast forward say it all. Looking around a place gives a little more.
  const calm = A.calm && src.duration >= 5 && !evenCalm, around = calm && median(A.frames.map(f => f.move.amount)) > 0.07;
  const best = pickBest(A.frames, calm ? around ? 3 : 2 : Math.round(clamp(src.duration / 2.5, 3, 5)));
  console.log(`${A.frames.length} frames, ${A.frames.filter(f => f.faces.length).length} with faces, ${best.length} chosen, ${Math.round(src.fps)} fps, ${src.width}x${src.height}${src.hdr ? ' HDR' : ''}`);
  const jobs = [], job = (label, fn, kind) => { if (!skip.includes(kind)) jobs.push([label, fn]); };
  const photo = async (kind, title, c, extra) => emit({ kind, title, type: 'photo', width: c.width, height: c.height, blob: await toBlob(c), thumb: await thumb(c), ...extra });
  const clip = (kind, title, r, extra) => emit({ kind, title, type: 'video', blob: r.blob, thumb: r.poster, ...extra });

  // 13 frames of the reverse take no more memory than a 2 s boomerang does. Without one, or with a shorter one, it holds fewer.
  const most = calm || skip.includes('boomerang') || src.duration < 2 ? 10 : 13;
  const W = wide && !light && !skip.includes('wide') ? await openWide(wide, part) : null;
  // A full-size 4K picture is 33 MB, so each is kept as a JPEG and only one is opened at a time.
  let shots = [], title = '', judged = false; const full = new MB.VideoSampleSink(src.video), size = light ? fitSize(src, 1920) : { w: src.width, h: src.height };
  const opened = async (s, use) => { const at = performance.now(), img = await createImageBitmap(s.blob); spend('opening photos', at); try { return await use(img); } finally { img.close(); } };
  job('Picking your best shots', async () => {
    const small = [];
    for (const first of best) {
      const f = await refine(src, first, A.step), sample = await sampleAt(full, f.t);
      if (!sample) continue;
      const img = canvas(size.w, size.h);
      try { sample.draw(img.getContext('2d'), 0, 0, img.width, img.height); } finally { sample.close(); }
      if (judge) { const k = 640 / Math.max(img.width, img.height), c = canvas(img.width * k, img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); small.push(c.toDataURL('image/jpeg', 0.85)); }
      shots.push({ f, blob: await toBlob(img), thumb: await thumb(img), w: img.width, h: img.height });
      img.width = img.height = 0; await breathe(); await rest();
    }
    if (!shots.length) throw new Error('No frames');
    if (judge) {
      progress(null, 'Asking Gemini Nano for its favourites');
      const asked = performance.now(), v = await judge(small).catch(() => null); spend('Nano', asked);
      if (v) { judged = true; title = v.title; shots = applyVerdict(shots, v); }
    }
    for (const [i, s] of shots.entries()) await emit({ kind: 'best', title: i ? 'Best shot' : 'Top pick', type: 'photo', width: s.w, height: s.h, blob: s.blob, thumb: s.thumb, at: s.f.t, ...(i ? {} : { best: true }) });
  });
  if (W) job('Looking at the wide view', () => wideViews(W, shots, A.step, calm ? 1 : 2, img => photo('wide', 'Wide view', img)));
  if (around) {
    job('Trying some looks', async () => opened(shots[0], img => photo('filter', 'Black and white', styled(img, 'mono'))), 'filter');
    job('Playing it backwards', async () => clip('reverse', 'Reverse', await reverse(src, A, longest, most)), 'reverse');
  }
  if (!calm) {
    job('Cropping in', async () => {
      // One is enough: of someone if there is anyone, else of whatever stands out.
      for (const s of [...shots.filter(s => isLively(s.f)), ...shots.filter(s => !isLively(s.f))]) {
        const box = goodCrop(s.f, s.w, s.h, 4 / 5);
        // Not worth offering if it's nearly the whole picture anyway.
        if (!box || box.w * box.h > s.w * s.h * 0.72 || Math.min(box.w, box.h) < 240) continue;
        await opened(s, img => photo('crop', 'Smart crop', styled(img, null, box))); return;
      }
    }, 'crop');
    job('Trying some looks', async () => {
      // Each on its own photo.
      const looks = [['mono', 'Black and white'], ['film', 'Film']];
      for (let i = 0; i < looks.length && i < shots.length; i++) await opened(shots[i], img => photo('filter', looks[i][1], styled(img, looks[i][0])));
    }, 'filter');
    job('Making a collage', async () => { if (shots.length >= 3) await photo('collage', 'Collage', await collage(shots, opened)); }, 'collage');
    if (src.duration >= FILM) job('Cutting a highlight clip', async () => { const tune = music ? styleOf(A.frames) : '', which = tune ? { song: song(tune) } : {}; await clip('highlight', 'Highlights', await highlights(src, film, longest, shots, tune, W, 'usual', which.song), { tune, ...which }); }, 'highlight');
    job('Making a boomerang', async () => clip('boomerang', 'Boomerang', await boomerang(src, A)), 'boomerang');
    job('Playing it backwards', async () => clip('reverse', 'Reverse', await reverse(src, A, longest, most)), 'reverse');
    if (src.duration >= 2) job('Slowing down the action', async () => clip('slow', 'Slow motion', await slowMotion(src, A, longest)), 'slow');
  }
  if (src.duration >= 5) job('Speeding things up', async () => { const r = await fastForward(src, A, longest); await clip('fast', `Fast forward ${Math.round(r.speed)}×`, r, shots[0] && { thumb: shots[0].thumb }); }, 'fast');

  const clips = 4; let done = 0;
  const weight = j => /shots|Crop|looks|collage|wide/i.test(j[0]) ? 1 : clips, total = jobs.reduce((n, j) => n + weight(j), 0);
  for (const j of jobs) {
    progress(0.5 + 0.5 * done / total, j[0]); await alone(j, failed);
    done += weight(j); await breathe(); await rest();
  }
  progress(1, 'Done');
  return { duration: src.duration, width: src.width, height: src.height, hdr: src.hdr, failed, title, judged, fps: src.fps, quiet: A.quiet, calm, analysis: A, moments: noteMoments(film, src) };
}

/** Does one job, `[label, fn]`, and times it, together with others of the same name. If it fails the others still go on, unless everything has to stop. */
async function alone([label, fn], failed) {
  const at = performance.now(); during = { parts: {} };
  try { await fn(); } catch (e) { if (ENDS.has(e?.message)) throw e; console.warn(label, e); failed.push(label + ': ' + (e?.message || e)); } finally { const { parts } = during; during = null; spend(label, at); for (const [k, p] of Object.entries(parts)) { const q = spent[label].parts[k] ??= { s: 0, n: 0, parts: {} }; q.s += p.s; q.n += p.n; } }
}

/** One frame of the video as a full-size photo. */
export async function grab(blob, time) {
  const src = await open(blob), sample = await new MB.VideoSampleSink(src.video).getSample(clamp(time, src.start, src.end - 0.001));
  if (!sample) throw new Error('No frame there');
  const img = canvas(src.width, src.height);
  try { sample.draw(img.getContext('2d'), 0, 0, img.width, img.height); } finally { sample.close(); }
  return { blob: await toBlob(img), thumb: await thumb(img) };
}

/**
 * One more clip for a take that's done. `kind` is 'slow' or 'boomerang', around the time `at`, or 'highlight': another version of that, with this
 * `tune` ('' for none), `song` and `size`. `shots` are the photos for it, `when` their times if they're known, and `moments` what `readMoments` gave; without that the video is looked at again
 * and `remember` gets the text to keep. `had` is the tune and size of the version it comes from. Fails with 'stopped' after stop().
 * `part` is the stretch the take was made from, as in `open`. A chosen moment can be anywhere in the video, so it has none.
 */
export async function makeClip(blob, { kind, at = 0, tune = '', song = 0, size = 'usual', had = {}, shots = [], when = [], moments = null, remember = async () => {}, light = false, wide = null, part = null, taken = null, progress = () => {} }) {
  progress = living(progress); await rest(); filmed = taken ? new Date(taken) : null; spent = {}; during = null; counting = null;
  const src = await open(blob, part), longest = light ? 1280 : 1920;
  let from = 0.03, told = -1; const tell = p => { const all = from + (1 - from) * p; if (all - told > 0.01) progress(told = all); };
  try {
    if (kind !== 'highlight') { counting = { tell }; const r = await (kind === 'slow' ? slowMotion(src, null, longest, at) : boomerang(src, null, at)); return { blob: r.blob, thumb: r.poster }; }
    let A = moments;
    if (!A) {
      const text = noteMoments(await analyse(src, p => { if (p - told > 0.01) progress(0.03 + 0.67 * (told = p), 'Looking at your video again'); }), src);
      await remember(text); A = readMoments(text); from = 0.7; told = -1; await rest();
    }
    // Someone who asked for another length of the same mood has no use for the length it has. With another mood it's still worth it, at the usual one.
    const long = lengths(A, tune, shots.length), fits = long[size] != null, note = `Your video is too short for a ${size === 'long' ? 'longer' : 'shorter'} version`;
    if (!fits && tune === had.tune) throw new Error(note + '.');
    const W = wide && !light ? await openWide(wide, part) : null, nobody = { faces: [], objects: [], move: { amount: 0 } };
    counting = { tell }; const r = await highlights(src, A, longest, shots.map((blob, i) => ({ blob, f: { ...nobody, t: when[i] } })), tune, W, fits ? size : 'usual', song);
    return { blob: r.blob, thumb: r.poster, size: fits ? size : 'usual', note: fits ? '' : note + ', so it’s the usual length' };
  } finally { counting = null; }
}

/** How far to look for a sharper frame than the pinned one, in seconds. Any further, it could be another expression. The first may have begun a frame earlier, so it's within 0.1. */
const VERY_NEAR = 0.06;
/**
 * What the person asked for of the moments they pinned, for a take that's done. `pins` are times in the whole video, `kinds` some of 'photo', 'highlight', 'slow' and
 * 'boomerang'. `emit` gets each item as soon as it's there, as in `makeTake`; it may fail with 'stopped' or 'storage', which ends the rest. `moments` is what `readMoments`
 * gave: it only says where someone is, and without it nothing is looked at again. `had(kind, pin)` says whether the take has that photo or clip already: it isn't made again. Gives what failed. Fails with 'stopped' after stop().
 */
export async function makePins(blob, { pins, kinds, emit, had = () => false, moments = null, tune = '', song = 0, light = false, wide = null, taken = null, progress = () => {} }) {
  progress = living(progress); await rest(); filmed = taken ? new Date(taken) : null; spent = {}; during = null; counting = null;
  const src = await open(blob), longest = light ? 1280 : 1920, size = light ? fitSize(src, 1920) : { w: src.width, h: src.height }, has = k => kinds.includes(k), film = has('highlight') && src.duration >= FILM;
  // Everyone's place, but only from close by: the notes may be of a part of the video.
  const nobody = { faces: [], objects: [], move: { amount: 0 }, about: null }, looked = moments?.frames || [];
  const near = t => looked.reduce((a, f) => Math.abs(f.t - t) < Math.abs((a?.t ?? Infinity) - t) ? f : a, null), here = pins.map(t => { const f = near(t); return { ...nobody, t, about: f && Math.abs(f.t - t) < 1 ? f.about : null }; });
  const shots = pins.map(() => null), jobs = [], clip = (kind, title, r, more) => emit({ kind, title, type: 'video', blob: r.blob, thumb: r.poster, ...more });
  if (has('photo') || film) {
    const full = new MB.VideoSampleSink(src.video);
    pins.forEach((t, i) => (film || !had('photo', t)) && jobs.push([has('photo') ? 'Making your photos' : 'Picking photos for your highlights', async () => {
      // As sharp as it gets where they are, if that's known.
      const { about } = here[i], f = await refine(src, { ...nobody, t: clamp(t, src.start, src.end - 0.001), objects: about ? [{ ...about, label: '', score: 1 }] : [] }, VERY_NEAR / 0.6), sample = await sampleAt(full, f.t);
      if (!sample) throw new Error('No frame there');
      const img = canvas(size.w, size.h);
      try { sample.draw(img.getContext('2d'), 0, 0, img.width, img.height); } finally { sample.close(); }
      const shot = { blob: await toBlob(img), thumb: await thumb(img), f: here[i] }; img.width = img.height = 0;
      if (film) shots[i] = shot;
      if (has('photo') && !had('photo', t)) await emit({ kind: 'photo', title: 'Your photo', type: 'photo', blob: shot.blob, thumb: shot.thumb, at: f.t, pin: t });
    }, 1]));
  }
  if (film) jobs.push(['Cutting your highlights', async () => {
    const W = wide && !light ? await openWide(wide, null) : null;
    await clip('highlight', 'Your highlights', await highlights(src, { frames: here, style: moments?.style || 'bright' }, longest, shots, tune, W, 'usual', song, pins), { tune, ...tune && { song } });
  }, 6]);
  for (const [k, title, label, make] of [['slow', 'Your slow motion', 'Making your slow motion', t => slowMotion(src, null, longest, t)], ['boomerang', 'Your boomerang', 'Making your boomerang', t => boomerang(src, null, t)]])
    if (has(k)) for (const t of pins) if (!had(k, t)) jobs.push([label, async () => clip(k, title, await make(t), { pin: t }), 4]);
  const failed = [], total = jobs.reduce((n, j) => n + j[2], 0); let done = 0, told = -1;
  try {
    for (const j of jobs) {
      await rest(); progress(told = 0.02 + 0.98 * done / total, j[0]);
      const from = done; counting = { tell: p => { const all = 0.02 + 0.98 * (from + p * j[2]) / total; if (all - told > 0.01) progress(told = all, j[0]); } };
      await alone(j, failed); done += j[2]; await breathe();
    }
  } finally { counting = null; }
  return { failed, of: jobs.length };
}
