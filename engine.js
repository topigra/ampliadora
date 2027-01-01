import { VERT, DENOISE, main, MAXM } from './shaders.js';
import { SRGB_FROM_2020, wbMatrix, filmParams, inv3, mul3, enc, dec } from './color.js';
import { region, patch, guided } from './proc.js';

// ---------- Ajustes de partida ----------
export const BASE = raw => ({
  v: 1, exp: 0, con: 0, hi: 0, sh: 0, wh: 0, bl: 0, tex: 0, cla: 0, deh: 0,
  temp: null, tint: null, vib: 0, sat: 0, bw: false,
  curve: { m: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] },
  mix: { h: Array(8).fill(0), s: Array(8).fill(0), l: Array(8).fill(0) },
  grade: { s: [0, 0, 0], m: [0, 0, 0], h: [0, 0, 0], g: [0, 0, 0], bal: 0 },
  shp: raw ? 40 : 0, shpR: 1, shpM: 20, nrL: 0, nrC: raw ? 25 : 0,
  vig: 0, vigF: 50, grain: 0, grainS: 30, dist: 0, lensV: 0, caR: 0, caB: 0,
  geo: { rot: 0, fx: false, fy: false, ang: 0, pv: 0, ph: 0, crop: [0, 0, 1, 1], asp: 'libre' },
  masks: [], spots: []
});

// ---------- Geometría: del encuadre final al píxel original y vuelta ----------
export function geometry(E, W, H, full) {
  const g = E.geo, odd = g.rot % 2, FW = odd ? H : W, FH = odd ? W : H, D = Math.hypot(W, H) / 2;
  const K = -E.dist / 100 * 0.22, S = [D / W, D / H], a = (g.rot * 90 + g.ang) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const R = [c, s, 0, -s, c, 0, 0, 0, 1], F = [g.fx ? -1 : 1, 0, 0, 0, g.fy ? -1 : 1, 0, 0, 0, 1];
  const P = [1, 0, 0, 0, 1, 0, g.ph / 100 * 0.55, g.pv / 100 * 0.55, 1];
  const C = ([x, y, w, h]) => [w * FW / D, 0, (x - 0.5) * FW / D, 0, h * FH / D, (y - 0.5) * FH / D, 0, 0, 1];
  const make = (z, cr) => mul3(mul3(mul3(R, F), [1 / z, 0, 0, 0, 1 / z, 0, 0, 0, 1]), mul3(P, C(cr)));
  const ap = (M, u, v) => {
    const q = M[6] * u + M[7] * v + M[8]; let x = (M[0] * u + M[1] * v + M[2]) / q, y = (M[3] * u + M[4] * v + M[5]) / q;
    const k = 1 + K * (x * x + y * y); return [x * k * S[0] + 0.5, y * k * S[1] + 0.5];
  };
  // acercamiento mínimo para que nunca queden esquinas vacías
  const edge = []; for (let i = 0; i <= 12; i++) { const t = i / 12; edge.push([t, 0], [t, 1], [0, t], [1, t]); }
  const ok = z => { const M = make(z, [0, 0, 1, 1]); return edge.every(([u, v]) => { const p = ap(M, u, v); return p[0] > -1e-4 && p[0] < 1.0001 && p[1] > -1e-4 && p[1] < 1.0001; }); };
  let z = 1;
  if (g.ang || g.pv || g.ph || K) { let lo = 0.7, hi = 4; for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; ok(m) ? hi = m : lo = m; } z = hi; }
  const cr = full ? [0, 0, 1, 1] : g.crop, M = make(z, cr), I = inv3(M);
  return {
    M, K, S, z, FW, FH, W, H, w: cr[2] * FW / z, h: cr[3] * FH / z, aspect: cr[2] * FW / (cr[3] * FH), crop: cr,
    toSrc: (u, v) => ap(M, u, v),
    toUv: (x, y) => {
      const X = (x - 0.5) / S[0], Y = (y - 0.5) / S[1]; let a = X, b = Y;
      for (let i = 0; i < 8; i++) { const k = 1 + K * (a * a + b * b); a = X / k; b = Y / k; }
      const q = I[6] * a + I[7] * b + I[8]; return [(I[0] * a + I[1] * b + I[2]) / q, (I[3] * a + I[4] * b + I[5]) / q];
    }
  };
}

export function curveLut(pts, n = 1024) {
  const p = pts.slice().sort((a, b) => a[0] - b[0]), k = p.length, d = [], m = [], o = new Float32Array(n);
  for (let i = 0; i < k - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-5, p[i + 1][0] - p[i][0]));
  m[0] = d[0]; m[k - 1] = d[k - 2]; for (let i = 1; i < k - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < k - 1; i++) { if (!d[i]) { m[i] = m[i + 1] = 0; continue; } const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; } }
  for (let j = 0, i = 0; j < n; j++) {
    const x = j / (n - 1); if (x <= p[0][0]) { o[j] = p[0][1]; continue; } if (x >= p[k - 1][0]) { o[j] = p[k - 1][1]; continue; }
    while (x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    o[j] = Math.max(0, Math.min(1, (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1]));
  }
  return o;
}
export const HUES = [27, 58, 103, 142, 195, 258, 300, 345];

const TYPES = { pincel: 0, lineal: 1, radial: 2, color: 3, luz: 4 };
const MA = m => m.a, pc = x => (x || 0) / 100;

export class Engine {
  constructor(canvas) {
    this.cv = canvas; this.boot();
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.boot(); if (this.img) this.setImage(this.img); this.onrestore?.(); });
  }
  boot() {
    const gl = this.gl = this.cv.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl');
    this.canNR = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.bindVertexArray(gl.createVertexArray());
    this.P = {}; this.fbo = gl.createFramebuffer(); this.src = this.mini = this.nr = null; this.nrKey = ''; this.keys = {};
    this.curveT = this.tex(gl.RGBA16F, 1024, 1, gl.RGBA, gl.FLOAT, null, true); this.mixT = this.tex(gl.RGBA16F, 256, 1, gl.RGBA, gl.FLOAT, null, true, gl.REPEAT);
    this.brushT = null; this.brushSz = null; this.mapsT = this.hazeT = null;
  }
  tex(ifmt, w, h, fmt, type, data, lin, wrap) {
    const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, t);
    const f = lin ? gl.LINEAR : gl.NEAREST; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data); return t;
  }
  prog(name) {
    if (this.P[name]) return this.P[name];
    const gl = this.gl, sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const p = gl.createProgram(), v = sh(gl.VERTEX_SHADER, VERT), f = sh(gl.FRAGMENT_SHADER, name === 'nr' ? DENOISE : main(name === 'deep'));
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + (gl.getShaderInfoLog(f) || gl.getProgramInfoLog(p)));
    const U = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(p, i), k = a.name.replace('[0]', ''); U[k] = gl.getUniformLocation(p, a.name); }
    return this.P[name] = { p, U };
  }

  // img: resultado de prepare() + {raw, look:{ev,c,sat}, wb:[T,t], full:[W,H]}
  setImage(img) {
    const gl = this.gl; for (const t of [this.src?.t, this.mini?.t, this.nr?.t, this.mapsT, this.hazeT]) if (t) gl.deleteTexture(t);
    this.img = img; this.nr = null; this.nrKey = ''; this.keys.brush = {}; img.patches = img.patches || [];
    this.src = { t: this.tex(gl.RGB16F, img.w, img.h, gl.RGB, gl.HALF_FLOAT, img.half, true), w: img.w, h: img.h, reg: [0, 0, 1, 1], px: img.w / img.full[0], noise: img.noise, id: Math.random() };
    if (img.patches.length) this.reheal(img.patches);
    const mh = region({ data: img.small, w: img.sw, h: img.sh }, [], 0, 0, img.sw, img.sh);
    this.mini = { t: this.tex(gl.RGB16F, img.sw, img.sh, gl.RGB, gl.HALF_FLOAT, mh, true), w: img.sw, h: img.sh, reg: [0, 0, 1, 1], px: img.sw / img.full[0], noise: 0 };
    this.mapsT = this.tex(gl.RGBA16F, img.sw, img.sh, gl.RGBA, gl.FLOAT, img.maps, true);
    this.hazeT = this.tex(gl.RG16F, img.sw, img.sh, gl.RG, gl.FLOAT, img.haze, true);
  }
  reheal(patches, old = []) {
    const gl = this.gl, im = this.img; im.patches = patches;
    for (const P of [...old, ...patches]) { if (!P) continue;
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.src.t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, P.x, P.y, P.w, P.h, gl.RGB, gl.HALF_FLOAT, region(im, patches, P.x, P.y, P.w, P.h));
    }
    this.nrKey = '';
  }

  denoise(src, E, full) {
    if (!this.canNR || (!E.nrL && !E.nrC)) return src;
    const gl = this.gl, { p, U } = this.prog('nr'), n = full ? 5 : 4;
    const mk = () => this.tex(gl.RGBA16F, src.w, src.h, gl.RGBA, gl.HALF_FLOAT, null, true);
    const A = mk(), B = mk(); let inp = src.t, out = A;
    gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, src.w, src.h); gl.disable(gl.BLEND); gl.uniform1i(U.uT, 0);
    for (let i = 0; i < n; i++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
      if (i === 0 && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { this.canNR = false; gl.deleteTexture(A); gl.deleteTexture(B); return src; }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, inp);
      gl.uniform1i(U.uStep, 1 << i); gl.uniform1i(U.uFirst, i === 0 ? 1 : 0); gl.uniform1i(U.uLast, i === n - 1 ? 1 : 0);
      gl.uniform1f(U.uSy, pc(E.nrL) * src.noise * 3.4 * [0.89, 0.4, 0.2, 0.1, 0.05][i]); gl.uniform1f(U.uSc, pc(E.nrC) * src.noise * 14 * 0.8 ** i);
      gl.drawArrays(gl.TRIANGLES, 0, 3); inp = out; out = out === A ? B : A;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteTexture(out);
    return { ...src, t: inp, nr: true };
  }
  // textura de trabajo de la vista (con ruido reducido si toca)
  base(E) {
    const k = E.nrL + '|' + E.nrC; if (k === this.nrKey && this.nr) return this.nr;
    if (this.nr?.nr) this.gl.deleteTexture(this.nr.t);
    this.nr = this.denoise(this.src, E, false); this.nrKey = k; return this.nr;
  }

  // ---------- zonas pintadas con pincel ----------
  brushes(E) {
    const gl = this.gl, im = this.img, L = 1024, s = L / Math.max(im.w, im.h), w = Math.max(16, Math.round(im.w * s)), h = Math.max(16, Math.round(im.h * s));
    if (!this.brushT || this.brushSz !== w + 'x' + h) {
      if (this.brushT) gl.deleteTexture(this.brushT); this.brushT = gl.createTexture(); this.brushSz = w + 'x' + h; this.keys.brush = {};
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.brushT); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, w, h, MAXM);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    }
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.brushT);
    E.masks.slice(0, MAXM).forEach((m, i) => {
      if (m.type !== 'pincel') return;
      const n = m.strokes.length, last = m.strokes[n - 1], key = `${m.id}|${n}|${last?.p.length || 0}|${m.edge ? 1 : 0}|${m.live ? 1 : 0}`;
      if (this.keys.brush[i] === key) return;
      this.keys.brush[i] = key;
      const c = this.bc || (this.bc = document.createElement('canvas')); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
      for (const st of m.strokes) {
        const r = Math.max(1, st.r * L), g = x.createRadialGradient(0, 0, 0, 0, 0, r), a = st.flow;
        g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(Math.min(0.98, st.hard), `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        x.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over'; x.fillStyle = g;
        const dab = (px, py) => { x.setTransform(1, 0, 0, 1, px * w, py * h); x.beginPath(); x.arc(0, 0, r, 0, 7); x.fill(); };
        let [lx, ly] = st.p; dab(lx, ly); const step = Math.max(1, r * 0.22);
        for (let k = 2; k < st.p.length; k += 2) { const nx = st.p[k], ny = st.p[k + 1], d = Math.hypot((nx - lx) * w, (ny - ly) * h), q = Math.ceil(d / step); for (let j = 1; j <= q; j++) dab(lx + (nx - lx) * j / q, ly + (ny - ly) * j / q); lx = nx; ly = ny; }
      }
      x.setTransform(1, 0, 0, 1, 0, 0);
      const d = x.getImageData(0, 0, w, h).data, o = new Uint8Array(w * h);
      if (m.edge && !m.live) { // ajusta la mancha a los bordes de la foto
        const W = im.sw, H = im.sh, P = new Float32Array(W * H);
        for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) P[yy * W + xx] = d[((Math.floor((yy + .5) * h / H) * w) + Math.floor((xx + .5) * w / W)) * 4 + 3] / 255;
        const [A, B] = guided(im.lg, P, W, H, Math.round(W / 40), 0.02);
        for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const q = Math.min(H - 1, Math.floor(yy * H / h)) * W + Math.min(W - 1, Math.floor(xx * W / w)); const v = A[q] * im.lg[q] + B[q]; o[yy * w + xx] = 255 * Math.max(0, Math.min(1, (v - 0.12) / 0.76)); }
      } else for (let k = 0; k < o.length; k++) o[k] = d[k * 4 + 3];
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RED, gl.UNSIGNED_BYTE, o);
    });
  }
  luts(E) {
    const gl = this.gl, ck = JSON.stringify(E.curve), mk = JSON.stringify(E.mix);
    if (this.keys.curve !== ck) {
      const m = curveLut(E.curve.m), c = ['r', 'g', 'b'].map(k => curveLut(E.curve[k])), d = new Float32Array(4096);
      for (let i = 0; i < 1024; i++) { const j = m[i] * 1023, a = Math.floor(j), b = Math.min(1023, a + 1), t = j - a; for (let k = 0; k < 3; k++) d[i * 4 + k] = c[k][a] * (1 - t) + c[k][b] * t; d[i * 4 + 3] = 1; }
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.curveT); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 1, gl.RGBA, gl.FLOAT, d); this.keys.curve = ck;
    }
    if (this.keys.mix !== mk) {
      const d = new Float32Array(1024);
      for (let i = 0; i < 256; i++) {
        const h = (i + 0.5) / 256 * 360; let k = 7; for (let j = 0; j < 8; j++) if (h >= HUES[j]) k = j; if (h < HUES[0]) k = 7;
        const a = HUES[k], n = (k + 1) % 8, gap = (HUES[n] - a + 360) % 360, t = ((h - a + 360) % 360) / gap, w = 0.5 - 0.5 * Math.cos(Math.PI * t), q = c => pc(E.mix[c][k] * (1 - w) + E.mix[c][n] * w);
        const s = q('s'); d.set([q('h') * 0.1, s > 0 ? 1 + s * 1.1 : 1 + s, q('l'), 1], i * 4);
      }
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.mixT); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.FLOAT, d); this.keys.mix = mk;
    }
  }

  // v: {A,B, out:[w,h], foot, show, clip, deep}
  draw(E, G, src, v) {
    const gl = this.gl, im = this.img, { p, U } = this.prog(v.deep ? 'deep' : 'main'), f1 = (k, x) => gl.uniform1f(U[k], x), bind = (n, t, k) => { gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(U[k], n); };
    this.luts(E); this.brushes(E);
    gl.useProgram(p); gl.disable(gl.BLEND);
    bind(0, src.t, 'uBase'); bind(1, this.mapsT, 'uMaps'); bind(2, this.hazeT, 'uHaze'); bind(3, this.curveT, 'uCurve'); bind(4, this.mixT, 'uMix');
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.brushT); gl.uniform1i(U.uBrush, 5);
    gl.uniform2f(U.uA, ...v.A); gl.uniform2f(U.uB, ...v.B); gl.uniformMatrix3fv(U.uH, true, G.M); f1('uK', G.K); gl.uniform2f(U.uS, ...G.S);
    gl.uniform3f(U.uCA, 1 + E.caR * 2.5e-5, 1, 1 + E.caB * 2.5e-5);
    gl.uniform4f(U.uReg, ...src.reg); gl.uniform2f(U.uTx, src.reg[2] / src.w, src.reg[3] / src.h); f1('uFoot', v.foot); f1('uPx', src.px);
    const wb = im.wb, T = E.temp ?? wb[0], t = E.tint ?? wb[1]; gl.uniformMatrix3fv(U.uWB, true, wbMatrix(T, t, wb[0], wb[1])); gl.uniformMatrix3fv(U.uRGB, true, SRGB_FROM_2020);
    gl.uniform3f(U.uAir, ...im.air); gl.uniform1i(U.uRaw, im.raw ? 1 : 0); gl.uniform1i(U.uBW, E.bw ? 1 : 0);
    const ev = im.look.ev, F = filmParams(2 ** (ev + Math.min(E.exp, 0) * 0.7 + Math.max(E.exp, 0) * 0.6), im.look.c);
    f1('uEV0', ev); f1('uSat0', im.look.sat); gl.uniform3f(U.uFilm, F.c, F.b, F.s); f1('uXw', 2 ** Math.max(0, E.exp));
    f1('uExp', E.exp); for (const [k, q] of [['uCon', 'con'], ['uHi', 'hi'], ['uSh', 'sh'], ['uWh', 'wh'], ['uBl', 'bl'], ['uTex', 'tex'], ['uCla', 'cla'], ['uDeh', 'deh'], ['uVib', 'vib'], ['uSat', 'sat'], ['uVig', 'vig'], ['uVigF', 'vigF'], ['uGrain', 'grain'], ['uShpM', 'shpM']]) f1(k, pc(E[q]));
    f1('uShp', v.noSharp ? 0 : E.shp / 100 * 2.2); f1('uShpR', E.shpR); f1('uNz', src.noise * (1 - pc(E.nrL) * 0.8) / Math.max(1, v.foot)); f1('uGrainS', 1900 / (1 + E.grainS / 40)); f1('uLensV', E.lensV / 100 * 1.4); gl.uniform2f(U.uOut, ...v.out);
    const gr = ([h, s, l]) => [Math.cos(h * Math.PI / 180) * s / 100 * 0.13, Math.sin(h * Math.PI / 180) * s / 100 * 0.13, l / 100 * 0.45];
    gl.uniform3f(U.uG0, ...gr(E.grade.s)); gl.uniform3f(U.uG1, ...gr(E.grade.m)); gl.uniform3f(U.uG2, ...gr(E.grade.h)); gl.uniform3f(U.uG3, ...gr(E.grade.g)); f1('uBal', pc(E.grade.bal));
    const M = E.masks.slice(0, MAXM), fl = fn => { const a = new Float32Array(MAXM * 4); M.forEach((m, i) => a.set(fn(m), i * 4)); return a; }, it = new Int32Array(MAXM * 4);
    M.forEach((m, i) => it.set([TYPES[m.type], m.inv ? 1 : 0, m.type === 'luz' || m.rng ? 1 : 0, m.on === false ? 0 : 1], i * 4));
    gl.uniform1i(U.uMN, M.length); gl.uniform1i(U.uShow, v.show ?? -1); gl.uniform1i(U.uClip, v.clip ? 1 : 0);
    const asp = [im.w / Math.max(im.w, im.h), im.h / Math.max(im.w, im.h)]; gl.uniform2f(U.uAsp, ...asp);
    if (M.length) {
      gl.uniform4iv(U.uMt, it);
      gl.uniform4fv(U.uMg, fl(m => m.type === 'lineal' ? [m.x0, m.y0, m.x1, m.y1] : m.type === 'radial' ? [m.x, m.y, m.rx, m.ry] : m.type === 'color' ? [...m.lab, 0] : [0, 0, 0, 0]));
      gl.uniform4fv(U.uMh, fl(m => [m.type === 'radial' ? m.rot || 0 : m.type === 'color' ? 0.01 + m.tol / 100 * 0.15 : 0, m.type === 'radial' ? Math.max(0.01, pc(m.f)) : 0, pc(m.op ?? 100), 0]));
      gl.uniform4fv(U.uMr, fl(m => [pc(m.lo ?? 0), pc(m.hi ?? 100), 0.02 + pc(m.soft ?? 20) * 0.5, 0]));
      gl.uniform4fv(U.uMa, fl(m => [MA(m).exp || 0, pc(MA(m).con), pc(MA(m).hi), pc(MA(m).sh)]));
      gl.uniform4fv(U.uMb, fl(m => [pc(MA(m).temp), pc(MA(m).tint), pc(MA(m).sat), pc(MA(m).cla)]));
      gl.uniform4fv(U.uMc, fl(m => [pc(MA(m).deh), pc(MA(m).tex), 0, 0]));
    }
    gl.viewport(0, 0, ...v.vp); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // cuántos píxeles de la foto caben en uno de salida
  foot(G, src, outW) {
    const a = G.toSrc(0.5, 0.5), b = G.toSrc(0.5 + 1 / outW, 0.5);
    return Math.hypot((b[0] - a[0]) / src.reg[2] * src.w, (b[1] - a[1]) / src.reg[3] * src.h);
  }

  // rect: dónde cae el encuadre dentro del lienzo, en píxeles reales
  view(E, rect, o = {}) {
    if (this.lost || !this.img) return; const gl = this.gl, { width: w, height: h } = this.cv, G = geometry(E, this.img.w, this.img.h, o.fullFrame);
    const src = o.src || this.base(E); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.draw(E, G, src, { A: [-rect.x / rect.w, (h - rect.y) / rect.h], B: [1 / rect.w, -1 / rect.h], vp: [w, h], out: [G.w * this.img.full[0] / this.img.w, G.h * this.img.full[1] / this.img.h], foot: this.foot(G, src, rect.w), show: o.show, clip: o.clip });
  }
  target(w, h, deep) {
    const gl = this.gl, t = deep ? this.tex(gl.RGBA16UI, w, h, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, null) : this.tex(gl.RGBA8, w, h, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return t;
  }
  // versión pequeña en memoria: histograma y miniaturas
  small(E, size, opt = {}) {
    if (this.lost || !this.img) return null; const gl = this.gl, G = geometry(E, this.img.w, this.img.h), a = G.aspect;
    const w = Math.max(1, Math.round(a >= 1 ? size : size * a)), h = Math.max(1, Math.round(a >= 1 ? size / a : size)), t = this.target(w, h);
    this.draw(opt.plain ? { ...E, grain: 0 } : E, G, this.mini, { A: [0, 0], B: [1 / w, 1 / h], vp: [w, h], out: [w, h], foot: this.foot(G, this.mini, w), noSharp: true });
    const d = new Uint8ClampedArray(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteTexture(t); return { d, w, h };
  }

  // recorta de una imagen grande justo el trozo que hace falta
  cut(E, G, big, patches, r) {
    const pts = []; for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push(G.toSrc(r[0] + r[2] * t, r[1]), G.toSrc(r[0] + r[2] * t, r[1] + r[3]), G.toSrc(r[0], r[1] + r[3] * t), G.toSrc(r[0] + r[2], r[1] + r[3] * t)); }
    const m = 70, xs = pts.map(p => p[0] * big.w), ys = pts.map(p => p[1] * big.h);
    const x0 = Math.max(0, Math.min(big.w - 2, Math.floor(Math.min(...xs)) - m)), y0 = Math.max(0, Math.min(big.h - 2, Math.floor(Math.min(...ys)) - m));
    const x1 = Math.min(big.w, Math.max(x0 + 2, Math.ceil(Math.max(...xs)) + m)), y1 = Math.min(big.h, Math.max(y0 + 2, Math.ceil(Math.max(...ys)) + m)), w = x1 - x0, h = y1 - y0;
    if (w > this.maxTex || h > this.maxTex) throw new Error('trozo');
    const gl = this.gl, s = { t: this.tex(gl.RGB16F, w, h, gl.RGB, gl.HALF_FLOAT, region(big, patches, x0, y0, w, h), true), w, h, reg: [x0 / big.w, y0 / big.h, w / big.w, h / big.h], px: big.w / this.img.full[0], noise: big.noise };
    const n = this.denoise(s, E, big.w > this.img.w * 1.2); if (n !== s) gl.deleteTexture(s.t); return n;
  }
  // Revela la foto entera por baldosas. sink(x,y,w,h,pixeles)
  async tiles(E, big, W, H, deep, sink, prog) {
    const gl = this.gl, G = geometry(E, big.w, big.h), patches = E.spots.map(s => patch(big.data, big.w, big.h, s));
    const f = this.foot(G, { reg: [0, 0, 1, 1], w: big.w, h: big.h }, W), T = Math.max(128, Math.min(1536, Math.floor(2100 / Math.max(1, f) / (E.geo.ang ? 1.3 : 1)))), n = Math.ceil(W / T) * Math.ceil(H / T); let k = 0;
    for (let y = 0; y < H; y += T) for (let x = 0; x < W; x += T) {
      if (this.lost) throw new Error('gpu');
      const w = Math.min(T, W - x), h = Math.min(T, H - y), src = this.cut(E, G, big, patches, [x / W, y / H, w / W, h / H]), t = this.target(w, h, deep);
      this.draw(E, G, src, { A: [x / W, y / H], B: [1 / W, 1 / H], vp: [w, h], out: [W, H], foot: this.foot(G, src, W), deep });
      const d = deep ? new Uint16Array(w * h * 4) : new Uint8ClampedArray(w * h * 4);
      if (deep) { const q = new Uint32Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA_INTEGER, gl.UNSIGNED_INT, q); d.set(q); } else gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteTexture(t); gl.deleteTexture(src.t);
      sink(x, y, w, h, d); prog?.(++k / n); await new Promise(r => setTimeout(r));
    }
  }
}
