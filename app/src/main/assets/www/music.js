// Background music for highlights, made up from scratch so there's nothing to license or download.
const STYLES = {
  calm: { bpm: 90, root: 48, chords: [[0, 4, 7, 11], [9, 12, 16, 19], [5, 9, 12, 16], [7, 11, 14, 17]], drums: 0.35, pluck: 0.5 },
  bright: { bpm: 120, root: 50, chords: [[0, 4, 7, 12], [7, 11, 14, 19], [9, 12, 16, 21], [5, 9, 12, 17]], drums: 0.7, pluck: 0.8 },
  // A beat is exactly 14 frames, or the cuts slip ahead of it.
  lively: { bpm: 900 / 7, root: 45, chords: [[0, 3, 7, 12], [8, 12, 15, 20], [3, 7, 10, 15], [10, 14, 17, 22]], drums: 1, pluck: 0.7 },
  // Only for another version: short chords off the beat instead of long ones, and a hopping bass. A beat is exactly 18 frames.
  playful: { bpm: 100, root: 53, chords: [[0, 4, 7, 9], [9, 12, 16, 19], [2, 5, 9, 12], [7, 11, 14, 17]], drums: 0.6, pluck: 0.7, hop: true },
};
/**
 * Four more songs for each mood. Song 0 is the one in STYLES. The beat is the mood's, as the cuts go by it; all else differs. `chords` last a bar each, or
 * `per` beats. A part is a sound, how loud, and what it plays bar by bar, then again: the steps share out the bar, `-` goes on, `.` is silence. A note has
 * a name; `x` is the whole chord and `0 1 2` its notes from `low` up; `r f o` are its root, fifth and octave from `low`. For drums `x` is loud and `o` soft.
 */
const SONGS = {
  calm: [
    { // A waltz on a music box, in G.
      meter: 3, chords: 'G C G D Em C Am D', parts: [
        ['bell', 0.046, 'd5 - - g5 f#5 d5 | e5 - - g5 f#5 e5 | d5 - - b5 a5 g5 | a5 - - - f#5 . | g5 - - b5 a5 g5 | e5 - - g5 f#5 e5 | c5 - - e5 d5 c5 | d5 - - - - .'],
        ['pad', 0.0073, 'x - - - - -', { low: 55 }], ['guitar', 0.032, '0 1 2 3 2 1', { low: 59, pan: 0.35 }], ['bass', 0.086, 'r - - - - .', { low: 40 }],
        ['kick', 0.14, 'x . . . . .'], ['shaker', 0.05, '. . x . x o']] },
    { // Soft electric piano and a flute over a slow, swinging beat, in B flat.
      swing: true, chords: 'Ebmaj7 Dm7 Cm7 F7', parts: [
        ['flute', 0.038, 'bb4 - d5 - - g5 f5 d5 | f5 - d5 - - c5 a4 - | g4 - bb4 - - eb5 d5 bb4 | c5 - - - a4 - . . | bb4 - d5 - - g5 f5 g5 | a5 - f5 - - d5 c5 - | eb5 - g5 - - f5 eb5 c5 | f5 - - - c5 - . .'],
        ['keys', 0.04, 'x - - . . x - -', { low: 51, pan: -0.25 }], ['bass', 0.071, 'r - - . . f r -', { low: 34 }],
        ['kick', 0.2, 'x . . . . x . .'], ['snare', 0.05, '. . x . . . x .'], ['hat', 0.03, 'x o x o x o x o']] },
    { // A picked guitar with a slow reed over it, in A with a flat seventh, like a folk song.
      chords: 'A G D A', parts: [
        ['reed', 0.04, 'e5 - - - c#5 - b4 a4 | b4 - - - d5 - b4 g4 | a4 - - - d5 - e5 f#5 | e5 - - - - - . . | a5 - - - e5 - d5 c#5 | d5 - - - b4 - a4 g4 | f#4 - - - a4 - b4 d5 | c#5 - - - a4 - . .'],
        ['guitar', 0.033, '0 . 2 . 1 . 3 2 . 2 1 . 3 . 2 .', { low: 57, pan: -0.3 }], ['bass', 0.081, 'r - - - f - - -', { low: 38 }],
        ['kick', 0.12, 'x . . . . . . .'], ['shaker', 0.045, 'o x o x o x o x']] },
    { // A thumb piano on a rocking three-three-two, with an organ behind it, in F with a minor fourth chord at the end.
      chords: 'F Am Bb Bbm', parts: [
        ['kalimba', 0.076, 'a4 c5 f5 - . c5 d5 c5 | a4 c5 e5 - . c5 d5 c5 | bb4 d5 f5 - . d5 c5 bb4 | bb4 db5 f5 - - - . . | a4 c5 f5 - . a5 g5 f5 | e5 - c5 - . a4 c5 e5 | d5 - f5 - . g5 f5 d5 | db5 - - - bb4 - . .'],
        ['organ', 0.014, 'x - - - - - - -', { low: 53 }], ['bass', 0.072, 'r - - r - - f -', { low: 34 }],
        ['kick', 0.17, 'x . . x . . . .'], ['wood', 0.05, '. . . . . . x .', { pan: 0.4 }], ['hat', 0.04, '. x . x . x . x']] },
  ],
  playful: [
    { // Plucked strings in ragtime: a swing, the bass and the chords taking turns, in C.
      swing: true, chords: 'C A7 D7 G7', parts: [
        ['pizz', 0.2, 'e5 - g5 e5 c5 - e5 - | c#5 - e5 c#5 a4 - c#5 - | d5 - f#5 d5 a4 - d5 - | b4 - d5 f5 g5 - . . | e5 - g5 e5 c5 - e5 g5 | a5 - g5 e5 c#5 - e5 - | f#5 - d5 f#5 a5 - f#5 d5 | g5 - d5 b4 g4 - . .'],
        ['mute', 0.16, '. . x . . . x .', { low: 55, pan: -0.3 }], ['tuba', 0.11, 'r - . . f - . .', { low: 36 }],
        ['kick', 0.18, 'x . . . x . . .'], ['snare', 0.06, '. . x . . . x .'], ['wood', 0.06, '. o . o . o x x', { pan: 0.4 }], ['hat', 0.03, 'x . x x x . x x']] },
    { // A strummed ukulele and someone whistling, in A.
      chords: 'A D E D A D E A', parts: [
        ['whistle', 0.05, 'e5 - c#5 e5 - f#5 e5 - | f#5 - d5 f#5 - a5 f#5 - | g#5 - e5 g#5 - a5 g#5 - | f#5 - - - d5 - . . | e5 - c#5 e5 - f#5 e5 - | f#5 - a5 f#5 - e5 d5 - | b4 - e5 - - f#5 g#5 - | a5 - - - e5 - . .'],
        ['ukulele', 0.052, 'x . x x . x x .', { low: 64, pan: -0.2, strum: 0.012 }], ['bass', 0.082, 'r - - . r - f .', { low: 38 }],
        ['kick', 0.25, 'x . . . x . . .'], ['clap', 0.08, '. . x . . . x .'], ['shaker', 0.035, 'x o x o x o x o x o x o x o x o']] },
    { // A marimba at the beach, with a clave on a wood block, in E flat.
      chords: 'Eb Ab Bb7 Eb', parts: [
        ['marimba', 0.16, 'g5 - - eb5 - - g5 - bb5 - g5 - eb5 - . . | c5 - - eb5 - - c5 - ab4 - c5 - eb5 - . . | d5 - - f5 - - d5 - bb4 - d5 - f5 - . . | g5 - - f5 - - eb5 - - - - - . . . . | g5 - - eb5 - - g5 - bb5 - g5 - eb5 - . . | ab5 - - f5 - - eb5 - c5 - eb5 - ab5 - . . | f5 - - d5 - - f5 - ab5 - f5 - d5 - . . | eb5 - - g5 - - eb5 - bb4 - - - . . . .'],
        ['guitar', 0.065, '2 . 1 2 . 1 2 .', { low: 58, pan: -0.35 }], ['bass', 0.092, 'r - . f - . r .', { low: 34 }],
        ['kick', 0.25, 'x . . . x . . .'], ['wood', 0.08, 'x . . x . . x . . . x . x . . .', { pan: 0.35 }], ['shaker', 0.07, 'o . x . o . x . o . x . o . x .']] },
    { // An old computer game, on chords that change twice a bar, in B flat.
      per: 2, chords: 'Bb F Gm Dm Eb Bb Eb F', parts: [
        ['chip', 0.039, 'f5 d5 f5 bb5 a5 - f5 - | d5 bb4 d5 g5 f5 - d5 - | eb5 bb4 eb5 g5 f5 - d5 - | g5 - eb5 - f5 - c5 - | bb4 d5 f5 bb5 a5 - c5 - | bb5 g5 d5 g5 a5 - f5 - | g5 eb5 g5 bb5 f5 - d5 - | eb5 - g5 - f5 - - .'],
        ['bell', 0.02, '. 1 2 1 . 1 2 1 . 1 2 1 . 1 2 1', { low: 62, pan: 0.35 }], ['bass', 0.1, 'r . o . r . o .', { low: 38 }],
        ['kick', 0.25, 'x . . . x . . .'], ['snare', 0.06, '. . x . . . x .'], ['hat', 0.035, 'x o x o x o x x']] },
  ],
  bright: [
    { // Bells over a chugging guitar, stamping and clapping, in F.
      chords: 'F Bb Dm C', parts: [
        ['bell', 0.048, 'c5 - f5 - a5 - f5 g5 | f5 - d5 - f5 - g5 f5 | a5 - f5 - d5 - f5 g5 | g5 - - - e5 - c5 - | c5 - f5 - a5 - f5 g5 | f5 - bb5 - f5 - d5 - | f5 - e5 d5 a4 - d5 - | e5 - - - g5 - . .'],
        ['mute', 0.061, 'x x x x x x x x', { low: 57, pan: -0.3 }], ['pad', 0.008, 'x - - - - - - -', { low: 57 }], ['pump', 0.32, 'r r r r r r r r', { low: 38 }],
        ['kick', 0.35, 'x . . . x . . .'], ['clap', 0.13, '. . x . . . x .'], ['shaker', 0.045, 'o x o x o x o x']] },
    { // Disco: a bass in octaves, open cymbals off the beat and an electric piano, in G.
      chords: 'Cmaj7 D Bm7 Em7', parts: [
        ['lead', 0.029, 'g5 - - e5 - - g5 a5 | f#5 - - d5 - - f#5 g5 | a5 - - f#5 - - d5 f#5 | g5 - - - e5 - d5 b4 | e5 - - g5 - - a5 g5 | a5 - - f#5 - - d5 f#5 | d5 - - f#5 - - a5 f#5 | e5 - - - b4 - . .'],
        ['keys', 0.022, '. x . . x . . x', { low: 60, pan: -0.25 }], ['pump', 0.25, 'r o r o r o r o', { low: 35 }],
        ['kick', 0.35, 'x . x . x . x .'], ['clap', 0.11, '. . x . . . x .'], ['cymbal', 0.05, '. x . x . x . x']] },
    { // A strummed guitar and a squeezebox, whose tune climbs three steps and stays there, in A.
      chords: 'A Bm D E', parts: [
        ['reed', 0.052, 'c#5 d5 e5 - - - c#5 - | d5 e5 f#5 - - - d5 - | f#5 g#5 a5 - - - f#5 - | g#5 - e5 - b4 - . . | c#5 d5 e5 - - - a5 - | f#5 e5 d5 - - - b4 - | d5 e5 f#5 - - - a5 - | g#5 - - - e5 - . .'],
        ['guitar', 0.038, 'x . . x . x x .', { low: 57, pan: -0.25, strum: 0.01 }], ['bass', 0.1, 'r - - r - - f -', { low: 38 }],
        ['kick', 0.35, 'x . . x . . . .'], ['snare', 0.1, '. . x . . . x .'], ['shaker', 0.045, 'x o x o x o x o x o x o x o x o']] },
    { // A soul shuffle: organ, a piano and a walking bass, in E flat.
      swing: true, chords: 'Eb G7 Ab Bb7', parts: [
        ['keys', 0.068, 'bb4 - eb5 g5 - eb5 g5 - | b4 - d5 g5 - f5 d5 - | c5 - eb5 ab5 - eb5 c5 - | d5 - f5 - bb4 - . . | g5 - bb5 g5 - eb5 bb4 - | d5 - g5 f5 - d5 b4 - | ab4 c5 eb5 - ab5 - eb5 c5 | bb4 - - - d5 - . .'],
        ['organ', 0.021, '. . x . . . x x', { low: 57, pan: -0.25 }], ['bass', 0.091, 'r - f - o - f -', { low: 34 }],
        ['kick', 0.35, 'x . . . x . . x'], ['snare', 0.1, '. . x . . . x .'], ['hat', 0.05, 'x x x x x x x x']] },
  ],
  lively: [
    { // Rock from the eighties: a driving bass and a synthesizer, in E minor.
      chords: 'Em G A C', parts: [
        ['lead', 0.029, 'e5 . g5 e5 . b4 d5 e5 | d5 . g5 d5 . b4 a4 b4 | c#5 . e5 c#5 . a4 b4 c#5 | e5 - g5 - e5 - c5 - | e5 . g5 e5 . b4 d5 e5 | g5 . d5 g5 . d5 e5 g5 | a5 . e5 a5 . g5 e5 c#5 | g5 - - - e5 - . .'],
        ['pad', 0.0079, 'x - - - - - - -', { low: 55 }], ['pump', 0.18, 'r r r r r r r r', { low: 40 }],
        ['kick', 0.5, 'x . . x x . . .'], ['snare', 0.16, '. . x . . . x .'], ['hat', 0.06, 'x x x x x x x x']] },
    { // Summer house music: a marimba three steps at a time, chords off the beat, in B flat.
      chords: 'Bb F Eb F', parts: [
        ['marimba', 0.1, 'f5 - . d5 - . f5 - . bb4 - . d5 - . . | c5 - . a4 - . c5 - . f5 - . c5 - . . | g5 - . eb5 - . g5 - . bb4 - . eb5 - . . | f5 - . c5 - . a4 - . c5 - - - . . . | bb5 - . f5 - . d5 - . f5 - . d5 - . . | a5 - . f5 - . c5 - . f5 - . a5 - . . | g5 - . bb5 - . g5 - . eb5 - . g5 - . . | f5 - - - - - . . c5 - - - . . . .'],
        ['organ', 0.018, '. x . x . x . x', { low: 57, pan: -0.2 }], ['bass', 0.09, '. r . r . r . o', { low: 34 }],
        ['kick', 0.5, 'x . x . x . x .'], ['clap', 0.14, '. . x . . . x .'], ['cymbal', 0.05, '. x . x . x . x']] },
    { // A fast broken beat with a long flute tune over it, in D minor.
      chords: 'Dm Bbmaj7 Gm7 A7', parts: [
        ['flute', 0.032, 'a5 - - - f5 - e5 d5 | f5 - - - d5 - c5 bb4 | bb4 - - - d5 - f5 g5 | e5 - - - c#5 - . . | d5 - - - f5 - g5 a5 | bb5 - - - f5 - d5 - | g5 - - - d5 - bb4 - | c#5 - - - e5 - . .'],
        ['keys', 0.02, '0 . 1 . 2 . 1 3 . 1 . 2 . 1 2 .', { low: 58, pan: 0.3 }], ['bass', 0.075, 'r - - . . r - f', { low: 38 }],
        ['kick', 0.5, 'x . x . . . . . . . x x . . . .'], ['snare', 0.16, '. . . . x . . o . o . . x . . o'], ['hat', 0.05, 'x . x . x . x . x . x . x . x .']] },
    { // A brass band at a party, on chords that change twice a bar, in G.
      per: 2, chords: 'G C D C', parts: [
        ['brass', 0.025, 'b4 d5 g5 - e5 - g5 - | f#5 - a5 f#5 g5 - e5 - | b4 d5 g5 - e5 - c5 - | d5 - f#5 - e5 - - . | g5 g5 d5 - e5 e5 c5 - | d5 d5 a4 - c5 c5 e5 - | g5 g5 b5 - g5 g5 e5 - | a5 - f#5 - g5 - - .'],
        ['keys', 0.021, '0 . 1 2 . 1 . 2 . 1 2 . 0 . 2 .', { low: 59, pan: 0.3 }], ['bass', 0.08, 'r - . f r - . f', { low: 38 }],
        ['kick', 0.5, 'x . x . x . x .'], ['clap', 0.12, '. . x . . . x .'], ['wood', 0.1, 'x . . x . . x . . . x . x . . .', { pan: 0.4 }], ['shaker', 0.05, 'o . x . o . x . o . x . o . x .']] },
  ],
};
/**
 * How each sound is made: a `wave`, or the strength of each overtone; `fm` is another wave shaking it, at so many times its pitch and so strongly, for a
 * struck, metal sound. `cut` is how high it reaches, or from, to and in how long. It dies away over `die` seconds, or lasts as long as the note (`end` to let go).
 */
const SOUNDS = {
  bell: { wave: 'sine', fm: [4, 0.9], cut: 7000, die: 2.4 }, keys: { wave: 'sine', fm: [1, 1.1], cut: 4000, die: 2.2 }, marimba: { wave: [1, 0, 0, 0.3], cut: 5000, die: 0.7 },
  kalimba: { wave: [1, 0, 0.08, 0, 0, 0.2], cut: 6000, die: 1.5 }, guitar: { wave: 'sawtooth', cut: [3800, 500, 0.25], die: 1.6 }, ukulele: { wave: 'triangle', cut: [6000, 1200, 0.15], die: 0.8 },
  pizz: { wave: 'triangle', cut: [5000, 700, 0.12], die: 0.5 }, mute: { wave: 'sawtooth', cut: [1800, 300, 0.08], die: 0.22 }, chip: { wave: 'square', cut: 3000, attack: 0.004, end: 0.03 },
  flute: { wave: [1, 0.2, 0.08], cut: 4000, attack: 0.05, end: 0.12, sway: 9 }, whistle: { wave: 'sine', cut: 6000, attack: 0.04, end: 0.1, sway: 14 }, reed: { wave: [1, 0.55, 0.5, 0.2, 0.2, 0.08], cut: 3000, attack: 0.05, end: 0.1, sway: 6 },
  organ: { wave: [1, 0.6, 0.3, 0.25], cut: 3000, attack: 0.015, end: 0.08 }, lead: { wave: 'sawtooth', cut: 2600, attack: 0.01, end: 0.08, fat: 7 }, brass: { wave: 'sawtooth', cut: [500, 2600, 0.06], attack: 0.015, end: 0.07, fat: 5 },
  pad: { wave: 'sawtooth', cut: 900, attack: 0.18, end: 0.35, fat: 6 }, bass: { wave: 'triangle', cut: 500, end: 0.06 }, tuba: { wave: [1, 0.5, 0.25, 0.1], cut: 600, attack: 0.02, end: 0.07 }, pump: { wave: 'sawtooth', cut: [900, 220, 0.12], die: 0.4 },
};
/** How long each drum made of noise lasts, and from how high. */
const DRUMS = { snare: [0.14, 1800], clap: [0.1, 1200], hat: [0.05, 7000], cymbal: [0.16, 7000], shaker: [0.07, 6000] };
/** How many songs each mood has. */
export const songsOf = style => 1 + SONGS[style].length;
const PITCH = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }, KINDS = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11] };
const pitch = s => (PITCH[s[0].toLowerCase()] + (s[1] === '#' ? 1 : s[1] === 'b' ? -1 : 0) + 12) % 12, above = (p, low) => low + ((p - low) % 12 + 12) % 12;
/** Every note one of the SONGS has in this many beats: the sound, how loud, when and for how long in beats, the pitches as piano keys, and the pitches of the chord. */
export function score(style, song, beats) {
  const S = SONGS[style][song - 1], meter = S.meter || 4, per = S.per || meter, all = [];
  const chords = S.chords.split(' ').map(c => { const [, root, kind] = /^([A-G][#b]?)(.*)$/.exec(c); return KINDS[kind].map(n => (pitch(root) + n) % 12); });
  // In a swing, what comes halfway a beat comes at two thirds.
  const swung = at => S.swing && at % 1 === 0.5 ? at + 1 / 6 : at;
  for (const [sound, loud, bars, { low = 60, pan = 0, strum = 0 } = {}] of S.parts) {
    const each = bars.split('|').map(b => b.trim().split(/\s+/));
    for (let b = 0; b * meter < beats; b++) {
      const steps = each[b % each.length], step = meter / steps.length;
      steps.forEach((s, i) => {
        if (s === '-' || s === '.') return;
        let n = 1; while (steps[i + n] === '-') n++;
        const from = b * meter + i * step, at = swung(from), chord = chords[Math.floor(from / per) % chords.length], root = above(chord[0], low), tones = chord.map(p => above(p, low)).sort((a, b) => a - b);
        const keys = sound === 'kick' || sound === 'wood' || DRUMS[sound] ? [] : s === 'x' ? tones : /^\d$/.test(s) ? [tones[s % tones.length] + 12 * Math.floor(s / tones.length)] : s in { r: 1, f: 1, o: 1 } ? [root + { r: 0, f: 7, o: 12 }[s]] : [12 * (+s.at(-1) + 1) + pitch(s)];
        if (at < beats) all.push({ sound, loud: s === 'o' && !keys.length ? loud / 2 : loud, at, long: swung(from + n * step) - at, keys, pan, strum, chord });
      });
    }
  }
  return all;
}
/** Every tune, from quiet to busy, as it's called on screen. */
export const TUNES = { calm: 'Calm', playful: 'Playful', bright: 'Bright', lively: 'Lively' };
export const styleFor = action => action > 0.06 ? 'lively' : action > 0.02 ? 'bright' : 'calm';
export const beatOf = style => 60 / STYLES[style].bpm;

/** Renders `length` seconds as an AudioBuffer, ending on a fade. A `song` that doesn't exist is the first. */
export async function compose(style, length, rate = 48000, song = 0) {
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
  const { parts } = SONGS[style][song - 1] || {};
  if (parts) {
    // A little of a room around the higher notes: noise that dies away.
    const all = ctx.createGain(), wet = ctx.createGain(), room = ctx.createConvolver(), echo = ctx.createBuffer(2, rate * 0.9, rate);
    for (let c = 0, x = 7; c < 2; c++) { const e = echo.getChannelData(c); for (let i = 0; i < e.length; i++) { x = (x * 16807) % 2147483647; e[i] = (x / 1073741823.5 - 1) * Math.exp(-6 * i / e.length); } }
    room.buffer = echo; wet.gain.value = 0.22; wet.connect(room).connect(all).connect(out);
    const waves = Object.fromEntries(parts.map(([k]) => [k, SOUNDS[k]?.wave]).filter(([, w]) => Array.isArray(w)).map(([k, w]) => [k, ctx.createPeriodicWave(Float32Array.from([0, ...w], () => 0), Float32Array.of(0, ...w))]));
    const play = ({ sound, loud, pan }, key, t, long) => {
      const { wave, fm, cut, attack = 0.005, die, end = 0, fat = 0, sway } = SOUNDS[sound], g = ctx.createGain(), l = ctx.createBiquadFilter(), p = ctx.createStereoPanner(), f = hz(key), stop = t + (die || Math.max(long, attack) + end);
      l.type = 'lowpass'; p.pan.value = pan; l.frequency.value = cut[0] || cut; if (cut[2]) { l.frequency.setValueAtTime(cut[0], t); l.frequency.exponentialRampToValueAtTime(cut[1], t + cut[2]); }
      g.gain.value = 0; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(loud, t + attack);
      if (die) g.gain.exponentialRampToValueAtTime(0.0001, stop); else { g.gain.linearRampToValueAtTime(0.8 * loud, stop - end + 0.001); g.gain.linearRampToValueAtTime(0, stop); }
      for (const off of fat ? [-fat, 0, fat] : [0]) {
        const o = ctx.createOscillator(); if (waves[sound]) o.setPeriodicWave(waves[sound]); else o.type = wave;
        o.frequency.value = f; o.detune.value = off; o.connect(l); o.start(t); o.stop(stop + 0.02);
        const shake = (speed, what, from, to) => { const m = ctx.createOscillator(), by = ctx.createGain(); m.frequency.value = speed; by.gain.setValueAtTime(from, t); by.gain.linearRampToValueAtTime(to, t + 0.25); m.connect(by).connect(what); m.start(t); m.stop(stop + 0.02); };
        if (fm) shake(fm[0] * f, o.frequency, fm[0] * fm[1] * f, 0.15 * fm[0] * fm[1] * f);
        if (sway) shake(5.2, o.detune, 0, sway);
      }
      l.connect(g).connect(p).connect(all); if (key >= 53) p.connect(wet);
    };
    const notes = score(style, song, length / beat).sort((a, b) => a.at - b.at); let next = 0;
    const until = end => {
      for (let n; (n = notes[next]) && n.at * beat < end; next++) {
        const t = n.at * beat;
        if (n.sound === 'kick') note('sine', 120, t, 0.28, n.loud)?.frequency.exponentialRampToValueAtTime(42, t + 0.12);
        else if (n.sound === 'wood') note('sine', 1050, t, 0.07, n.loud, { attack: 0.002, pan: n.pan });
        else if (DRUMS[n.sound]) hit(t, DRUMS[n.sound][0], n.loud, DRUMS[n.sound][1]);
        else for (const [i, key] of n.keys.entries()) if (t + i * n.strum < length) play(n, key, t + i * n.strum, n.long * beat);
      }
    };
    // A second at a time, as every note still to come slows it down: all at once, 30 s of music took three times as long as 15.
    until(1.1); for (let k = 1; k < length - 0.1; k++) ctx.suspend(k).then(() => { try { until(k + 1.1); } finally { ctx.resume(); } });
    return ctx.startRendering();
  }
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
