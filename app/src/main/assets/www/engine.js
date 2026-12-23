// Turns one video into a set of photos and clips. Everything runs on the phone.
import * as MB from './lib/mediabunny.min.mjs';
import { Human } from './lib/human.esm.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const even = v => Math.max(2, Math.round(v / 2) * 2);
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); return c; };
const toBlob = (c, q = 0.94) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not write photo')), 'image/jpeg', q));
/** Lets the screen update. Not setTimeout, which slows right down once the app is in the background. */
/** Errors that end the whole take. Anything else only loses the item it happened in. */
const ENDS = new Set(['storage', 'stopped']);
let stopping = false;
/** Ends the take being made as soon as it can. makeTake then fails with 'stopped'. */
export const stop = () => { stopping = true; };
const check = () => { if (stopping) throw new Error('stopped'); };
const breathe = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
const thumb = img => { const k = Math.min(1, 420 / Math.min(img.width, img.height)), c = canvas(img.width * k, img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return toBlob(c, 0.82); };
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const PETS = new Set(['cat', 'dog', 'bird', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);
const LIVELY = new Set(['person', ...PETS]);
const isPet = o => PETS.has(o.label) && o.score > 0.35;
/** Turns values into their rank within this video, 0..1. */
const ranks = a => { const s = [...a].sort((x, y) => x - y); return a.map(v => s.length < 2 ? 1 : s.indexOf(v) / (s.length - 1)); };

// ---------- Opening ----------

export async function open(blob) {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('That file has no video in it.');
  if (!(await video.canDecode())) throw new Error("This phone can't decode that video's format.");
  const audio = await input.getPrimaryAudioTrack().catch(() => null);
  const start = await video.getFirstTimestamp();
  const end = await video.computeDuration();
  const stats = await video.computePacketStats(120);
  return {
    input, video, start, end, duration: end - start,
    audio: audio && await audio.canDecode().catch(() => false) ? audio : null,
    width: await video.getDisplayWidth(), height: await video.getDisplayHeight(),
    fps: clamp(stats.averagePacketRate || 30, 5, 240),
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
  return Object.assign(new MB.CanvasSink(src.video, { width: w, height: h, fit: 'fill', poolSize }), { w, h });
};

// ---------- Looking at the video ----------

let human;
export async function loadAI() {
  if (human) return human;
  const h = new Human({
    backend: 'webgl', modelBasePath: new URL('./models/', import.meta.url).href,
    cacheModels: false, cacheSensitivity: 0, warmup: 'none', debug: false, async: true,
    filter: { enabled: true, equalization: false, flip: false },
    face: {
      enabled: true, detector: { modelPath: 'blazeface.json', rotation: false, maxDetected: 6, minConfidence: 0.25, skipFrames: 0, skipTime: 0 },
      mesh: { enabled: true }, attention: { enabled: false }, iris: { enabled: false }, description: { enabled: false },
      emotion: { enabled: true, minConfidence: 0.05, skipFrames: 0, skipTime: 0 }, antispoof: { enabled: false }, liveness: { enabled: false },
    },
    body: { enabled: false }, hand: { enabled: false }, gesture: { enabled: false }, segmentation: { enabled: false },
    object: { enabled: true, modelPath: 'centernet.json', minConfidence: 0.3, maxDetected: 8, skipFrames: 0, skipTime: 0 },
  });
  await h.load();
  return human = h;
}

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

export async function analyse(src, tick = () => {}) {
  const ai = await loadAI().catch(e => { console.warn('AI unavailable', e); return null; });
  const count = Math.round(clamp(src.duration * 6, 12, 90)), step = src.duration / count;
  const times = Array.from({ length: count }, (_, i) => src.start + (i + 0.5) * step);
  const sink = sinkFor(src, 640, 2), frames = [];
  let i = 0, prev = null, objects = [];
  for await (const got of sink.canvasesAtTimestamps(times)) {
    const t = times[i];
    if (got) {
      const m = measure(got.canvas), move = prev ? compare(prev, m) : { amount: 0, x: 0.5, y: 0.5 };
      let faces = [];
      if (ai) {
        // Things and people change slowly, so looking for them every third frame is enough.
        ai.config.object.enabled = i % 3 === 0;
        const r = await ai.detect(got.canvas).catch(() => null);
        faces = (r?.face || []).map(f => readFace(f, sink.w, sink.h)).filter(f => f.score > 0.4 && f.w > 0.02);
        if (i % 3 === 0) objects = (r?.object || []).map(o => ({ label: o.label, score: o.score, x: o.boxRaw[0], y: o.boxRaw[1], w: o.boxRaw[2], h: o.boxRaw[3] }));
      }
      for (const f of faces) f.sharp = faceSharpness(got.canvas, f);
      frames.push({ i, t, m, move, faces, objects });
      prev = m;
    }
    tick(++i / count);
    await breathe(); check();
  }
  if (!frames.length) throw new Error("Couldn't read any frames from that video.");
  if (frames[1]) frames[0].move = frames[1].move;
  score(frames);
  return { frames, step };
}

function score(frames) {
  const sharp = ranks(frames.map(f => f.m.sharp)), top = Math.max(...frames.map(f => f.m.sharp)) || 1;
  const move = ranks(frames.map(f => f.move.amount));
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
      const avg = k => f.faces.reduce((s, x, j) => s + x[k] * area[j], 0) / total;
      const cut = f.faces.some(x => x.x < 0.005 || x.y < 0.005 || x.x + x.w > 0.995 || x.y + x.h > 0.995);
      f.sharp *= 0.4 + 0.6 * clamp((avg('sharp') / topFace - 0.35) / 0.4);
      people = 0.34 * avg('eyes') + 0.26 * avg('smile') + 0.2 * avg('facing') + 0.2 * f.faces.length / mostFaces - (cut ? 0.25 : 0);
    }
    f.people = people;
    const pets = f.objects.filter(isPet).map(o => 0.45 * clamp(o.score / 0.6) + 0.35 * clamp(Math.sqrt(o.w * o.h) / 0.45)
      + (o.x < 0.005 || o.y < 0.005 || o.x + o.w > 0.995 || o.y + o.h > 0.995 ? 0 : 0.2));
    const subject = Math.max(people, 0, ...pets), thing = Math.max(0, ...f.objects.map(o => o.score));
    f.score = (0.36 + 0.41 * rest) * f.sharp + who * subject + (0.12 + 0.17 * rest) * exposure + 0.33 * rest * thing + (0.06 + 0.09 * rest) * f.m.colour;
    f.action = 0.7 * move[i] + 0.3 * f.sharp + 0.3 * subject;
  });
}

/** Picks good moments that are apart in time and don't look alike. */
export function pickBest(frames, want) {
  const span = frames[frames.length - 1].t - frames[0].t || 1, chosen = [];
  const order = [...frames].sort((a, b) => b.score - a.score), above = k => order.filter(f => f.score >= order[0].score * k);
  // Rather a few different shots than a full set of near copies: the last, loosest pass only makes it up to three.
  for (const [gap, differ, enough, good] of [[span / (want * 1.6), 0.03, want, 0.72], [span / (want * 2), 0.018, want, 0.72], [span / (want * 4), 0, 3, 0.72], [span / (want * 4), 0, 3, 0.5]])
    for (const f of above(good)) {
      if (chosen.length >= enough) break;
      if (chosen.every(c => Math.abs(c.t - f.t) >= gap && compare(c.m, f.m).amount >= differ)) chosen.push(f);
    }
  return chosen;
}

/** The sharpest frame right around a chosen moment, since the first look skips frames. */
async function refine(src, f, step) {
  const sink = sinkFor(src, 640, 2), r = Math.min(step * 0.6, 0.12);
  let best = f.t, top = -1;
  for await (const g of sink.canvases(Math.max(src.start, f.t - r), Math.min(src.end, f.t + r + 0.001))) {
    const s = measure(g.canvas).sharp * (1 - 0.15 * Math.abs(g.timestamp - f.t) / r);
    if (s > top) { top = s; best = g.timestamp; }
  }
  return best;
}

// ---------- Photos ----------

const LOOKS = {
  mono: { css: 'grayscale(1) contrast(1.18) brightness(1.02)', vignette: 0.34 },
  film: { css: 'saturate(0.86) contrast(1.06) sepia(0.14)', warm: 'rgba(255,170,90,.16)', fade: 'rgba(38,46,66,.22)', vignette: 0.22 },
  vivid: { css: 'saturate(1.28) contrast(1.08) brightness(1.02)', vignette: 0.12 },
};
function paint(ctx, img, w, h, look, box) {
  const L = LOOKS[look], c = box || { x: 0, y: 0, w: img.width, h: img.height };
  if (L) ctx.filter = L.css;
  ctx.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, w, h);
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
  const live = f.objects.filter(o => LIVELY.has(o.label) && o.score > 0.35);
  if (live.length) return { kind: live[0].label, ...join(live.sort((a, b) => b.score - a.score).slice(0, 3)) };
  const thing = [...f.objects].sort((a, b) => b.score * b.w * b.h - a.score * a.w * a.h)[0];
  if (thing && thing.score > 0.4) return { kind: thing.label, x: thing.x, y: thing.y, w: thing.w, h: thing.h };
  if (f.move.amount > 0.02) return { kind: 'action', x: f.move.x - 0.15, y: f.move.y - 0.15, w: 0.3, h: 0.3 };
  return null;
}
export function cropFor(s, W, H, ratio) {
  const face = s.kind === 'face', px = { x: s.x * W, y: s.y * H, w: s.w * W, h: s.h * H };
  // Leave shoulders and headroom around a face; keep everything else fairly tight.
  let h = Math.max(px.h * (face ? 3.2 : 1.35), px.w * (face ? 2.6 : 1.35) / ratio);
  h = Math.min(Math.max(h, Math.min(W, H) * 0.45), H, W / ratio);
  const w = h * ratio, cx = px.x + px.w / 2, cy = px.y + px.h / 2 + (face ? h * 0.1 : 0);
  return { x: Math.round(clamp(cx - w / 2, 0, W - w)), y: Math.round(clamp(cy - h / 2, 0, H - h)), w: Math.round(w), h: Math.round(h) };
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
    const sub = subjectOf(s.f) || { x: 0.35, y: 0.35, w: 0.3, h: 0.3 };
    await opened(s, img => x.drawImage(img, clamp((sub.x + sub.w / 2) * iw - sw / 2, 0, iw - sw), clamp((sub.y + sub.h / 2) * ih - sh * 0.45, 0, ih - sh), sw, sh, cx, cy, cw, ch));
  }
  return c;
}

// ---------- Clips ----------

/** Encodes a clip. `draw` paints each output frame on the canvas it is given, then yields. */
async function encode(w, h, fps, draw, audio) {
  const c = canvas(w, h), ctx = c.getContext('2d', { alpha: false });
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
  const bitrate = Math.round(clamp(w * h * fps * 0.16, 2.5e6, 18e6));
  const codec = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: w, height: h });
  if (!codec) throw new Error('No video encoder');
  const v = new MB.CanvasSource(c, { codec, bitrate, keyFrameInterval: 1 });
  output.addVideoTrack(v, { frameRate: fps });
  let a = null;
  if (audio) {
    const ac = await MB.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate });
    if (ac) output.addAudioTrack(a = new MB.AudioBufferSource({ codec: ac, bitrate: 128e3 }));
  }
  try {
    await output.start();
    const sound = a ? a.add(audio).then(() => a.close()) : null;
    sound?.catch(() => {});
    let n = 0, poster = null;
    for await (const _ of draw(ctx, w, h)) { check(); if (!n) poster = await thumb(c); await v.add(n / fps, 1 / fps); n++; }
    v.close(); await sound;
    if (!n) throw new Error('No frames');
    await output.finalize();
    return { blob: new Blob([output.target.buffer], { type: 'video/mp4' }), poster };
  } catch (e) { await output.cancel().catch(() => {}); throw e; }
}

/** The most eventful stretch of the given length. */
export function busiest(frames, len, avoid = []) {
  let best = null;
  const last = frames[frames.length - 1].t;
  for (const f of frames) {
    const a = f.t, b = a + len;
    if (b > last + 0.2 && best) break;
    if (avoid.some(s => a < s.b && b > s.a)) continue;
    const inside = frames.filter(x => x.t >= a && x.t < b);
    const s = inside.reduce((n, x) => n + x.action, 0) / inside.length;
    if (!best || s > best.s) best = { a, b, s };
  }
  return best;
}

async function boomerang(src, A) {
  const s = busiest(A.frames, Math.min(1.1, src.duration)), fps = 30, n = Math.max(4, Math.round((s.b - s.a) * 24));
  // These frames are all held in memory to play backwards, so they're kept to about 720p.
  const sink = sinkFor(src, 1280, 0, true), hold = [];
  for await (const g of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, i) => Math.min(s.a + i / 24, src.end - 0.01)))) if (g) hold.push(g.canvas);
  const loop = [...hold, ...hold.slice(1, -1).reverse()];
  return encode(sink.w, sink.h, fps, async function* (ctx) {
    for (let r = 0; r < 3; r++) for (const f of loop) { ctx.drawImage(f, 0, 0); yield; }
    ctx.drawImage(hold[0], 0, 0); yield;
  }).finally(() => hold.forEach(c => { c.width = c.height = 0; }));
}

async function fastForward(src, longest) {
  const speed = clamp(src.duration / 5, 2, 12), fps = 30, n = Math.floor(src.duration / speed * fps), sink = sinkFor(src, longest, 3, true);
  return { speed, ...await encode(sink.w, sink.h, fps, async function* (ctx) {
    for await (const g of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, i) => src.start + i * speed / fps))) if (g) { ctx.drawImage(g.canvas, 0, 0); yield; }
  }) };
}

/**
 * Normal speed, slowing down for the peak. It only ever steps through real frames, a whole number at a time, so nothing is
 * doubled up. Under 50 fps there aren't enough frames for that: the slow part shows each for twice as long, with a blend
 * in between only when little has moved, since blending fast movement shows it twice.
 */
async function slowMotion(src, A, longest) {
  const s = busiest(A.frames, Math.min(1.2, src.duration)), per = Math.max(1, Math.round(src.fps / 30)), fps = src.fps / per;
  const from = Math.max(src.start, s.a - 0.9), to = Math.min(src.end, s.b + 0.9), half = per === 1, step = Math.max(1, Math.floor(per / 4));
  const sink = sinkFor(src, longest, 3, true);
  return encode(sink.w, sink.h, fps, async function* (ctx) {
    let last = null, i = 0, due = 0;
    for await (const g of sink.canvases(from, to)) {
      const slow = g.timestamp >= s.a && g.timestamp < s.b;
      if (half) {
        const m = slow ? measure(g.canvas) : null;
        if (last && m) {
          // The frame before is still on the canvas: hold it, or blend towards this one.
          if (compare(last, m).area < 0.004) { ctx.globalAlpha = 0.5; ctx.drawImage(g.canvas, 0, 0); ctx.globalAlpha = 1; }
          yield;
        }
        ctx.drawImage(g.canvas, 0, 0); yield; last = m;
      } else if (i++ >= due) { ctx.drawImage(g.canvas, 0, 0); yield; due = i - 1 + (slow ? step : per); }
    }
  });
}

async function soundOf(src, parts, fade) {
  if (!src.audio) return null;
  const sink = new MB.AudioBufferSink(src.audio), total = parts.reduce((n, p) => n + p.b - p.a, 0);
  let mix = null, at = 0;
  for (const p of parts) {
    for await (const { buffer, timestamp } of sink.buffers(p.a, p.b)) {
      const rate = buffer.sampleRate, ch = Math.min(2, buffer.numberOfChannels), F = fade * rate;
      mix ||= new AudioBuffer({ length: Math.ceil(total * rate), numberOfChannels: ch, sampleRate: rate });
      const p0 = Math.round((timestamp - p.a) * rate), len = Math.round((p.b - p.a) * rate), base = Math.round(at * rate);
      for (let c = 0; c < mix.numberOfChannels; c++) {
        const i = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)), o = mix.getChannelData(c);
        for (let k = 0; k < i.length; k++) {
          const q = p0 + k; if (q < 0 || q >= len || base + q >= o.length) continue;
          o[base + q] = i[k] * Math.min(1, q / F, (len - q) / F);
        }
      }
    }
    at += p.b - p.a;
  }
  return mix;
}

/** The best few moments, cut together in order, with a slow push in on each and a film look. */
async function highlights(src, A, longest) {
  const len = clamp(src.duration / 6, 1, 1.8), parts = [];
  while (parts.length < 4) { const s = busiest(A.frames, len, parts); if (!s) break; parts.push({ a: s.a, b: Math.min(s.b, src.end) }); }
  parts.sort((a, b) => a.a - b.a);
  const sink = sinkFor(src, longest, 3, true), fps = 30, sound = await soundOf(src, parts, 0.08).catch(() => null);
  return encode(sink.w, sink.h, fps, async function* (ctx, w, h) {
    for (const [pi, p] of parts.entries()) {
      const n = Math.max(1, Math.round((p.b - p.a) * fps)), f = A.frames.reduce((x, y) => Math.abs(y.t - p.a) < Math.abs(x.t - p.a) ? y : x);
      const s = subjectOf(f) || { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, cx = clamp(s.x + s.w / 2), cy = clamp(s.y + s.h / 2);
      let i = 0;
      for await (const g of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, k) => Math.min(p.a + k / fps, src.end - 0.001)))) {
        const k = i / n, z = pi % 2 ? 1.1 - 0.1 * k : 1 + 0.1 * k, bw = w / z, bh = h / z;
        if (g) { paint(ctx, g.canvas, w, h, 'film', { x: (w - bw) * cx, y: (h - bh) * cy, w: bw, h: bh }); yield; }
        i++;
      }
    }
  }, sound);
}

// ---------- A second opinion from Gemini Nano ----------

export const JUDGE_PROMPT = n => `These are ${n} photos from the same short video, numbered 1 to ${n} in order. Pick the one that works best as a photo: a clear subject, a good expression with open eyes, nice timing and framing. Also list any that are clearly bad (subject blurred, eyes shut, subject missing or cut off).
Reply with exactly three lines and nothing else:
BEST: <number>
BAD: <numbers separated by commas, or none>
TITLE: <what is happening, in 2 to 5 plain words>`;

/** Reads Nano's reply. Anything that doesn't make sense is ignored. */
export function readVerdict(text, n) {
  const line = k => (new RegExp(`${k}\\W*[:：]\\s*(.+)`, 'i').exec(text || '') || [])[1] || '';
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
 * too much for the phone the first time.
 */
export async function makeTake(blob, { emit, judge, light = false, progress = () => {} }) {
  stopping = false;
  const src = await open(blob), failed = [], longest = light ? 1280 : 1920;
  if (src.duration < 0.8) throw new Error('That video is too short. Try one of at least a second.');
  progress(0.02, 'Watching your video');
  const A = await analyse(src, p => progress(0.02 + p * 0.48, 'Finding the best moments'));
  const best = pickBest(A.frames, Math.round(clamp(src.duration / 1.5, 3, 6)));
  console.log(`${A.frames.length} frames, ${A.frames.filter(f => f.faces.length).length} with faces, ${best.length} chosen, ${Math.round(src.fps)} fps`);
  const jobs = [], job = (label, fn) => jobs.push([label, fn]);
  const photo = async (kind, title, c, extra) => emit({ kind, title, type: 'photo', width: c.width, height: c.height, blob: await toBlob(c), thumb: await thumb(c), ...extra });
  const clip = (kind, title, r) => emit({ kind, title, type: 'video', blob: r.blob, thumb: r.poster });

  // A full-size 4K picture is 33 MB, so each is kept as a JPEG and only one is opened at a time.
  let shots = [], title = '', judged = false; const full = new MB.VideoSampleSink(src.video), size = light ? fitSize(src, 1920) : { w: src.width, h: src.height };
  const opened = async (s, use) => { const img = await createImageBitmap(s.blob); try { return await use(img); } finally { img.close(); } };
  job('Picking your best shots', async () => {
    const small = [];
    for (const f of best) {
      const sample = await full.getSample(await refine(src, f, A.step));
      if (!sample) continue;
      const img = canvas(size.w, size.h);
      try { sample.draw(img.getContext('2d'), 0, 0, img.width, img.height); } finally { sample.close(); }
      if (judge) { const k = 640 / Math.max(img.width, img.height), c = canvas(img.width * k, img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); small.push(c.toDataURL('image/jpeg', 0.85)); }
      shots.push({ f, blob: await toBlob(img), thumb: await thumb(img), w: img.width, h: img.height });
      img.width = img.height = 0; await breathe(); check();
    }
    if (!shots.length) throw new Error('No frames');
    if (judge) {
      progress(null, 'Asking Gemini Nano for its favourites');
      const v = await judge(small).catch(() => null);
      if (v) { judged = true; title = v.title; shots = applyVerdict(shots, v); }
    }
    for (const [i, s] of shots.entries()) await emit({ kind: 'best', title: i ? 'Best shot' : 'Top pick', type: 'photo', width: s.w, height: s.h, blob: s.blob, thumb: s.thumb, ...(i ? {} : { best: true }) });
  });
  job('Cropping in', async () => {
    let n = 0;
    for (const s of shots) {
      const sub = subjectOf(s.f); if (!sub || n >= 2) continue;
      const box = cropFor(sub, s.w, s.h, n ? 1 : 4 / 5);
      // Not worth offering if it's nearly the whole picture anyway.
      if (box.w * box.h > s.w * s.h * 0.72 || Math.min(box.w, box.h) < 240) continue;
      await opened(s, img => photo('crop', 'Smart crop', styled(img, null, box))); n++;
    }
  });
  job('Trying some looks', async () => {
    const looks = [['mono', 'Black and white'], ['film', 'Film'], ['vivid', 'Vivid']];
    for (let i = 0; i < Math.min(looks.length, shots.length); i++) await opened(shots[i], img => photo('filter', looks[i][1], styled(img, looks[i][0])));
  });
  job('Making a collage', async () => { if (shots.length >= 3) await photo('collage', 'Collage', await collage(shots, opened)); });
  if (src.duration >= 5) job('Cutting a highlight clip', async () => clip('highlight', 'Highlights', await highlights(src, A, longest)));
  job('Making a boomerang', async () => clip('boomerang', 'Boomerang', await boomerang(src, A)));
  if (src.duration >= 2) job('Slowing down the action', async () => clip('slow', 'Slow motion', await slowMotion(src, A, longest)));
  if (src.duration >= 5) job('Speeding things up', async () => { const r = await fastForward(src, longest); await clip('fast', `Fast forward ${Math.round(r.speed)}×`, r); });

  const clips = 4; let done = 0;
  const weight = j => /shots|Crop|looks|collage/i.test(j[0]) ? 1 : clips, total = jobs.reduce((n, j) => n + weight(j), 0);
  for (const j of jobs) {
    progress(0.5 + 0.5 * done / total, j[0]);
    try { await j[1](); } catch (e) { if (ENDS.has(e?.message)) throw e; console.warn(j[0], e); failed.push(j[0] + ': ' + (e?.message || e)); }
    done += weight(j); await breathe(); check();
  }
  progress(1, 'Done');
  return { duration: src.duration, width: src.width, height: src.height, failed, title, judged, analysis: A };
}
