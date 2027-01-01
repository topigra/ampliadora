// Trabajo pesado de CPU: reducción, mapas de luz por zonas, ruido y clonado.
// Se usa dentro de un proceso en segundo plano (prepare) y en la interfaz (parches).

// 16 bits lineal -> coma flotante de media precisión, lo que entiende la gráfica.
export const HALF = (() => {
  const t = new Uint16Array(65536), f = new Float32Array(1), i = new Uint32Array(f.buffer);
  for (let v = 0; v < 65536; v++) {
    f[0] = v / 65535; const x = i[0], e = ((x >> 23) & 255) - 112, m = x & 0x7fffff;
    t[v] = e <= 0 ? (e < -10 ? 0 : ((m | 0x800000) >> (14 - e)) + (((m | 0x800000) >> (13 - e)) & 1)) : ((e << 10) | (m >> 13)) + ((m >> 12) & 1);
  }
  return t;
})();
export function toHalf(src) { const o = new Uint16Array(src.length); for (let i = 0; i < src.length; i++) o[i] = HALF[src[i]]; return o; }

export function boxDown(src, w, h, k) {
  const W = Math.floor(w / k), H = Math.floor(h / k), o = new Uint16Array(W * H * 3), n = k * k;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < k; j++) { let p = ((y * k + j) * w + x * k) * 3; for (let i = 0; i < k; i++, p += 3) { r += src[p]; g += src[p + 1]; b += src[p + 2]; } }
    const q = (y * W + x) * 3; o[q] = r / n; o[q + 1] = g / n; o[q + 2] = b / n;
  }
  return { data: o, w: W, h: H };
}
export function areaResize(src, w, h, W, H) {
  const o = new Uint16Array(W * H * 3), sx = w / W, sy = h / H;
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(h, Math.floor((y + 1) * sy))), jy = Math.max(1, Math.floor((y1 - y0) / 4));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(w, Math.floor((x + 1) * sx))), jx = Math.max(1, Math.floor((x1 - x0) / 4));
      let r = 0, g = 0, b = 0, n = 0;
      for (let j = y0; j < y1; j += jy) for (let i = x0; i < x1; i += jx) { const p = (j * w + i) * 3; r += src[p]; g += src[p + 1]; b += src[p + 2]; n++; }
      const q = (y * W + x) * 3; o[q] = r / n; o[q + 1] = g / n; o[q + 2] = b / n;
    }
  }
  return o;
}

function box(a, w, h, r) {
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0, n = 0; const k = y * w;
    for (let x = 0; x <= Math.min(r, w - 1); x++) { s += a[k + x]; n++; }
    for (let x = 0; x < w; x++) { t[k + x] = s / n; if (x + r + 1 < w) { s += a[k + x + r + 1]; n++; } if (x - r >= 0) { s -= a[k + x - r]; n--; } }
  }
  for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) { s += t[y * w + x]; n++; }
    for (let y = 0; y < h; y++) { o[y * w + x] = s / n; if (y + r + 1 < h) { s += t[(y + r + 1) * w + x]; n++; } if (y - r >= 0) { s -= t[(y - r) * w + x]; n--; } }
  }
  return o;
}
// Filtro guiado: devuelve (a,b) tal que salida = a·guía + b, sin halos en los bordes.
export function guided(I, P, w, h, r, eps) {
  const n = w * h, mul = (a, b) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = a[i] * b[i]; return o; };
  const mI = box(I, w, h, r), mP = P === I ? mI : box(P, w, h, r), cII = box(mul(I, I), w, h, r), cIP = P === I ? cII : box(mul(I, P), w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = cII[i] - mI[i] * mI[i], c = cIP[i] - mI[i] * mP[i]; a[i] = c / (v + eps); b[i] = mP[i] - a[i] * mI[i]; }
  return [box(a, w, h, r), box(b, w, h, r)];
}

export function noiseLevel(d, w, h) {
  const v = [], st = Math.max(1, Math.floor(Math.sqrt(w * h / 60000)));
  const Y = (x, y) => { const p = (y * w + x) * 3; return Math.sqrt((0.2627 * d[p] + 0.678 * d[p + 1] + 0.0593 * d[p + 2]) / 65535); };
  for (let y = 1; y < h - 1; y += st) for (let x = 1; x < w - 1; x += st)
    v.push(Math.abs(Y(x - 1, y - 1) + Y(x + 1, y - 1) + Y(x - 1, y + 1) + Y(x + 1, y + 1) - 2 * (Y(x, y - 1) + Y(x, y + 1) + Y(x - 1, y) + Y(x + 1, y)) + 4 * Y(x, y)));
  v.sort((a, b) => a - b);
  // el cuartil bajo mira zonas lisas: así la textura no se confunde con ruido
  return Math.max(0.0008, Math.min(0.06, v[Math.floor(v.length * 0.3)] / 0.385 / 6));
}

export function prepare({ data, w, h, max }) {
  const fw = w, fh = h, k = Math.ceil(Math.max(w, h) / max);
  if (k > 1) ({ data, w, h } = boxDown(data, w, h, k));
  const L = Math.min(640, Math.max(w, h)), s = L / Math.max(w, h), W = Math.max(8, Math.round(w * s)), H = Math.max(8, Math.round(h * s));
  const sm = areaResize(data, w, h, W, H), n = W * H, lg = new Float32Array(n);
  for (let i = 0; i < n; i++) lg[i] = Math.log2((0.2627 * sm[i * 3] + 0.678 * sm[i * 3 + 1] + 0.0593 * sm[i * 3 + 2]) / 65535 + 1e-4);
  const [a1, b1] = guided(lg, lg, W, H, Math.round(L / 22), 0.28), [a2, b2] = guided(lg, lg, W, H, Math.max(2, Math.round(L / 130)), 0.06);
  const maps = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { maps[i * 4] = a1[i]; maps[i * 4 + 1] = b1[i]; maps[i * 4 + 2] = a2[i]; maps[i * 4 + 3] = b2[i]; }
  // canal oscuro: estima cuánta neblina hay en cada zona
  const mn = new Float32Array(n), dk = new Float32Array(n), R = 4;
  for (let i = 0; i < n; i++) mn[i] = Math.min(sm[i * 3], sm[i * 3 + 1], sm[i * 3 + 2]) / 65535;
  const tmp = new Float32Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let m = 9; for (let i = Math.max(0, x - R); i <= Math.min(W - 1, x + R); i++) m = Math.min(m, mn[y * W + i]); tmp[y * W + x] = m; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let m = 9; for (let j = Math.max(0, y - R); j <= Math.min(H - 1, y + R); j++) m = Math.min(m, tmp[j * W + x]); dk[y * W + x] = m; }
  const th = Float32Array.from(dk).sort()[Math.floor(n * 0.995)], A = [0, 0, 0]; let c = 0;
  for (let i = 0; i < n; i++) if (dk[i] >= th) { for (let j = 0; j < 3; j++) A[j] += sm[i * 3 + j] / 65535; c++; }
  for (let j = 0; j < 3; j++) A[j] = Math.max(A[j] / c, 0.003);
  const Am = Math.min(...A); for (let i = 0; i < n; i++) dk[i] = Math.min(1, dk[i] / Am);
  const [a3, b3] = guided(lg, dk, W, H, Math.round(L / 30), 0.05), haze = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { haze[i * 2] = a3[i]; haze[i * 2 + 1] = b3[i]; }
  const smp = new Float32Array(Math.floor(n / 37) * 3);
  for (let i = 0; i < smp.length / 3; i++) for (let j = 0; j < 3; j++) smp[i * 3 + j] = sm[i * 37 * 3 + j] / 65535;
  return { w, h, fw, fh, data, half: toHalf(data), sw: W, sh: H, small: sm, lg, maps, haze, air: A, noise: noiseLevel(data, w, h), smp };
}

// Convierte una foto normal (JPG, PNG…) al mismo espacio lineal que un RAW.
export function fromRGBA(px, w, h) {
  const M = [0.6274039, 0.3292830, 0.0433131, 0.0690973, 0.9195404, 0.0113623, 0.0163914, 0.0880133, 0.8955953];
  const L = new Float32Array(256); for (let i = 0; i < 256; i++) { const e = i / 255; L[i] = 65535 * (e <= 0.04045 ? e / 12.92 : ((e + 0.055) / 1.055) ** 2.4); }
  const o = new Uint16Array(w * h * 3);
  for (let i = 0, p = 0, q = 0; i < w * h; i++, p += 4, q += 3) {
    const r = L[px[p]], g = L[px[p + 1]], b = L[px[p + 2]];
    o[q] = M[0] * r + M[1] * g + M[2] * b + 0.5; o[q + 1] = M[3] * r + M[4] * g + M[5] * b + 0.5; o[q + 2] = M[6] * r + M[7] * g + M[8] * b + 0.5;
  }
  return o;
}

// ---------- Retoque ----------
// Corregir: copia la textura de otra zona y funde su tono con el borde (solución exacta en el disco).
const K = 36;
function ring(d, w, h, cx, cy, r) {
  const o = new Float32Array(K * 3), b = Math.max(1, Math.round(r * 0.08));
  for (let k = 0; k < K; k++) {
    const t = k / K * 2 * Math.PI; let n = 0;
    for (let j = -b; j <= b; j += Math.max(1, b >> 1)) for (let i = -b; i <= b; i += Math.max(1, b >> 1)) {
      const x = Math.max(0, Math.min(w - 1, Math.round(cx + Math.cos(t) * r + i))), y = Math.max(0, Math.min(h - 1, Math.round(cy + Math.sin(t) * r + j))), p = (y * w + x) * 3;
      o[k * 3] += d[p]; o[k * 3 + 1] += d[p + 1]; o[k * 3 + 2] += d[p + 2]; n++;
    }
    for (let c = 0; c < 3; c++) o[k * 3 + c] = Math.sqrt(o[k * 3 + c] / n);
  }
  return o;
}
export function patch(d, w, h, s) {
  const L = Math.max(w, h), R = Math.max(1.5, s.r * L), cx = s.x * w, cy = s.y * h, dx = Math.round((s.sx - s.x) * w), dy = Math.round((s.sy - s.y) * h);
  const x0 = Math.max(0, Math.floor(cx - R)), y0 = Math.max(0, Math.floor(cy - R)), x1 = Math.min(w, Math.ceil(cx + R) + 1), y1 = Math.min(h, Math.ceil(cy + R) + 1);
  const pw = x1 - x0, ph = y1 - y0; if (pw < 1 || ph < 1) return null;
  const rgb = new Uint16Array(pw * ph * 3), al = new Float32Array(pw * ph), G = 20, grid = new Float32Array((G + 1) * (G + 1) * 3);
  const heal = s.mode !== 'clonar';
  if (heal) {
    const a = ring(d, w, h, cx, cy, R * 1.02), b = ring(d, w, h, cx + dx, cy + dy, R * 1.02);
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
      let u = i / G * 2 - 1, v = j / G * 2 - 1; const q = Math.hypot(u, v); if (q > 0.96) { u *= 0.96 / q; v *= 0.96 / q; }
      const rr = u * u + v * v, th = Math.atan2(v, u), ro = Math.sqrt(rr); let W = 0; const o = [0, 0, 0];
      for (let k = 0; k < K; k++) { const wt = (1 - rr) / (1 + rr - 2 * ro * Math.cos(th - k / K * 2 * Math.PI)); W += wt; for (let c = 0; c < 3; c++) o[c] += wt * (a[k * 3 + c] - b[k * 3 + c]); }
      for (let c = 0; c < 3; c++) grid[(j * (G + 1) + i) * 3 + c] = o[c] / W;
    }
  }
  const f = Math.max(0.02, s.f ?? 0.35);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const X = x + x0, Y = y + y0, u = (X - cx) / R, v = (Y - cy) / R, q = Math.hypot(u, v), i = y * pw + x;
    if (q >= 1) continue;
    const t = Math.min(1, (1 - q) / f); al[i] = t * t * (3 - 2 * t);
    const sx = Math.max(0, Math.min(w - 1, X + dx)), sy = Math.max(0, Math.min(h - 1, Y + dy)), p = (sy * w + sx) * 3;
    if (!heal) { rgb[i * 3] = d[p]; rgb[i * 3 + 1] = d[p + 1]; rgb[i * 3 + 2] = d[p + 2]; continue; }
    const gx = (u + 1) / 2 * G, gy = (v + 1) / 2 * G, ix = Math.min(G - 1, gx | 0), iy = Math.min(G - 1, gy | 0), fx = gx - ix, fy = gy - iy, g0 = (iy * (G + 1) + ix) * 3, g1 = g0 + (G + 1) * 3;
    for (let c = 0; c < 3; c++) {
      const m = (grid[g0 + c] * (1 - fx) + grid[g0 + 3 + c] * fx) * (1 - fy) + (grid[g1 + c] * (1 - fx) + grid[g1 + 3 + c] * fx) * fy;
      const z = Math.max(0, Math.sqrt(d[p + c]) + m); rgb[i * 3 + c] = Math.min(65535, z * z);
    }
  }
  return { x: x0, y: y0, w: pw, h: ph, rgb, al };
}
export function bestSource(d, w, h, s) {
  const L = Math.max(w, h), R = Math.max(2, s.r * L), cx = s.x * w, cy = s.y * h, a = ring(d, w, h, cx, cy, R * 1.1); let best = null;
  for (const m of [2.3, 3.2, 4.6, 6.5]) for (let k = 0; k < 20; k++) {
    const t = k / 20 * 2 * Math.PI + m, x = cx + Math.cos(t) * R * m, y = cy + Math.sin(t) * R * m;
    if (x < R || y < R || x > w - R || y > h - R) continue;
    const b = ring(d, w, h, x, y, R * 1.1), c = ring(d, w, h, x, y, R * 0.5); let e = 0;
    for (let i = 0; i < b.length; i++) { const u = a[i] - b[i]; e += u * u; }
    const mb = [0, 1, 2].map(j => { let q = 0; for (let i = 0; i < K; i++) q += b[i * 3 + j]; return q / K; });
    for (let i = 0; i < c.length; i++) { const u = c[i] - mb[i % 3]; e += u * u * 0.6; }
    e *= 1 + m * 0.05; if (!best || e < best.e) best = { e, sx: x / w, sy: y / h };
  }
  return best || { sx: Math.min(1, s.x + 0.1), sy: s.y };
}
// Saca un trozo (con margen) ya retocado y listo para la gráfica.
export function region(img, patches, x0, y0, w, h) {
  const o = new Uint16Array(w * h * 3), d = img.data;
  for (let y = 0; y < h; y++) { let p = ((y + y0) * img.w + x0) * 3, q = y * w * 3; for (const e = q + w * 3; q < e;) o[q++] = HALF[d[p++]]; }
  if (!patches.length) return o;
  const lin = {}; // zonas ya tocadas por un retoque anterior
  for (const P of patches) {
    if (!P) continue;
    const ax = Math.max(x0, P.x), ay = Math.max(y0, P.y), bx = Math.min(x0 + w, P.x + P.w), by = Math.min(y0 + h, P.y + P.h);
    for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) {
      const i = (y - P.y) * P.w + x - P.x, a = P.al[i]; if (!a) continue;
      const q = ((y - y0) * w + x - x0) * 3, p = (y * img.w + x) * 3;
      for (let c = 0; c < 3; c++) { const old = lin[q + c] ?? d[p + c], v = old + (P.rgb[i * 3 + c] - old) * a; lin[q + c] = v; o[q + c] = HALF[v | 0]; }
    }
  }
  return o;
}
