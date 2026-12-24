// Finds people, animals and things in a picture with NanoDet-Plus, on the copy of TensorFlow.js inside Human (so on the GPU).
// models/nanodet.* is nanodet-plus-m-1.5x_416 by RangiLyu (Apache-2.0), changed only in format: from ONNX, with 16-bit weights, by tools/convert_finder.py.
const SIZE = 416, STEPS = [8, 16, 32, 64], KINDS = 80, BINS = 8;
const LABELS = ('person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,'
  + 'elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,'
  + 'tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,'
  + 'dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush').split(',');
const ANIMALS = new Set(LABELS.slice(14, 24));

let tf, model, small;
/** Loads the finder. Gives false if it can't be used, and then Human's own finder should be. */
export async function load(human) {
  if (model) return true;
  let m = null;
  try {
    tf = human.tf;
    m = await tf.loadGraphModel(new URL('./models/nanodet.json', import.meta.url).href);
    small = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
    model = m;
    await find(small); // Fails here, not in the middle of a video, if the phone's graphics can't run it.
    return true;
  } catch (e) { console.warn('Finder unavailable', e); m?.dispose(); model = null; return false; }
}
export const ready = () => !!model;
export function unload() { model?.dispose(); model = null; }

const overlap = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0;
};
/** Everything found in the picture, surest first: [{ label, score, x, y, w, h }], as shares of the picture. */
export async function find(canvas, { least = 0.3, most = 8 } = {}) {
  if (!model) throw new Error('The finder is not loaded');
  small.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0, SIZE, SIZE); // Stretched, as it was in training.
  const out = tf.tidy(() => {
    const bgr = tf.reverse(tf.cast(tf.browser.fromPixels(small), 'float32'), 2);
    return model.execute(tf.expandDims(tf.div(tf.sub(bgr, [103.53, 116.28, 123.675]), [57.375, 57.12, 58.395]), 0));
  });
  let d; try { d = await out.data(); } finally { out.dispose(); }
  if (!Number.isFinite(d[0])) throw new Error('The finder gave no numbers');
  const all = [], row = KINDS + 4 * BINS, share = v => Math.min(1, Math.max(0, v / SIZE));
  let p = 0;
  for (const step of STEPS) for (let n = Math.ceil(SIZE / step), j = 0; j < n; j++) for (let i = 0; i < n; i++, p += row) {
    let k = 0; for (let c = 1; c < KINDS; c++) if (d[p + c] > d[p + k]) k = c;
    if (!(d[p + k] >= least)) continue;
    // Each side is a set of eight chances for how many steps away it is.
    const side = [0, 1, 2, 3].map(s => { let top = 0, sum = 0; for (let b = 0; b < BINS; b++) { const e = Math.exp(d[p + KINDS + s * BINS + b]); top += e * b; sum += e; } return top / sum * step; });
    const x = share(i * step - side[0]), y = share(j * step - side[1]);
    all.push({ label: LABELS[k], score: d[p + k], x, y, w: share(i * step + side[2]) - x, h: share(j * step + side[3]) - y });
  }
  const kept = [];
  for (const o of all.sort((a, b) => b.score - a.score)) {
    if (kept.length >= most) break;
    // One animal is often called both a cat and a dog, and then the surer one is kept.
    if (kept.every(k => k.label !== o.label && !(ANIMALS.has(k.label) && ANIMALS.has(o.label)) || overlap(k, o) < 0.6)) kept.push(o);
  }
  return kept;
}
