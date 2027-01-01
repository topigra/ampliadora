// Matemática de color compartida por la interfaz, el motor y los procesos en segundo plano.
// Espacio de trabajo: Rec.2020 lineal (D65). Matrices por filas.

export const mul3 = (a, b) => {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[j + 3] + a[i * 3 + 2] * b[j + 6];
  return r;
};
export const mulv = (m, v) => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export const inv3 = m => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(x => x / D);
};

export const X_FROM_2020 = [0.636958, 0.1446169, 0.168881, 0.2627002, 0.6779981, 0.0593017, 0, 0.0280727, 1.0609851];
export const X_FROM_SRGB = [0.4123908, 0.3575843, 0.1804808, 0.212639, 0.7151687, 0.0721923, 0.0193308, 0.1191948, 0.9505322];
export const R2020_FROM_X = inv3(X_FROM_2020);
export const SRGB_FROM_2020 = mul3(inv3(X_FROM_SRGB), X_FROM_2020);
export const R2020_FROM_SRGB = mul3(R2020_FROM_X, X_FROM_SRGB);
export const LUMA = [0.2627, 0.678, 0.0593];

export const enc = x => x <= 0 ? 0 : x >= 1 ? 1 : x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
export const dec = e => e <= 0.04045 ? e / 12.92 : ((e + 0.055) / 1.055) ** 2.4;

// ---------- Temperatura y matiz ----------
// Lugar planckiano (Krystek) en coordenadas uv de 1960; el matiz se mide en perpendicular.
const BRAD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
const BRADI = inv3(BRAD);
const TINT = 1 / 3000;
const planck = T => [
  (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T) / (1 + 8.42420235e-4 * T + 7.08145163e-7 * T * T),
  (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T) / (1 - 2.89741816e-5 * T + 1.61456053e-7 * T * T)];
const normal = T => {
  const a = planck(T * 0.99), b = planck(T * 1.01), du = b[0] - a[0], dv = b[1] - a[1], l = Math.hypot(du, dv);
  return [-dv / l, du / l];
};
export function whiteXYZ(T, tint) {
  const p = planck(T), n = normal(T), s = n[1] > 0 ? -1 : 1;
  const u = p[0] + s * n[0] * tint * TINT, v = p[1] + s * n[1] * tint * TINT;
  const d = 2 * u - 8 * v + 4, x = 3 * u / d, y = 2 * v / d;
  return [x / y, 1, (1 - x - y) / y];
}
export function tempTint(X) {
  const d = X[0] + 15 * X[1] + 3 * X[2], u = 4 * X[0] / d, v = 6 * X[1] / d;
  const f = m => { const p = planck(1e6 / m); return (p[0] - u) ** 2 + (p[1] - v) ** 2; };
  let lo = 20, hi = 600, best = lo;
  for (let m = lo, e = 1e9; m <= hi; m += 4) { const q = f(m); if (q < e) { e = q; best = m; } }
  lo = best - 4; hi = best + 4;
  for (let i = 0; i < 40; i++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; f(a) < f(b) ? hi = b : lo = a; }
  const T = 1e6 / ((lo + hi) / 2), p = planck(T), n = normal(T), s = n[1] > 0 ? -1 : 1;
  const t = ((u - p[0]) * s * n[0] + (v - p[1]) * s * n[1]) / TINT;
  return [Math.max(1800, Math.min(40000, T)), Math.max(-150, Math.min(150, t))];
}
// Matriz que pasa de «revelado con la luz 0» a «revelado con la luz 1».
export function wbMatrix(T1, t1, T0, t0) {
  const a = mulv(BRAD, whiteXYZ(T0, t0)), b = mulv(BRAD, whiteXYZ(T1, t1));
  const D = [a[0] / b[0], 0, 0, 0, a[1] / b[1], 0, 0, 0, a[2] / b[2]];
  let M = mul3(mul3(BRADI, D), BRAD);
  const y = mulv(M, [0.95047, 1, 1.08883])[1];
  M = M.map(x => x / y);
  return mul3(mul3(R2020_FROM_X, M), X_FROM_2020);
}
// Cuentagotas: a partir de un píxel (ya revelado con T0,t0) que debería ser gris.
export function wbFromPixel(rgb, T0, t0) {
  const a = mulv(BRAD, whiteXYZ(T0, t0)), w = mulv(BRAD, [0.95047, 1, 1.08883]);
  const p = mulv(BRAD, mulv(X_FROM_2020, rgb));
  return tempTint(mulv(BRADI, [p[0] * a[0] / w[0], p[1] * a[1] / w[1], p[2] * a[2] / w[2]]));
}
// Luz con la que disparó la cámara, según sus propios datos.
export function asShot(color) {
  try {
    const m = color.cam_mul, c = color.cam_xyz;
    if (!(m[0] > 0 && m[1] > 0 && m[2] > 0) || !c?.[0]?.[0]) return null;
    const M = [0, 1, 2].flatMap(i => [c[i][0], c[i][1], c[i][2]]);
    const X = mulv(inv3(M), [1 / m[0], 1 / m[1], 1 / m[2]]);
    if (!(X[0] > 0 && X[1] > 0 && X[2] > 0)) return null;
    const r = tempTint(X);
    return r.every(isFinite) ? r : null;
  } catch { return null; }
}

// ---------- OKLab ----------
export function oklab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

// ---------- Curva de revelado base ----------
// Sigmoide que conserva el gris medio (0,18) y lleva el blanco del sensor (xw) a 1.
export function filmParams(xw, c) {
  xw = Math.max(0.75, xw);
  const p = 0.18 ** c, q = xw ** c, b = 0.82 * p / (0.18 - p / q);
  return { b, s: (q + b) / q, c };
}
export const film = (x, f) => { const y = Math.max(x, 0) ** f.c; return f.s * y / (y + f.b); };

// Busca exposición y contraste de partida para que el RAW arranque como lo enseñaba la cámara.
export function fitLook(samples, thumb) {
  const n = samples.length / 3, Y = new Float32Array(n);
  for (let i = 0; i < n; i++) Y[i] = LUMA[0] * samples[i * 3] + LUMA[1] * samples[i * 3 + 1] + LUMA[2] * samples[i * 3 + 2];
  const S = Y.slice().sort(), at = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  const P = [0.05, 0.15, 0.3, 0.5, 0.7, 0.85, 0.95, 0.99], src = P.map(p => at(S, p));
  if (!thumb) {
    let ev = Math.log2(0.18 / Math.max(1e-4, at(S, 0.5)));
    ev = Math.min(ev, Math.log2(1.3 / Math.max(1e-4, at(S, 0.985))));
    return { ev: Math.max(-0.5, Math.min(3, ev)), c: 1.35, sat: 1.08 };
  }
  const tn = thumb.length / 3, L = new Float32Array(tn);
  for (let i = 0; i < tn; i++) L[i] = enc(0.2126 * dec(thumb[i * 3] / 255) + 0.7152 * dec(thumb[i * 3 + 1] / 255) + 0.0722 * dec(thumb[i * 3 + 2] / 255));
  L.sort();
  const dst = P.map(p => at(L, p));
  let best = { e: 1e9 };
  for (let ev = -1; ev <= 4; ev += 0.05) for (let c = 1; c <= 1.75; c += 0.05) {
    const f = filmParams(2 ** ev, c), k = 2 ** ev;
    let e = (c - 1.35) ** 2 * 0.004;
    for (let i = 0; i < P.length; i++) e += (enc(film(src[i] * k, f)) - dst[i]) ** 2;
    if (e < best.e) best = { e, ev, c };
  }
  const chroma = (a, m, fn) => { let s = 0; for (let i = 0; i < m; i++) { const q = fn(a, i * 3), o = oklab(...q); s += Math.hypot(o[1], o[2]); } return s / m; };
  const f = filmParams(2 ** best.ev, best.c), k = 2 ** best.ev;
  const ours = chroma(samples, n, (a, i) => {
    const c = [a[i] * k, a[i + 1] * k, a[i + 2] * k], mx = Math.max(...c), mn = Math.min(...c);
    const fx = film(mx, f), fn = film(mn, f), g = mx > mn ? (fx - fn) / (mx - mn) : 0;
    return mulv(SRGB_FROM_2020, c.map(v => fn + (v - mn) * g)).map(v => Math.max(0, Math.min(1, v)));
  });
  const theirs = chroma(thumb, tn, (a, i) => [dec(a[i] / 255), dec(a[i + 1] / 255), dec(a[i + 2] / 255)]);
  const sat = Math.max(0.85, Math.min(1.35, theirs / Math.max(1e-4, ours)));
  return { ev: best.ev, c: best.c, sat };
}
