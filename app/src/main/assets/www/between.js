// Makes the pictures in between two frames of a video, for slow motion. It works out how everything moved from one frame to
// the other and back, on the GPU, then moves both frames to the time asked for. Where those two motions don't agree it keeps to the nearer frame.
const LONG = 512; // The motion is worked out at this size, long side.

const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 uv; out vec4 o; uniform vec2 px; uniform float t;
`;
// Offsets for comparing a patch, and the same patch's spread round its own mean, so a change of light doesn't count.
const PATCH = `
const vec2 P[13] = vec2[13](vec2(0), vec2(1.4,0), vec2(-1.4,0), vec2(0,1.4), vec2(0,-1.4), vec2(2,2), vec2(-2,2), vec2(2,-2), vec2(-2,-2), vec2(3.6,0), vec2(-3.6,0), vec2(0,3.6), vec2(0,-3.6));
float differ(sampler2D A, sampler2D B, vec2 a, vec2 b) {
  float d[13], m = 0., s = 0.;
  for (int i = 0; i < 13; i++) { d[i] = texture(A, a + P[i] * px).r - texture(B, b + P[i] * px).r; m += d[i]; }
  m /= 13.; for (int i = 0; i < 13; i++) s += abs(d[i] - m);
  return s / 13. + .15 * abs(m);
}
// Whether what's there in one frame really moves this way, so it's what ends up at this spot. If only one frame says so, the spot
// is covered in the other.
float lands(vec2 off) { return 1. - smoothstep(.8, 2.5, length(off / px)); }
float covered(vec2 d0, vec2 d1) { return smoothstep(2., 5., max(length(d0 / px), length(d1 / px))); }
bool outside(vec2 p) { return any(lessThan(p, vec2(0))) || any(greaterThan(p, vec2(1))); }
// Moving out of the picture is neither a match nor a mismatch.
float fits(sampler2D A, sampler2D B, vec2 a, vec2 b) { return outside(b) ? .025 : differ(A, B, a, b); }
`;
const PROGRAMS = {
  // Brightness and how it changes across and down, from the whole frame or the size above.
  shrink: `uniform sampler2D from; uniform float lod, whole;
float Y(vec2 p) {
  if (whole < .5) return texture(from, p).r;
  vec2 q = px * .25; vec3 c = textureLod(from, p + q, lod).rgb + textureLod(from, p - q, lod).rgb + textureLod(from, p + vec2(q.x, -q.y), lod).rgb + textureLod(from, p + vec2(-q.x, q.y), lod).rgb;
  return dot(c, vec3(.075, .147, .028));
}
void main() { o = vec4(Y(uv), .5 * (Y(uv + vec2(px.x, 0)) - Y(uv - vec2(px.x, 0))), .5 * (Y(uv + vec2(0, px.y)) - Y(uv - vec2(0, px.y))), 1); }`,
  // Every small step at the smallest size, where a step is a big part of the picture.
  scan: `uniform sampler2D A, B; ${PATCH}
void main() {
  vec2 best = vec2(0); float least = 1e9;
  for (int y = -4; y <= 4; y++) for (int x = -4; x <= 4; x++) {
    vec2 f = vec2(x, y) * px; float c = differ(A, B, uv, uv + f) + .0008 * length(vec2(x, y)) + (outside(uv + f) ? .05 : 0.);
    if (c < least) { least = c; best = f; }
  }
  o = vec4(best, least, 1);
}`,
  // The best of what the size above found here and next to here, so edges of things stay sharp.
  choose: `uniform sampler2D A, B, F; uniform vec2 up; ${PATCH}
void main() {
  vec2 mid = texture(F, uv).xy, best = mid; float least = fits(A, B, uv, uv + mid) - .001;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 f = texture(F, uv + vec2(x, y) * up * 1.5).xy; float c = fits(A, B, uv, uv + f) + .0015 * min(length((f - mid) / px), 6.);
    if (c < least) { least = c; best = f; }
  }
  float c = differ(A, B, uv, uv) + .001; if (c < least) { least = c; best = vec2(0); }
  o = vec4(best, least, 1);
}`,
  // Lucas and Kanade: a small step towards a better match, from the slopes of the brightness.
  refine: `uniform sampler2D A, B, F;
void main() {
  vec2 f = texture(F, uv).xy; float n = 0., d = 0.; vec2 g = vec2(0), gd = vec2(0); vec3 gg = vec3(0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 q = vec2(x, y) * 1.5, p = uv + q * px, r = p + f; float w = exp(-dot(q, q) / 7.);
    if (any(lessThan(r, vec2(0))) || any(greaterThan(r, vec2(1)))) continue;
    vec3 a = texture(A, p).rgb, b = texture(B, r).rgb; vec2 s = .5 * (a.yz + b.yz); float e = a.x - b.x;
    n += w; d += w * e; g += w * s; gd += w * s * e; gg += w * vec3(s.x * s.x, s.x * s.y, s.y * s.y);
  }
  if (n < 1.) { o = vec4(f, 0, 1); return; }
  d /= n; g /= n; gd = gd / n - g * d; gg = gg / n - vec3(g.x * g.x, g.x * g.y, g.y * g.y); gg.xz += 2e-5;
  vec2 by = vec2(gg.z * gd.x - gg.y * gd.y, gg.x * gd.y - gg.y * gd.x) / (gg.x * gg.z - gg.y * gg.y);
  float l = length(by); if (l > 1.5) by *= 1.5 / l;
  o = vec4(f + by * px, 0, 1);
}`,
  // The motion that fits best with those next to it, so a single wrong one goes.
  median: `uniform sampler2D F;
void main() {
  vec4 v[9]; int k = 0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) v[k++] = texture(F, uv + vec2(x, y) * px);
  float least = 1e9; for (int i = 0; i < 9; i++) { float s = i == 4 ? -.2 * px.y : 0.; for (int j = 0; j < 9; j++) s += distance(v[i].xy, v[j].xy); if (s < least) { least = s; o = v[i]; } }
}`,
  // Evens the motion out, but not across an edge or between things that move differently.
  smooth: `uniform sampler2D A, F; uniform float far;
void main() {
  vec4 f = texture(F, uv); float n = 0.; vec2 s = vec2(0); float l = texture(A, uv - t * f.xy).r;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 p = uv + vec2(x, y) * far * px, v = texture(F, p).xy, d = (v - f.xy) / px; float e = texture(A, p - t * v).r - l;
    float w = exp(-dot(d, d) / 2. - e * e * 60. - float(x * x + y * y) / 6.); n += w; s += w * v;
  }
  o = vec4(s / n, 0, 1);
}`,
  // The motion through each spot of the new picture, and how much to trust the frame before and the one after there.
  meet: `uniform sampler2D A, B, F, G; ${PATCH}
vec2 best; float least;
void attempt(vec2 m) {
  vec2 a = uv - t * m, b = uv + (1. - t) * m;
  vec2 d0 = texture(F, a).xy - m, d1 = texture(G, b).xy + m; float l0 = lands(d0), l1 = lands(d1), one = max(l0, l1), both = 1. - covered(d0, d1);
  float c = min(differ(A, B, a, b) + .02 * (1. - one) + .006 * (1. - both), .09 + .05 * (1. - one) + .05 * both);
  if (outside(a) || outside(b)) c = .045 + .05 * (1. - (outside(a) ? l1 : l0));
  if (c < least) { least = c; best = m; }
}
void main() {
  least = 1e9; best = vec2(0);
  for (int i = 0; i < 13; i++) {
    vec2 at = uv + (i == 0 ? vec2(0) : (i < 5 ? 4. : i < 9 ? 10. : 20.) * vec2(i % 2 == 0 ? 1 : -1, (i - 1) % 4 < 2 ? 1 : -1)) * px, p = at, q = at;
    for (int k = 0; k < 3; k++) { p = at - t * texture(F, p).xy; q = at - (1. - t) * texture(G, q).xy; }
    attempt(texture(F, p).xy); attempt(-texture(G, q).xy);
  }
  o = vec4(best, 0, 1);
}`,
  trust: `uniform sampler2D A, B, F, G, M; ${PATCH}
void main() {
  vec2 m = texture(M, uv).xy, a = uv - t * m, b = uv + (1. - t) * m;
  if (outside(a) || outside(b)) { o = vec4(m, 0, 0); return; }
  float e0 = length((texture(F, a).xy - m) / px), e1 = length((texture(G, b).xy + m) / px);
  float w0 = (1. - t) * exp(-e0 * e0 / 2.) + 1e-4, w1 = t * exp(-e1 * e1 / 2.) + 1e-4;
  float rough = 0.; for (int i = 1; i < 5; i++) rough += length(texture(A, a + P[i] * px).yz) + length(texture(B, b + P[i] * px).yz);
  float sure = 1. - smoothstep(.02, .05, differ(A, B, a, b) - .02 * rough);
  vec2 d0 = texture(F, a).xy - m, d1 = texture(G, b).xy + m; sure = max(lands(d0), lands(d1)) * max(sure, covered(d0, d1));
  o = vec4(m, .1 + .9 * sure, w1 / (w0 + w1));
}`,
  // The trusted motion, to be spread to where there's none, and how much round here can't be trusted.
  weigh: `uniform sampler2D M; void main() { vec4 m = texture(M, uv); float s = clamp(m.z / .9 - .1 / .9, 0., 1.), w = s * s * s + 2e-3; o = vec4(m.xy * w, w, m.z > .05 ? 1. - s : 0.); }`,
  // A new picture at full size.
  show: `uniform sampler2D A, B, M, S;
vec3 moved(vec4 m) {
  vec3 a = textureLod(A, uv - t * m.xy, 0.).rgb, b = textureLod(B, uv + (1. - t) * m.xy, 0.).rgb, e = abs(a - b);
  return mix(a, b, mix(m.w, smoothstep(.5, .75, m.w), smoothstep(.07, .2, max(e.r, max(e.g, e.b)))));
}
bool inside(vec2 p) { return all(greaterThanEqual(p, vec2(0))) && all(lessThanEqual(p, vec2(1))); }
void main() {
  vec4 m = vec4(0), s = textureLod(S, uv, 6.); vec2 slow = s.xy / max(s.z, 1e-5), whole = slow;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) m += texture(M, uv + vec2(x, y) * px) / 9.;
  for (float l = 5.; l > 1.5; l--) { s = textureLod(S, uv, l); slow = mix(slow, s.xy / max(s.z, 1e-5), clamp(s.z * 2., 0., 1.)); }
  float bad = max(textureLod(S, uv, 3.).w, textureLod(S, uv, 4.).w * 1.5), keep = smoothstep(.3, .75, m.z) * (1. - smoothstep(.35, .6, bad));
  // Seen in one frame only: believed of a patch, not of a thin line, which is more often a mistake along an edge.
  float one = abs(m.w * 2. - 1.), about = 0.; for (int i = 0; i < 8; i++) about += abs(texture(M, uv + 3.5 * vec2(cos(float(i) * .785), sin(float(i) * .785)) * px).w * 2. - 1.) / 8.;
  keep *= 1. - smoothstep(.4, .8, one) * (1. - smoothstep(.45, .7, about));
  slow = mix(slow, whole, smoothstep(.3, .5, bad)); // One motion for all of a thing that can't be trusted, so it keeps its shape.
  vec2 p0 = uv - t * slow, p1 = uv + (1. - t) * slow; bool first = t <= .5 ? inside(p0) || !inside(p1) : inside(p0) && !inside(p1);
  vec3 near = first ? textureLod(A, p0, 0.).rgb : textureLod(B, p1, 0.).rgb, c = moved(m), sum = vec3(0); float n = 0., spread = 0.;
  // Where two things that move differently meet, the motion between theirs fits neither. There it goes by how well those round it make the frames agree.
  for (int i = 0; i < 5; i++) {
    vec4 v = texture(M, uv + (i == 0 ? vec2(0) : vec2(i % 2 == 0 ? 1 : -1, i < 3 ? 1 : -1)) * 1.5 * px); spread = max(spread, length((v.xy - m.xy) / px));
    vec3 e = abs(textureLod(A, uv - t * v.xy, 2.5).rgb - textureLod(B, uv + (1. - t) * v.xy, 2.5).rgb);
    float w = exp(-25. * (mix(.12, max(e.r, max(e.g, e.b)), 1. - abs(v.w * 2. - 1.)) + .3 * (1. - v.z))); n += w; sum += w * moved(v);
  }
  o = vec4(mix(near, mix(c, sum / n, smoothstep(.7, 1.5, spread)), keep), 1);
}`,
  // How much can't be trusted, in squares of 16.
  blame: `uniform sampler2D S; void main() { o = vec4(textureLod(S, uv, 4.).w); }`,
};

/** Gets ready to make pictures of `w` by `h`. Gives null if the phone can't. Close it afterwards. */
export function between(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const gl = c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
  const close = () => { gl?.getExtension('WEBGL_lose_context')?.loseContext(); c.width = c.height = 0; };
  if (!gl || !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) { close(); return null; }
  const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
  const vs = shader(gl.VERTEX_SHADER, `#version 300 es
uniform float flip; out vec2 uv; void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(uv * 2. - 1., 0, 1); if (flip > .5) uv.y = 1. - uv.y; }`);
  const texture = (tw, th, format, mips) => {
    const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.floor(Math.log2(Math.max(tw, th))) + 1 : 1, format, tw, th);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return x;
  };
  const target = (tw, th, mips) => {
    const x = texture(tw, th, gl.RGBA16F, mips), f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('no float pictures');
    return { x, f, w: tw, h: th };
  };
  try {
    const programs = {};
    for (const [name, text] of Object.entries(PROGRAMS)) { const p = programs[name] = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, HEAD + text)); gl.linkProgram(p); }
    for (const p of Object.values(programs)) {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s)).join(' ') || 'no program');
      p.at = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const u = gl.getActiveUniform(p, i).name; p.at[u] = gl.getUniformLocation(p, u); }
    }
    const k = Math.min(1, LONG / Math.max(w, h)), sizes = [];
    for (let x = Math.round(w * k), y = Math.round(h * k); ; x = Math.ceil(x / 2), y = Math.ceil(y / 2)) { sizes.push([x, y]); if (Math.min(x, y) < 24) break; }
    const flow = () => sizes.map(s => target(...s)), F = [flow(), flow()], spare = flow(), [sw, sh] = sizes[0], small = [target(sw, sh), target(sw, sh), target(sw, sh, true)];
    const cells = target(Math.ceil(sw / 16), Math.ceil(sh / 16)), wrong = new Float32Array(cells.w * cells.h * 4);
    const frames = [0, 1].map(() => ({ id: null, x: texture(w, h, gl.RGBA8, true), sizes: flow() }));
    const draw = (name, to, textures, more = {}) => {
      const p = programs[name], set = (u, v) => { if (p.at[u] !== undefined) Array.isArray(v) ? gl.uniform2f(p.at[u], ...v) : gl.uniform1f(p.at[u], v); };
      gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null); gl.viewport(0, 0, to ? to.w : w, to ? to.h : h);
      let i = 0; for (const [u, x] of Object.entries(textures)) { if (p.at[u] === undefined) continue; gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x.x); gl.uniform1i(p.at[u], i++); }
      set('px', to ? [1 / to.w, 1 / to.h] : [1 / sw, 1 / sh]); set('flip', to ? 0 : 1); for (const [u, v] of Object.entries(more)) set(u, v);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const load = (f, picture, id) => {
      if (f.id === id) return; f.id = id;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, f.x); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture); gl.generateMipmap(gl.TEXTURE_2D);
      f.sizes.forEach((s, i) => draw('shrink', s, { from: i ? f.sizes[i - 1] : f }, { whole: i ? 0 : 1, lod: Math.max(0, Math.log2(1 / k) - 1) }));
    };
    const motion = (A, B, out) => {
      for (let i = sizes.length - 1; i >= 0; i--) {
        const a = A.sizes[i], b = B.sizes[i];
        if (i === sizes.length - 1) draw('scan', spare[i], { A: a, B: b }); else draw('choose', spare[i], { A: a, B: b, F: out[i + 1] }, { up: [1 / out[i + 1].w, 1 / out[i + 1].h] });
        draw('refine', out[i], { A: a, B: b, F: spare[i] }); draw('refine', spare[i], { A: a, B: b, F: out[i] }); draw('median', out[i], { F: spare[i] });
      }
      return out[0];
    };
    return {
      close,
      /** The picture `t` of the way (0..1) from one frame to the next, or null if part of it would look wrong. The ids say which frames they are, so none is loaded twice. */
      make(before, idBefore, after, idAfter, t) {
        if (frames[1].id === idBefore) frames.reverse();
        const [A, B] = frames; load(A, before, idBefore); load(B, after, idAfter);
        const f = motion(A, B, F[0]), g = motion(B, A, F[1]), a = A.sizes[0], b = B.sizes[0];
        draw('meet', small[0], { A: a, B: b, F: f, G: g }, { t }); draw('median', small[1], { F: small[0] });
        draw('smooth', small[0], { A: a, F: small[1] }, { t, far: 3 }); draw('smooth', small[1], { A: a, F: small[0] }, { t, far: 1.5 });
        draw('trust', small[0], { A: a, B: b, F: f, G: g, M: small[1] }, { t });
        draw('weigh', small[2], { M: small[0] }); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, small[2].x); gl.generateMipmap(gl.TEXTURE_2D);
        draw('blame', cells, { S: small[2] }); wrong.fill(NaN); gl.readPixels(0, 0, cells.w, cells.h, gl.RGBA, gl.FLOAT, wrong);
        // A thing that's torn or doubled looks worse than one that jumps, so a clump of doubt in the picture means no. At the very edge, where
        // things come into view, it hardly shows. Measured: things moved by the camera give 0 to 5 squares, a kicked ball that came out torn 7 or more. NaN counts as doubt.
        let inside = 0, any = 0;
        for (let y = 0, i = 0; y < cells.h; y++) for (let x = 0; x < cells.w; x++, i += 4) {
          if (!(wrong[i] <= 0.25) && x > 1 && y > 1 && x < cells.w - 2 && y < cells.h - 2) inside++;
          if (!(wrong[i] <= 0.5)) any++;
        }
        if (inside > cells.w * cells.h * 0.01 || any > cells.w * cells.h * 0.025) return null;
        draw('show', null, { A, B, M: small[0], S: small[2] }, { t });
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // Waits for the GPU, so the time this took can be measured.
        if (gl.isContextLost()) throw new Error('the GPU stopped');
        return c;
      },
    };
  } catch (e) { close(); throw e; }
}
