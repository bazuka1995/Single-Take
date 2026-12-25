// Background music for highlights, made up from scratch so there's nothing to license or download.
const STYLES = {
  calm: { bpm: 90, root: 48, chords: [[0, 4, 7, 11], [9, 12, 16, 19], [5, 9, 12, 16], [7, 11, 14, 17]], drums: 0.35, pluck: 0.5 },
  bright: { bpm: 120, root: 50, chords: [[0, 4, 7, 12], [7, 11, 14, 19], [9, 12, 16, 21], [5, 9, 12, 17]], drums: 0.7, pluck: 0.8 },
  // A beat is exactly 14 frames, or the cuts slip ahead of it.
  lively: { bpm: 900 / 7, root: 45, chords: [[0, 3, 7, 12], [8, 12, 15, 20], [3, 7, 10, 15], [10, 14, 17, 22]], drums: 1, pluck: 0.7 },
  // Only for another version: short chords off the beat instead of long ones, and a hopping bass. A beat is exactly 18 frames.
  playful: { bpm: 100, root: 53, chords: [[0, 4, 7, 9], [9, 12, 16, 19], [2, 5, 9, 12], [7, 11, 14, 17]], drums: 0.6, pluck: 0.7, hop: true },
};
/** Every tune, from quiet to busy, as it's called on screen. */
export const TUNES = { calm: 'Calm', playful: 'Playful', bright: 'Bright', lively: 'Lively' };
export const styleFor = action => action > 0.06 ? 'lively' : action > 0.02 ? 'bright' : 'calm';
export const beatOf = style => 60 / STYLES[style].bpm;

/** Renders `length` seconds as an AudioBuffer, ending on a fade. */
export async function compose(style, length, rate = 48000) {
  const S = STYLES[style], beat = beatOf(style), ctx = new OfflineAudioContext(2, Math.ceil(length * rate), rate);
  const out = ctx.createGain(), hz = n => 440 * 2 ** ((n - 69) / 12);
  out.gain.setValueAtTime(0.0001, 0); out.gain.exponentialRampToValueAtTime(1, 0.05);
  out.gain.setValueAtTime(1, Math.max(0.06, length - 1)); out.gain.linearRampToValueAtTime(0, length); out.connect(ctx.destination);
  /** One note that jumps to `peak` and dies away over `dur`. */
  const note = (type, f, t, dur, peak, { cut = 8000, attack = 0.005, pan = 0 } = {}) => {
    if (t >= length) return;
    const o = ctx.createOscillator(), g = ctx.createGain(), l = ctx.createBiquadFilter(), p = ctx.createStereoPanner();
    o.type = type; o.frequency.value = f; l.type = 'lowpass'; l.frequency.value = cut; p.pan.value = pan;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(l).connect(g).connect(p).connect(out); o.start(t); o.stop(t + dur + 0.02); return o;
  };
  const noise = ctx.createBuffer(1, rate * 0.2, rate), d = noise.getChannelData(0);
  for (let i = 0, x = 1; i < d.length; i++) { x = (x * 16807) % 2147483647; d[i] = x / 1073741823.5 - 1; }
  const hit = (t, dur, peak, from) => {
    if (t >= length) return;
    const s = ctx.createBufferSource(), g = ctx.createGain(), h = ctx.createBiquadFilter(); s.buffer = noise; g.gain.value = 0; // Or the sample before `t` plays at full volume: a loud click.
    h.type = 'highpass'; h.frequency.value = from;
    g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(h).connect(g).connect(out); s.start(t); s.stop(t + dur);
  };
  for (let b = 0; b * beat < length; b++) {
    const t = b * beat, chord = S.chords[(b >> 2) % 4], bar = b % 4;
    if (S.hop) {
      chord.forEach((n, i) => note('square', hz(S.root + 12 + n), t + beat / 2, beat * 0.3, 0.05, { cut: 2200, pan: i * 0.3 - 0.45 }));
      note('triangle', hz(S.root - 12 + (chord[0] % 12) + (bar % 2 ? 7 : 0)), t, beat * 0.55, 0.3, { cut: 700 });
    } else if (!bar) chord.forEach((n, i) => { for (const off of [-0.06, 0.06]) note('sawtooth', hz(S.root + 12 + n + off), t, beat * 4.4, 0.035, { cut: 900, attack: 0.18, pan: off * 8 }); });
    if (!S.hop && (bar === 0 || bar === 2)) note('triangle', hz(S.root - 12 + chord[0] % 12), t, beat * 1.8, 0.3, { cut: 500 });
    for (let k = 0; k < 2; k++) note(S.hop ? 'sine' : 'triangle', hz(S.root + 24 + chord[(b * 2 + k + (b >> 3)) % 4]), t + k * beat / 2, beat * 0.9, 0.13 * S.pluck, { cut: 3500, pan: k ? 0.35 : -0.35 });
    if (S.drums > 0.5 || bar % 2 === 0) { const o = note('sine', 120, t, 0.28, 0.5 * S.drums); o?.frequency.exponentialRampToValueAtTime(42, t + 0.12); }
    if (bar % 2) hit(t, 0.14, 0.16 * S.drums, 1800);
    hit(t + beat / 2, 0.05, 0.07 * S.drums, 7000);
  }
  return ctx.startRendering();
}
