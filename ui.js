import { Engine, BASE, geometry, curveLut, HUES } from './engine.js';
import { openPhoto, openFull, quickThumb } from './load.js';
import { develop, deliver, outSize, canShare, share } from './save.js';
import { patch, bestSource } from './proc.js';
import { wbFromPixel, oklab, mulv, SRGB_FROM_2020, enc, dec, LUMA } from './color.js';

const $ = s => document.querySelector(s), el = (t, a = {}, ...c) => { const n = document.createElement(t); for (const k in a) k === 'class' ? n.className = a[k] : k.startsWith('on') ? n[k] = a[k] : k.startsWith('aria-') ? n.setAttribute(k, String(a[k])) : a[k] === false || a[k] == null ? 0 : n.setAttribute(k, a[k] === true ? '' : a[k]); n.append(...c.flat().filter(x => x != null && x !== false)); return n; };
const clone = x => structuredClone(x), clamp = (x, a, b) => Math.max(a, Math.min(b, x)), store = { get(k, d) { try { return JSON.parse(localStorage.getItem('ampliadora:' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('ampliadora:' + k, JSON.stringify(v)); } catch { } } };
const gl = $('#gl'), stage = $('#stage'), ov = $('#ov'), panel = $('#panel');
const S = { photos: [], cur: null, E: null, past: [], fut: [], tab: 'luz', z: 1, px: 0, py: 0, clip: false, cmp: false, pick: null, mask: 0, spot: -1, mixBand: 0, chan: 'm', tone: 's', brush: { r: 12, hard: 30, flow: 60, erase: false }, heal: { r: 2.5, mode: 'corregir' }, copied: null, styles: store.get('styles', []) };
let eng, dirty = false, idleT, tile = null, busy = 0;

// ---------- Avisos ----------
let tt; const toast = (m, ms = 3200) => { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, ms); };
const say = (m, p) => { const b = $('#busy'); b.hidden = !m; if (m) { b.firstElementChild.textContent = m; b.classList.toggle('p', p != null); b.querySelector('b').style.width = p != null ? p * 100 + '%' : ''; } };
const es = (v, d = 0) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d).replace('.', ',');

// ---------- Estado, deshacer y guardado automático ----------
const key = f => `e:${f.name}|${f.size}`;
function commit() {
  const j = JSON.stringify(S.E); if (j === S.past.at(-1)) return; S.past.push(j); if (S.past.length > 80) S.past.shift(); S.fut = []; keep(); bar();
}
function keep() { if (!S.cur) return; S.cur.E = S.E; const l = store.get('log', []).filter(k => k !== key(S.cur.file)); l.push(key(S.cur.file)); while (l.length > 150) try { localStorage.removeItem('ampliadora:' + l.shift()); } catch { } store.set('log', l); store.set(key(S.cur.file), S.E); }
function travel(a, b) { if (a === S.past ? a.length < 2 : !a.length) return; if (a === S.past) { S.fut.push(S.past.pop()); S.E = JSON.parse(S.past.at(-1)); } else { const j = S.fut.pop(); S.past.push(j); S.E = JSON.parse(j); } S.mask = Math.min(S.mask, Math.max(0, S.E.masks.length - 1)); S.spot = -1; heal(); keep(); build(); paint(); bar(); }
function bar() { $('#undo').disabled = S.past.length < 2; $('#redo').disabled = !S.fut.length; marks(); }
function marks() {
  if (!S.E) return; const B = BASE(S.cur.img.raw), ch = ks => ks.some(k => JSON.stringify(S.E[k]) !== JSON.stringify(B[k]));
  const M = { luz: ['exp', 'con', 'hi', 'sh', 'wh', 'bl', 'tex', 'cla', 'deh'], color: ['temp', 'tint', 'vib', 'sat', 'bw'], mezcla: ['mix'], curva: ['curve'], virado: ['grade'], detalle: ['shp', 'shpR', 'shpM', 'nrL', 'nrC'], zonas: ['masks'], retoque: ['spots'], encuadre: ['geo'], lente: ['dist', 'lensV', 'caR', 'caB'], efectos: ['vig', 'vigF', 'grain', 'grainS'] };
  for (const k in M) $(`#tabs [data-t=${k}]`)?.classList.toggle('mod', ch(M[k])); $('#tabs [data-t=estilos]').classList.toggle('mod', !!S.E.style);
}

// ---------- Vista ----------
const dpr = () => Math.min(2.5, window.devicePixelRatio || 1);
function rect() { // encuadre en píxeles de pantalla
  const w = stage.clientWidth, h = stage.clientHeight, full = S.tab === 'encuadre', G = geometry(S.E, S.cur.img.w, S.cur.img.h, full), m = full ? 26 : 0, a = G.aspect, W = w - m * 2, H = h - m * 2;
  let rw = Math.min(W, H * a), rh = rw / a; rw *= S.z; rh *= S.z;
  const mx = Math.max(0, (rw - w) / 2 + (S.z > 1 ? 30 : 0)), my = Math.max(0, (rh - h) / 2 + (S.z > 1 ? 30 : 0)); S.px = clamp(S.px, -mx, mx); S.py = clamp(S.py, -my, my);
  return { x: (w - rw) / 2 + S.px, y: (h - rh) / 2 + S.py, w: rw, h: rh, G };
}
const paint = () => { if (!dirty) { dirty = true; requestAnimationFrame(draw); } clearTimeout(idleT); idleT = setTimeout(idle, 160); };
function draw() {
  dirty = false; if (!S.cur?.img || !eng) return;
  const d = dpr(), w = Math.round(stage.clientWidth * d), h = Math.round(stage.clientHeight * d); if (gl.width !== w || gl.height !== h) { gl.width = w; gl.height = h; }
  const r = rect(), E = S.cmp ? { ...BASE(S.cur.img.raw), geo: S.E.geo, dist: S.E.dist } : S.E, show = !S.cmp && S.tab === 'zonas' && S.showMask && S.E.masks[S.mask] ? S.mask : -1;
  const t = tile && tile.k === tkey() && !S.cmp ? tile.src : null;
  eng.view(E, { x: r.x * d, y: r.y * d, w: r.w * d, h: r.h * d }, { fullFrame: S.tab === 'encuadre', show, clip: S.clip, src: t });
  overlay(r);
}
const tkey = () => [S.z, S.px | 0, S.py | 0, stage.clientWidth, stage.clientHeight, S.E.nrL, S.E.nrC, S.E.dist, JSON.stringify(S.E.geo), S.E.spots.length, S.cur.id].join('|');
function idle() {
  if (!S.cur?.img) return; histogram();
  const f = S.cur.full; if (!f || S.z <= 1 || S.tab === 'encuadre' || S.live) return; const k = tkey(); if (tile?.k === k) return;
  const r = rect(), w = stage.clientWidth, h = stage.clientHeight, x0 = clamp(-r.x / r.w, 0, 1), y0 = clamp(-r.y / r.h, 0, 1), x1 = clamp((w - r.x) / r.w, 0, 1), y1 = clamp((h - r.y) / r.h, 0, 1);
  if (r.w * dpr() < S.cur.img.w * .9) return;
  try { const G = geometry(S.E, f.w, f.h), P = S.E.spots.map(s => patch(f.data, f.w, f.h, s)), s = eng.cut(S.E, G, f, P, [x0, y0, x1 - x0, y1 - y0]); if (tile) eng.gl.deleteTexture(tile.src.t); tile = { k, src: s }; if (!dirty) { dirty = true; requestAnimationFrame(draw); } } catch { }
}
function histogram() {
  const s = eng.small(S.E, 200, { plain: true }); if (!s) return; const H = [0, 1, 2].map(() => new Float32Array(128)), d = s.d;
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) H[c][d[i + c] >> 1]++;
  S.H = H; const c = $('#hist canvas'), x = c.getContext('2d'), all = H.flatMap(h => [...h.slice(1, 127)]).sort((a, b) => a - b), mx = Math.max(1, all[Math.floor(all.length * .985)]) * 1.15;
  x.clearRect(0, 0, 208, 96); x.globalCompositeOperation = 'lighter'; ['#d33', '#3b3', '#44e'].forEach((col, k) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, 96); H[k].forEach((v, i) => x.lineTo(i * 208 / 127, 96 - Math.min(1, v / mx) * 90)); x.lineTo(208, 96); x.fill(); }); x.globalCompositeOperation = 'source-over';
}

// ---------- Coordenadas ----------
const toSrc = (x, y, r = rect()) => r.G.toSrc((x - r.x) / r.w, (y - r.y) / r.h);
const toScr = (sx, sy, r = rect()) => { const u = r.G.toUv(sx, sy); return [r.x + u[0] * r.w, r.y + u[1] * r.h]; };
const asp = () => { const i = S.cur.img, m = Math.max(i.w, i.h); return [i.w / m, i.h / m]; };
function overlay(r) {
  let h = ''; const ln = (a, b, w = 1.5, o = 1) => `<path d="M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}" stroke="#000" stroke-opacity="${.5 * o}" stroke-width="${w + 2}"/><path d="M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}" stroke="#fff" stroke-opacity="${o}" stroke-width="${w}"/>`, dot = (p, q = 9, f = '#fff') => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${q}" fill="${f}" stroke="#000" stroke-opacity=".6" stroke-width="1.5"/>`;
  const shape = (pts, a = '') => { const d = 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + 'Z'; return `<path d="${d}" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="3.5"/><path d="${d}" fill="none" stroke="#fff" stroke-width="1.5" ${a}/>`; };
  if (!S.cmp) {
    if (S.tab === 'encuadre') {
      const c = S.E.geo.crop, x = r.x + c[0] * r.w, y = r.y + c[1] * r.h, w = c[2] * r.w, q = c[3] * r.h;
      h += `<path fill="#000" fill-opacity=".55" fill-rule="evenodd" d="M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}ZM${x} ${y}h${w}v${q}h${-w}Z"/>`;
      for (const t of [1 / 3, 2 / 3]) h += ln([x + w * t, y], [x + w * t, y + q], .7, .6) + ln([x, y + q * t], [x + w, y + q * t], .7, .6);
      h += `<rect x="${x}" y="${y}" width="${w}" height="${q}" fill="none" stroke="#fff" stroke-width="1.5"/>`;
      for (const [a, b, i, j] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + q, 1, -1], [x + w, y + q, -1, -1]]) h += `<path d="M${a + i * 22} ${b}H${a}V${b + j * 22}" fill="none" stroke="#fff" stroke-width="5"/>`;
    }
    const m = S.tab === 'zonas' && S.E.masks[S.mask], A = asp();
    if (m?.type === 'lineal') {
      const a = [m.x0, m.y0], b = [m.x1, m.y1], dx = (b[0] - a[0]) * A[0], dy = (b[1] - a[1]) * A[1], l = Math.hypot(dx, dy) || 1, n = [-dy / l / A[0], dx / l / A[1]], at = (p, k) => toScr(p[0] + n[0] * k, p[1] + n[1] * k, r), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      h += ln(at(a, -.35), at(a, .35)) + ln(at(b, -.35), at(b, .35), 1.5, .6) + ln(toScr(...a, r), toScr(...b, r), 1, .6) + dot(toScr(...a, r), 10, '#e0262b') + dot(toScr(...b, r)) + dot(toScr(...mid, r), 7);
    } else if (m?.type === 'radial') {
      const P = k => Array.from({ length: 48 }, (_, i) => { const t = i / 48 * 6.2832; return toScr(...radPt(m, Math.cos(t) * k, Math.sin(t) * k, A), r); });
      h += shape(P(1)) + shape(P(Math.max(.05, 1 - m.f / 100)), 'stroke-dasharray="4 5"') + dot(toScr(m.x, m.y, r), 10, '#e0262b') + dot(toScr(...radPt(m, 1, 0, A), r)) + dot(toScr(...radPt(m, 0, 1, A), r));
    } else if (m?.type === 'color' && m.px) h += dot(toScr(...m.px, r), 8, '#e0262b');
    if (m?.type === 'pincel' && S.finger) { const k = S.brush.r / 100 * .5 * scrPerLong(r); h += `<circle cx="${S.finger[0]}" cy="${S.finger[1]}" r="${k}" fill="none" stroke="#fff" stroke-width="1.5"/><circle cx="${S.finger[0]}" cy="${S.finger[1]}" r="${k + 1.5}" fill="none" stroke="#000" stroke-opacity=".5"/>`; }
    if (S.tab === 'retoque') S.E.spots.forEach((s, i) => {
      const a = toScr(s.x, s.y, r), R = Math.max(5, s.r * scrPerLong(r)), on = i === S.spot; h += `<circle cx="${a[0]}" cy="${a[1]}" r="${R}" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="3.5"/><circle cx="${a[0]}" cy="${a[1]}" r="${R}" fill="none" stroke="${on ? '#ff4a42' : '#fff'}" stroke-width="1.8"/>`;
      if (on) { const b = toScr(s.sx, s.sy, r), d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; if (d > R * 2) h += ln([a[0] + u[0] * R, a[1] + u[1] * R], [b[0] - u[0] * R, b[1] - u[1] * R], 1, .8); h += `<circle cx="${b[0]}" cy="${b[1]}" r="${R}" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="3.5"/><circle cx="${b[0]}" cy="${b[1]}" r="${R}" fill="none" stroke="#fff" stroke-width="1.8" stroke-dasharray="4 4"/>`; }
    });
  }
  ov.innerHTML = h;
}
const radPt = (m, u, v, A) => { const c = Math.cos(m.rot || 0), s = Math.sin(m.rot || 0), x = u * m.rx, y = v * m.ry; return [m.x + (c * x - s * y) / A[0], m.y + (s * x + c * y) / A[1]]; };
const scrPerLong = r => { const i = S.cur.img, a = r.G.toUv(.5, .5), L = Math.max(i.w, i.h), b = r.G.toUv(.5 + .02 * L / i.w, .5); return Math.hypot((b[0] - a[0]) * r.w, (b[1] - a[1]) * r.h) / .02; };

// ---------- Mandos deslizantes ----------
function sl(o) {
  const lo = o.min ?? -100, hi = o.max ?? 100, st = o.step ?? 1, d = o.def ?? 0, to = o.to || (v => (v - lo) / (hi - lo)), from = o.from || (t => lo + t * (hi - lo));
  const n = el('div', { class: 'sl', role: 'slider', tabindex: 0, 'aria-label': o.l, 'aria-valuemin': lo, 'aria-valuemax': hi, id: 's-' + o.id }, el('b', {}, o.l, el('small', {}, o.h || '')), el('output'), el('i', {}, el('u')));
  if (o.bg) n.children[2].style.background = o.bg; const dv = () => typeof d === 'function' ? d() : d;
  const up = () => { const v = o.get(), D = dv(); n.style.setProperty('--p', clamp(to(v), 0, 1) * 100 + '%'); n.style.setProperty('--d', clamp(to(D), 0, 1) * 100 + '%'); const t = o.fmt ? o.fmt(v) : lo < 0 ? es(v, st < 1 ? 2 : 0) : String(Math.round(v)); n.children[1].textContent = t; n.classList.toggle('zero', Math.abs(v - D) < st / 2); n.setAttribute('aria-valuenow', v); n.setAttribute('aria-valuetext', t); return t; };
  const set = v => { v = clamp(Math.round(v / st) * st, lo, hi); o.set(v); const t = up(); paint(); return t; };
  let p = null, last = 0;
  n.onpointerdown = e => { if (e.button) return; p = { x: e.clientX, y: e.clientY, v: to(o.get()), on: false, id: e.pointerId }; };
  n.onpointermove = e => { if (!p || e.pointerId !== p.id) return; const dx = e.clientX - p.x; if (!p.on) { if (Math.abs(dx) < 5) return; p.on = true; p.x = e.clientX; n.setPointerCapture(p.id); S.live = true; panel.classList.add('drag'); n.classList.add('live'); n.parentElement !== panel && n.parentElement.classList.add('has'); return; }
    const t = set(from(clamp(p.v + dx / n.clientWidth * 1.05, 0, 1))); const b = $('#big'); b.hidden = false; b.textContent = o.l + '  ' + t; };
  const end = e => { if (!p) return; const on = p.on; p = null; n.classList.remove('live'); panel.classList.remove('drag'); n.parentElement?.classList.remove('has'); $('#big').hidden = true; S.live = false; if (on) { o.end?.(); commit(); paint(); } else if (e.type === 'pointerup') { if (e.timeStamp - last < 320) { o.reset ? o.reset() : o.set(dv()); up(); o.end?.(); commit(); paint(); } last = e.timeStamp; } };
  n.onpointerup = n.onpointercancel = end;
  n.onkeydown = e => { const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key]; if (k) { e.preventDefault(); set(o.to ? from(clamp(to(o.get()) + k / 200, 0, 1)) : o.get() + k * st); o.end?.(); commit(); } else if (e.key === 'Home' || e.key === 'Delete') { o.set(dv()); up(); commit(); paint(); } };
  n.up = up; up(); return n;
}
const num = (id, l, h, x = {}) => sl({ id, l, h, get: () => S.E[id], set: v => S.E[id] = v, def: BASE(S.cur.img.raw)[id], ...x });
const btn = (t, f, a = {}) => el('button', { class: 'key', type: 'button', onclick: f, ...a }, t);
const note = t => el('p', { class: 'note' }, t), row = (...c) => el('div', { class: 'row' }, ...c), wrap = (...c) => el('div', { class: 'wrap' }, ...c);
const grad = (...c) => `linear-gradient(90deg,${c.join(',')})`, hue = (h, l = .68, c = .14) => `oklch(${l} ${c} ${h})`;
const WEDGE = 'linear-gradient(90deg,' + Array.from({ length: 11 }, (_, i) => { const g = Math.round(8 + i * 24); return `rgb(${g},${g},${g}) ${i / 11 * 100}% ${(i + 1) / 11 * 100}%`; }).join(',') + ')';
const RAINBOW = 'linear-gradient(90deg,' + Array.from({ length: 13 }, (_, i) => hue(i * 30)).join(',') + ')';

// ---------- Estilos ----------
const SK = ['con', 'tex', 'cla', 'deh', 'vib', 'sat', 'bw', 'curve', 'mix', 'grade', 'vig', 'vigF', 'grain', 'grainS'];
const cu = (m, r, g, b) => { const f = [[0, 0], [1, 1]]; return { m: m || f, r: r || f, g: g || f, b: b || f }; }, mx = (h, s, l) => ({ h: h || Array(8).fill(0), s: s || Array(8).fill(0), l: l || Array(8).fill(0) }), gr = (s, m, h, bal = 0) => ({ s: s || [0, 0, 0], m: m || [0, 0, 0], h: h || [0, 0, 0], g: [0, 0, 0], bal });
const STYLES = [
  ['Original', {}],
  ['Nítida', { con: 12, cla: 20, tex: 18, vib: 18 }],
  ['Suave', { con: -12, cla: -20, tex: -8, vib: 6, curve: cu([[0, .03], [.3, .33], [1, .98]]) }],
  ['Tierra', { con: 8, vib: 6, mix: mx([0, 0, -12, -35, 0, 0, 0, 0], [0, 10, -8, -38, -30, -18, 0, 0], [0, 4, 4, -6, 0, -8, 0, 0]), grade: gr([45, 20, 0], [60, 6, 0], [78, 26, 0]) }],
  ['Atardecer', { con: 8, vib: 22, grade: gr([310, 20, 0], [40, 8, 0], [68, 40, 0], -10) }],
  ['Invierno', { con: 10, sat: -12, cla: 8, grade: gr([245, 30, 0], [230, 8, 0], [215, 12, 0]) }],
  ['Película', { con: 4, grain: 24, mix: mx([0, 0, 0, -18, 0, -14, 0, 0], [0, 0, 0, -22, -10, -12, 0, 0]), curve: cu([[0, .055], [.25, .235], [.72, .76], [1, .965]], [[0, 0], [.5, .51], [1, 1]], null, [[0, .03], [.5, .49], [1, .97]]) }],
  ['Diapositiva', { con: 20, vib: 30, sat: 6, cla: 8, vig: -8 }],
  ['Verde oliva', { con: 6, sat: -14, grade: gr([150, 22, 0], [110, 8, 0], [85, 16, 0]), curve: cu([[0, .03], [.5, .49], [1, .98]]) }],
  ['Plata', { bw: true, con: 14, cla: 14, grain: 14 }],
  ['Carbón', { bw: true, con: 38, cla: 32, vig: -28, grain: 26, mix: mx(null, null, [0, 15, 10, 0, -20, -42, -10, 0]) }],
  ['Platino', { bw: true, con: -4, curve: cu([[0, .05], [.5, .51], [1, .97]]), grade: gr([60, 9, 0], [68, 8, 0], [80, 7, 0]) }],
  ['Niebla', { con: -20, deh: -16, vib: -14, cla: -8, grade: gr([235, 14, 0], null, [90, 6, 0]) }]
];
function styled(E, p, amt = 1) {
  const B = BASE(S.cur.img.raw), R = clone(E), mix = (b, v) => typeof b === 'number' ? b + (v - b) * amt : Array.isArray(b) ? v.map((x, i) => mix(b[i] ?? 0, x)) : v;
  for (const k of SK) {
    if (!(k in p)) { R[k] = B[k]; continue; }
    if (k === 'bw') R.bw = p.bw; else if (k === 'curve') { R.curve = {}; for (const c of 'mrgb') R.curve[c] = (p.curve[c] || B.curve[c]).map(([x, y]) => [x, clamp(x + (y - x) * amt, 0, 1)]); }
    else if (k === 'mix') { R.mix = {}; for (const c of 'hsl') R.mix[c] = p.mix[c].map(v => clamp(v * amt, -100, 100)); }
    else if (k === 'grade') { R.grade = { bal: p.grade.bal || 0 }; for (const c of 'smhg') { const [h, s, l] = p.grade[c]; R.grade[c] = [h, clamp(s * amt, 0, 100), l * amt]; } }
    else R[k] = clamp(mix(B[k], p[k]), -100, 100);
  }
  return R;
}
const styleList = () => [...STYLES.map(([n, p]) => ({ n, p })), ...S.styles];

const PANELS = {
  estilos() {
    const list = styleList(), r = row(), cur = S.E.style?.n || (S.E.style ? '' : 'Original');
    list.forEach((s, i) => { const c = el('canvas', { width: 168, height: 168 }); r.append(el('button', { class: 'sty', 'aria-pressed': s.n === cur, 'data-i': i, onclick: () => { S.E = { ...styled(S.E, s.p), style: i ? { n: s.n, a: 100 } : null }; commit(); build(); paint(); } }, c, s.n)); });
    thumbs(r, list); const act = S.E.style && list.find(s => s.n === S.E.style.n);
    return [r, act && sl({ id: 'sty', l: 'Intensidad del estilo', min: 0, max: 150, def: 100, get: () => S.E.style.a, set: a => { S.E = { ...styled(S.E, act.p, a / 100), style: { n: act.n, a } }; } }),
      wrap(btn('Copiar ajustes', () => { S.copied = clone(S.E); toast('Ajustes copiados. Abre otra foto y toca «Pegar».'); build(); }), btn('Pegar', () => { pasteTo(S); commit(); build(); paint(); }, { disabled: !S.copied }), btn('Guardar como estilo', saveStyle), act && S.styles.includes(act) && btn('Borrar este estilo', () => { S.styles = S.styles.filter(x => x !== act); store.set('styles', S.styles); S.E.style = null; build(); }), btn('Empezar de cero', () => { const o = S.E; S.E = BASE(S.cur.img.raw); S.mask = 0; S.spot = -1; heal(); commit(); build(); paint(); toast('Foto como al principio. Puedes deshacer.'); }))];
  },
  luz: () => [wrap(btn('Auto', autoLight)),
    num('exp', 'Exposición', 'más o menos luz en toda la foto', { min: -5, max: 5, step: .05, bg: WEDGE }), num('con', 'Contraste', 'separa claros y oscuros'),
    num('hi', 'Luces', 'recupera cielos y blancos'), num('sh', 'Sombras', 'aclara solo lo oscuro'), num('wh', 'Blancos', 'lo más claro'), num('bl', 'Negros', 'lo más oscuro'),
    num('tex', 'Textura', 'detalle fino: piel, hojas, tela'), num('cla', 'Claridad', 'relieve y volumen'), num('deh', 'Quitar neblina', 'limpia la bruma')],
  color() {
    const w = S.cur.img.wb, raw = S.cur.img.raw, set = (T, t) => { S.E.temp = T; S.E.tint = t; commit(); build(); paint(); }, is = (T, t) => S.E.temp === T && S.E.tint === t;
    const P = raw ? [['Día', 5500, 10], ['Nublado', 6500, 10], ['Sombra', 7500, 10], ['Bombilla', 2850, 0], ['Fluorescente', 3800, 21]] : [], M = 1e6;
    return [row(btn(raw ? 'Cámara' : 'Original', () => set(null, null), { 'aria-pressed': is(null, null) }), btn('Cuentagotas', () => { S.pick = S.pick === 'wb' ? null : 'wb'; build(); if (S.pick) toast('Toca en la foto algo que debería ser gris o blanco.'); }, { 'aria-pressed': S.pick === 'wb' }), btn('Auto', autoWB), P.map(([n, T, t]) => btn(n, () => set(T, t), { 'aria-pressed': is(T, t) }))),
      sl({ id: 'temp', l: 'Temperatura', h: 'azul a cálido', min: 2000, max: 25000, step: 10, def: () => w[0], get: () => S.E.temp ?? w[0], set: v => { S.E.temp = v; S.E.tint ??= w[1]; }, to: v => (M / 2000 - M / v) / (M / 2000 - M / 25000), from: t => M / (M / 2000 - t * (M / 2000 - M / 25000)), fmt: v => Math.round(v / 10) * 10 + ' K', bg: grad('#3f74e0', '#9db7e6', '#e9e2d6', '#f2bf62', '#ee9422'), reset: () => { S.E.temp = null; if (S.E.tint === w[1]) S.E.tint = null; } }),
      sl({ id: 'tint', l: 'Matiz', h: 'verde a magenta', min: -150, max: 150, def: () => Math.round(w[1]), get: () => S.E.tint ?? w[1], set: v => { S.E.tint = v; S.E.temp ??= w[0]; }, bg: grad('#3fa84a', '#cfcfcf', '#c449b6') }),
      num('vib', 'Viveza', 'refuerza los colores apagados', { bg: grad('#8a8a8a', '#8f8a80', '#c2783a', '#d8541e') }), num('sat', 'Saturación', 'todos los colores por igual', { bg: grad('#8a8a8a', hue(20, .6, .06), hue(20, .6, .2)) }),
      wrap(btn('Blanco y negro', () => { S.E.bw = !S.E.bw; commit(); build(); paint(); }, { 'aria-pressed': S.E.bw }), S.E.bw && note('En «Mezcla» decides lo claro u oscuro que queda cada color.'))];
  },
  mezcla() {
    const N = ['Rojo', 'Naranja', 'Amarillo', 'Verde', 'Turquesa', 'Azul', 'Morado', 'Magenta'], k = S.mixBand, h = HUES, pv = h[(k + 7) % 8] - (k ? 0 : 360), nx = h[(k + 1) % 8] + (k === 7 ? 360 : 0), g = c => ({ get: () => S.E.mix[c][k], set: v => S.E.mix[c][k] = v });
    return [el('div', { class: 'sw' }, N.map((n, i) => el('button', { 'aria-label': n, 'aria-pressed': i === k, class: 'hsl'.split('').some(c => S.E.mix[c][i]) ? 'mod' : '', style: `background:${hue(h[i], i === 2 ? .85 : .66, .17)}`, onclick: () => { S.mixBand = i; build(); } }))),
      !S.E.bw && sl({ id: 'mh', l: 'Tono del ' + N[k].toLowerCase(), h: 'hacia el color vecino', bg: grad(hue(pv), hue(h[k]), hue(nx)), ...g('h') }), !S.E.bw && sl({ id: 'ms', l: 'Saturación', h: 'más o menos intenso', bg: grad('#8c8c8c', hue(h[k], .66, .2)), ...g('s') }), sl({ id: 'ml', l: 'Luminosidad', h: 'más claro u oscuro', bg: grad('#111', hue(h[k], .6, .15), hue(h[k], .93, .05)), ...g('l') })];
  },
  curva: () => [curveUI()],
  virado() {
    const k = S.tone, g = S.E.grade, a = g[k], s = (i, x) => ({ get: () => S.E.grade[k][i], set: v => S.E.grade[k][i] = v, ...x });
    return [wrap([['s', 'Sombras'], ['m', 'Medios'], ['h', 'Luces'], ['g', 'Todo']].map(([c, n]) => btn(n, () => { S.tone = c; build(); }, { 'aria-pressed': c === k }))),
      sl({ id: 'gh', l: 'Color del tinte', min: 0, max: 360, bg: RAINBOW, fmt: v => Math.round(v) + '°', ...s(0), set: v => { S.E.grade[k][0] = v; if (!S.E.grade[k][1]) S.E.grade[k][1] = 20; panel.querySelector('#s-gs')?.up(); } }), sl({ id: 'gs', l: 'Cantidad', min: 0, bg: grad('#8c8c8c', hue(a[0], .65, .18)), ...s(1) }), sl({ id: 'gl', l: 'Luminosidad', ...s(2) }),
      sl({ id: 'gb', l: 'Equilibrio', h: 'sombras o luces', get: () => S.E.grade.bal, set: v => S.E.grade.bal = v })];
  },
  detalle: () => [S.z <= 1 && note('Toca 100 % arriba para juzgar el enfoque y el ruido a tamaño real.'), num('shp', 'Enfoque', 'nitidez de los bordes', { min: 0, max: 150 }), num('shpR', 'Radio', 'grosor del borde', { min: .5, max: 3, step: .1, fmt: v => v.toFixed(1).replace('.', ',') }), num('shpM', 'Proteger lo liso', 'no enfoca cielos ni piel', { min: 0 }), num('nrL', 'Ruido', 'quita el grano digital', { min: 0 }), num('nrC', 'Ruido de color', 'quita las motas de colores', { min: 0 })],
  zonas: maskUI,
  retoque() {
    const s = S.E.spots[S.spot], cur = s || S.heal;
    return [note(S.E.spots.length ? 'Arrastra los círculos: el continuo marca lo que tapas; el discontinuo, de dónde se copia.' : 'Toca una mancha, un cable o un grano para borrarlo.'),
      wrap([['corregir', 'Corregir'], ['clonar', 'Clonar']].map(([m, n]) => btn(n, () => { S.heal.mode = m; if (s) { s.mode = m; heal(); commit(); } build(); paint(); }, { 'aria-pressed': (s?.mode || S.heal.mode) === m })), s && btn('Otra fuente', () => { const a = Math.random() * 6.28, d = s.r * 3, A = asp(); s.sx = clamp(s.x + Math.cos(a) * d / A[0], .01, .99); s.sy = clamp(s.y + Math.sin(a) * d / A[1], .01, .99); heal(); commit(); paint(); }), s && btn('Quitar', () => { S.E.spots.splice(S.spot, 1); S.spot = -1; heal(); commit(); build(); paint(); })),
      sl({ id: 'hr', l: 'Tamaño', min: .3, max: 15, step: .1, def: 2.5, fmt: v => v.toFixed(1).replace('.', ','), get: () => s ? s.r * 100 : S.heal.r, set: v => { S.heal.r = v; if (s) { s.r = v / 100; heal(); } } }), s && sl({ id: 'hf', l: 'Borde suave', min: 2, max: 100, def: 35, get: () => s.f * 100, set: v => { s.f = v / 100; heal(); } })];
  },
  encuadre() {
    const g = S.E.geo, R = [['libre', 'Libre'], ['orig', 'Original'], ['1', '1:1'], ['0.8', '4:5'], ['1.25', '5:4'], ['0.6666667', '2:3'], ['1.5', '3:2'], ['0.5625', '9:16'], ['1.7777778', '16:9']], gv = (k, x) => ({ get: () => S.E.geo[k], set: v => S.E.geo[k] = v, ...x });
    return [row(R.map(([v, n]) => btn(n, () => { g.asp = v; fitCrop(); commit(); build(); paint(); }, { 'aria-pressed': g.asp === v }))), row(btn('Girar', () => { turn(); commit(); paint(); }), btn('Espejo', () => { (g.rot % 2 ? g.fx = !g.fx : g.fx = !g.fx); g.crop[0] = 1 - g.crop[0] - g.crop[2]; commit(); paint(); }), btn('Voltear', () => { g.fy = !g.fy; g.crop[1] = 1 - g.crop[1] - g.crop[3]; commit(); paint(); }), btn('Quitar recorte', () => { S.E.geo = BASE().geo; commit(); build(); paint(); })),
      sl({ id: 'ang', l: 'Enderezar', h: 'nivela el horizonte', min: -45, max: 45, step: .1, fmt: v => es(v, 1) + '°', ...gv('ang') }), sl({ id: 'pv', l: 'Perspectiva vertical', h: 'edificios que se caen', ...gv('pv') }), sl({ id: 'ph', l: 'Perspectiva horizontal', h: 'fachadas de lado', ...gv('ph') })];
  },
  lente: () => [num('dist', 'Distorsión', 'líneas curvas en los bordes'), num('lensV', 'Esquinas oscuras', 'compensa el objetivo'), num('caR', 'Borde rojo / cian', 'halos de color'), num('caB', 'Borde azul / amarillo', 'halos de color'), note('Las correcciones son manuales: esta app no lleva un catálogo de objetivos.')],
  efectos: () => [num('vig', 'Viñeta', 'oscurece o aclara el borde'), num('vigF', 'Suavidad de la viñeta', '', { min: 0 }), num('grain', 'Grano', 'textura de película', { min: 0 }), num('grainS', 'Tamaño del grano', '', { min: 0 })]
};
const TABS = [['estilos', 'Estilos'], ['luz', 'Luz'], ['color', 'Color'], ['curva', 'Curva'], ['mezcla', 'Mezcla'], ['virado', 'Virado'], ['detalle', 'Detalle'], ['zonas', 'Zonas'], ['retoque', 'Retoque'], ['encuadre', 'Encuadre'], ['lente', 'Lente'], ['efectos', 'Efectos']];
$('#tabs').append(...TABS.map(([k, n]) => el('button', { role: 'tab', 'data-t': k, 'aria-selected': false, onclick: () => go(k) }, n)));
function go(k) { const c = S.tab !== k; if (c && (k === 'encuadre' || S.tab === 'encuadre')) { S.z = 1; S.px = S.py = 0; one(); } S.tab = k; S.pick = null; build(); if (c) panel.scrollTop = 0; paint(); $(`#tabs [data-t=${k}]`).scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }
function build() { if (!S.cur?.img) return; for (const b of $('#tabs').children) b.setAttribute('aria-selected', b.dataset.t === S.tab); const t = panel.scrollTop, x = panel.querySelector('.row')?.scrollLeft; panel.replaceChildren(...PANELS[S.tab]().flat().filter(Boolean)); panel.scrollTop = t; const r = panel.querySelector('.row'); if (r && x && panel.dataset.t === S.tab) r.scrollLeft = x; panel.dataset.t = S.tab; marks(); }
async function thumbs(r, list) { const id = S.cur.id; for (let i = 0; i < list.length; i++) { await new Promise(requestAnimationFrame); if (!r.isConnected || S.cur?.id !== id) return; const s = eng.small({ ...styled(S.E, list[i].p), masks: [] }, 168, {}); if (!s) return; const c = r.children[i].firstElementChild, t = document.createElement('canvas'); t.width = s.w; t.height = s.h; t.getContext('2d').putImageData(new ImageData(s.d, s.w, s.h), 0, 0); const k = 168 / Math.min(s.w, s.h); c.getContext('2d').drawImage(t, (168 - s.w * k) / 2, (168 - s.h * k) / 2, s.w * k, s.h * k); } }
function pasteTo(o) { const c = S.copied, k = o.E, raw = (o.img || S.cur.img).raw; o.E = { ...clone(c), geo: k.geo, spots: k.spots, masks: [...k.masks, ...c.masks.filter(m => m.type !== 'pincel' && m.type !== 'color')].slice(0, 8) }; if (!raw) { o.E.temp = k.temp; o.E.tint = k.tint; } }

// ---------- Automáticos ----------
function autoLight() {
  const E = { ...S.E, exp: 0, con: 0, hi: 0, sh: 0, wh: 0, bl: 0, grain: 0, vig: 0 }, L = () => { const s = eng.small(E, 180), a = []; for (let i = 0; i < s.d.length; i += 4) a.push((s.d[i] * .2126 + s.d[i + 1] * .7152 + s.d[i + 2] * .0722) / 255); return a.sort((x, y) => x - y); }, q = (a, p) => a[Math.floor(p * (a.length - 1))];
  let a = L();
  for (let i = 0; i < 3; i++) { const m = (q(a, .5) + a.reduce((x, y) => x + y, 0) / a.length) / 2; const d = Math.log2(dec(.44) / Math.max(.002, dec(m))); E.exp = clamp(E.exp + d * (d < 0 ? .16 : .42), -.8, 1.5); a = L(); }
  E.hi = -Math.round(clamp((q(a, .97) - .8) * 320, 0, 70)); E.sh = Math.round(clamp((.24 - q(a, .15)) * 210, 0, 45)); E.bl = -Math.round(clamp((q(a, .01) - .03) * 200, 0, 30)); E.con = Math.round(clamp((.55 - (q(a, .9) - q(a, .1))) * 50, 0, 18)); a = L(); E.wh = Math.round(clamp((.93 - q(a, .995)) * 110, 0, 40));
  for (const k of ['exp', 'con', 'hi', 'sh', 'wh', 'bl']) S.E[k] = k === 'exp' ? Math.round(E[k] * 20) / 20 : E[k]; commit(); build(); paint();
}
function autoWB() {
  const im = S.cur.img, d = im.small, [T0, t0] = im.wb, ev = 2 ** im.look.ev; let g = [1, 1, 1];
  for (let it = 0; it < 6; it++) { const s = [0, 0, 0]; let n = 0; for (let i = 0; i < d.length; i += 21) { const r = [d[i] / 65535 * ev, d[i + 1] / 65535 * ev, d[i + 2] / 65535 * ev], Y = r[0] * LUMA[0] + r[1] * LUMA[1] + r[2] * LUMA[2]; if (Y < .01 || Math.max(...r) > .95) continue; const o = oklab(...mulv(SRGB_FROM_2020, [r[0] / g[0], r[1] / g[1], r[2] / g[2]])), C = Math.hypot(o[1], o[2]) / Math.max(.2, o[0]), w = Math.exp(-((C / .09) ** 2)) / Y; for (let c = 0; c < 3; c++) s[c] += r[c] * w; n += w * Y; } if (n < 5) return toast('No encuentro grises suficientes: usa el cuentagotas.'); const Y = s[0] * LUMA[0] + s[1] * LUMA[1] + s[2] * LUMA[2]; g = s.map(v => v / Y); }
  const [T, t] = wbFromPixel(g, T0, t0);
  // parte de lo que midió la cámara y corrige con prudencia: un mar o un jardín no son un error de color
  const mr = clamp((1e6 / T - 1e6 / T0) * .7, -28, 28), dt = clamp((t - t0) * .7, -12, 12); S.E.temp = clamp(Math.round(1e6 / (1e6 / T0 + mr) / 10) * 10, 2000, 25000); S.E.tint = Math.round(t0 + dt); commit(); build(); paint();
}
function sample(sx, sy, R = 3) { const im = S.cur.img, x = Math.round(sx * im.w), y = Math.round(sy * im.h), s = [0, 0, 0]; let n = 0; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const p = (clamp(y + j, 0, im.h - 1) * im.w + clamp(x + i, 0, im.w - 1)) * 3; for (let c = 0; c < 3; c++) s[c] += im.data[p + c] / 65535; n++; } return s.map(v => v / n); }

// ---------- Curva ----------
function curveUI() {
  const C = [['m', 'Todo', 'var(--ink)'], ['r', 'Rojo', '#d8403a'], ['g', 'Verde', '#2f9e44'], ['b', 'Azul', '#3d6fe0']], k = S.chan, col = C.find(c => c[0] === k)[2], svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = 'curve'; svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Curva de tonos: toca para añadir puntos y arrástralos');
  let drag = -1, last = 0, moved = false; const M = 10, W = () => (svg.clientWidth || 280) - M * 2, H = () => (svg.clientHeight || 204) - M * 2, pts = () => S.E.curve[k];
  const dr = () => { const w = W(), h = H(), X = x => M + x * w, Y = y => M + (1 - y) * h, L = curveLut(pts(), 65); let g = ''; for (const t of [.25, .5, .75]) g += `<path d="M${X(t)} ${M}v${h}M${M} ${Y(t)}h${w}" stroke="var(--line)"/>`;
    if (S.H) { const s = k === 'm' ? S.H[1].map((v, i) => (v + S.H[0][i] + S.H[2][i]) / 3) : S.H['rgb'.indexOf(k)], m = [...s].sort((a, b) => a - b)[124] || 1; g += `<path fill="var(--line)" opacity=".55" d="M${X(0)} ${Y(0)}` + [...s].map((v, i) => `L${X(i / 127).toFixed(1)} ${Y(Math.min(1, v / m * .8)).toFixed(1)}`).join('') + `L${X(1)} ${Y(0)}Z"/>`; }
    svg.innerHTML = g + `<path d="M${X(0)} ${Y(0)}L${X(1)} ${Y(1)}" stroke="var(--dim)" stroke-dasharray="3 5" fill="none"/><path fill="none" stroke="${col}" stroke-width="2.5" d="M${[...L].map((v, i) => X(i / 64).toFixed(1) + ' ' + Y(v).toFixed(1)).join('L')}"/>` + pts().map((p, i) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="${i === drag ? 11 : 7}" fill="var(--red)" stroke="var(--pan)" stroke-width="2"/>`).join(''); };
  const at = e => { const b = svg.getBoundingClientRect(); return [clamp((e.clientX - b.left - M) / W(), 0, 1), clamp(1 - (e.clientY - b.top - M) / H(), 0, 1), e.clientX - b.left, e.clientY - b.top]; };
  svg.onpointerdown = e => { svg.setPointerCapture(e.pointerId); const [x, y, sx, sy] = at(e), P = pts(); moved = false; let b = -1, bd = 26; P.forEach((p, i) => { const d = Math.hypot(M + p[0] * W() - sx, M + (1 - p[1]) * H() - sy); if (d < bd) { bd = d; b = i; } });
    if (b >= 0 && e.timeStamp - last < 320 && b > 0 && b < P.length - 1) { P.splice(b, 1); last = 0; drag = -1; dr(); paint(); commit(); return; } last = e.timeStamp;
    if (b < 0) { if (P.length > 11) return; const i = P.findIndex(p => p[0] > x); if (i < 1) return; P.splice(i, 0, [x, y]); b = i; moved = true; } drag = b; S.live = true; dr(); paint(); };
  svg.onpointermove = e => { if (drag < 0) return; const [x, y] = at(e), P = pts(), n = P.length - 1; moved = true; P[drag] = [drag === 0 ? Math.min(x, P[1][0] - .02) : drag === n ? Math.max(x, P[n - 1][0] + .02) : clamp(x, P[drag - 1][0] + .02, P[drag + 1][0] - .02), y]; dr(); paint(); };
  svg.onpointerup = svg.onpointercancel = () => { if (drag < 0) return; drag = -1; S.live = false; dr(); if (moved) commit(); paint(); };
  requestAnimationFrame(dr);
  return el('div', { class: 'cv' }, el('div', {}, C.map(([c, n]) => btn(n, () => { S.chan = c; build(); }, { 'aria-pressed': c === k })), btn('Quitar', () => { S.E.curve[k] = [[0, 0], [1, 1]]; commit(); build(); paint(); })), svg);
}

// ---------- Zonas ----------
const MN = { lineal: 'Degradado', radial: 'Círculo', pincel: 'Pincel', color: 'Un color', luz: 'Claros u oscuros' };
function maskUI() {
  const ms = S.E.masks, m = ms[S.mask];
  const add = t => { if (ms.length > 7) return toast('Máximo ocho zonas por foto.'); const b = { id: Date.now(), type: t, a: {}, op: 100 }; if (t === 'lineal') { const r = rect(), p = r.G.toSrc(.5, .22), q = r.G.toSrc(.5, .6); Object.assign(b, { x0: p[0], y0: p[1], x1: q[0], y1: q[1] }); } if (t === 'radial') { const p = rect().G.toSrc(.5, .5), k = .2 / rect().G.z; Object.assign(b, { x: p[0], y: p[1], rx: k, ry: k, f: 60, rot: 0 }); } if (t === 'pincel') Object.assign(b, { strokes: [], edge: true }); if (t === 'color') { Object.assign(b, { lab: [.5, 9, 9], tol: 25 }); S.pick = 'mask'; toast('Toca en la foto el color que quieres cambiar.'); } if (t === 'luz') Object.assign(b, { lo: 60, hi: 100, soft: 30 }); ms.push(b); S.mask = ms.length - 1; S.showMask = true; S.adding = false; commit(); build(); paint(); if (t === 'pincel') toast('Pinta con un dedo. Con dos dedos mueves y amplías.'); };
  if (!ms.length || S.adding) return [note('Cambia solo una parte de la foto. Elige cómo marcarla:'), wrap(Object.entries(MN).map(([t, n]) => btn(n, () => add(t))), S.adding && btn('Cancelar', () => { S.adding = false; build(); }))];
  const a = (k, l, h, x = {}) => sl({ id: 'm-' + k, l, h, get: () => m.a[k] || 0, set: v => { m.a[k] = v; if (S.showMask) { S.showMask = false; panel.querySelector('#showm')?.setAttribute('aria-pressed', false); } }, ...x }), p = (k, l, h, x = {}) => sl({ id: 'm-' + k, l, h, min: 0, get: () => m[k], set: v => m[k] = v, ...x });
  const B = S.brush, b = (k, l, h, x = {}) => sl({ id: 'b-' + k, l, h, min: 1, max: 100, get: () => B[k], set: v => B[k] = v, ...x });
  return [row(ms.map((q, i) => btn(MN[q.type] + (ms.filter(z => z.type === q.type).length > 1 ? ' ' + (ms.slice(0, i + 1).filter(z => z.type === q.type).length) : ''), () => { S.mask = i; S.pick = null; build(); paint(); }, { 'aria-pressed': i === S.mask })), btn('Añadir', () => { S.adding = true; build(); })),
    row(btn('Ver zona', () => { S.showMask = !S.showMask; build(); paint(); }, { id: 'showm', 'aria-pressed': !!S.showMask }), m.type === 'pincel' && btn('Borrar trazo', () => { B.erase = !B.erase; build(); }, { 'aria-pressed': B.erase }), m.type === 'pincel' && btn('Ceñir a bordes', () => { m.edge = !m.edge; commit(); build(); paint(); }, { 'aria-pressed': !!m.edge }), m.type === 'color' && btn('Elegir color', () => { S.pick = S.pick ? null : 'mask'; build(); }, { 'aria-pressed': S.pick === 'mask' }), btn('Invertir', () => { m.inv = !m.inv; commit(); build(); paint(); }, { 'aria-pressed': !!m.inv }), m.type !== 'luz' && btn('Limitar por luz', () => { m.rng = !m.rng; m.lo ??= 0; m.hi ??= 100; m.soft ??= 20; commit(); build(); paint(); }, { 'aria-pressed': !!m.rng }), btn(m.on === false ? 'Activar' : 'Desactivar', () => { m.on = m.on === false; commit(); build(); paint(); }), btn('Eliminar', () => { ms.splice(S.mask, 1); S.mask = Math.max(0, S.mask - 1); commit(); build(); paint(); })),
    m.type === 'pincel' && [b('r', 'Tamaño del pincel', '', { def: 12 }), b('hard', 'Dureza', 'borde marcado o suave', { def: 30 }), b('flow', 'Fuerza', 'cuánto cubre cada pasada', { def: 60 })],
    m.type === 'radial' && p('f', 'Borde suave', 'transición', { def: 60 }), m.type === 'color' && p('tol', 'Parecido', 'cuántos tonos entran', { def: 25, min: 1 }), (m.type === 'luz' || m.rng) && [p('lo', 'Desde', 'del negro…', { def: m.type === 'luz' ? 60 : 0, bg: grad('#000', '#fff') }), p('hi', 'Hasta', '…al blanco', { def: 100, bg: grad('#000', '#fff') }), p('soft', 'Transición', '', { def: m.type === 'luz' ? 30 : 20 })],
    a('exp', 'Exposición', 'luz de la zona', { min: -4, max: 4, step: .05, bg: WEDGE }), a('con', 'Contraste'), a('hi', 'Luces'), a('sh', 'Sombras'), a('temp', 'Temperatura', 'frío a cálido', { bg: grad('#3f74e0', '#d8d8d8', '#ee9422') }), a('tint', 'Matiz', 'verde a magenta', { bg: grad('#3fa84a', '#d0d0d0', '#c449b6') }), a('sat', 'Saturación'), a('tex', 'Textura'), a('cla', 'Claridad'), a('deh', 'Quitar neblina'), p('op', 'Fuerza de la zona', '', { def: 100 })];
}

// ---------- Retoque ----------
let patches = [];
function heal() { if (!S.cur?.img) return; const i = S.cur.img, n = S.E.spots.map(s => patch(i.data, i.w, i.h, s)); if (n.length || patches.length) eng.reheal(n, patches); patches = n; if (tile) tile.k = ''; }

// ---------- Encuadre ----------
function frameAsp() { const i = S.cur.img, g = S.E.geo; return g.rot % 2 ? i.h / i.w : i.w / i.h; }
const wantAsp = () => { const a = S.E.geo.asp; return a === 'libre' ? 0 : a === 'orig' ? frameAsp() : +a; };
function fitCrop() { const g = S.E.geo, a = wantAsp(); if (!a) return; const k = a / frameAsp(), c = g.crop, cx = c[0] + c[2] / 2, cy = c[1] + c[3] / 2; let w = Math.min(1, k), h = w / k; const s = Math.min(1, Math.max(c[2] / w, c[3] / h)); w *= s; h *= s; g.crop = [clamp(cx - w / 2, 0, 1 - w), clamp(cy - h / 2, 0, 1 - h), w, h]; }
function turn() { const g = S.E.geo, [x, y, w, h] = g.crop; g.rot = (g.rot + 1) % 4; g.crop = [1 - y - h, x, h, w]; [g.fx, g.fy] = [g.fy, g.fx]; if (+g.asp) { const i = { '0.8': '1.25', '1.25': '0.8', '0.6666667': '1.5', '1.5': '0.6666667', '0.5625': '1.7777778', '1.7777778': '0.5625' }[g.asp]; if (i) g.asp = i; build(); } }

// ---------- Dedos sobre la foto ----------
const F = new Map(); let g0 = null, act = null, lastTap = 0, hold, moved = 0;
const pos = e => { const b = stage.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
const near = (p, q, d = 26) => Math.hypot(p[0] - q[0], p[1] - q[1]) < d;
function grab(p) { // ¿qué hay debajo del dedo?
  const r = rect(), A = asp();
  if (S.tab === 'encuadre') { const c = S.E.geo.crop, x = r.x + c[0] * r.w, y = r.y + c[1] * r.h, X = x + c[2] * r.w, Y = y + c[3] * r.h, l = Math.abs(p[0] - x) < 28, R = Math.abs(p[0] - X) < 28, t = Math.abs(p[1] - y) < 28, b = Math.abs(p[1] - Y) < 28, inx = p[0] > x - 28 && p[0] < X + 28, iny = p[1] > y - 28 && p[1] < Y + 28; if (!inx || !iny) return null; return { k: 'crop', c: [...c], p, e: [l && !(R && p[0] > (x + X) / 2) ? -1 : R ? 1 : 0, t && !(b && p[1] > (y + Y) / 2) ? -1 : b ? 1 : 0] }; }
  const m = S.tab === 'zonas' && !S.adding && S.E.masks[S.mask];
  if (m?.type === 'pincel') return { k: 'paint' };
  if (m?.type === 'lineal') { for (const [k, q] of [['a', [m.x0, m.y0]], ['b', [m.x1, m.y1]], ['mid', [(m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2]]]) if (near(p, toScr(...q, r), 30)) return { k: 'lin', w: k, m, o: clone(m), s: toSrc(...p, r) }; }
  if (m?.type === 'radial') { for (const [k, q] of [['rx', radPt(m, 1, 0, A)], ['ry', radPt(m, 0, 1, A)], ['c', [m.x, m.y]]]) if (near(p, toScr(...q, r), 30)) return { k: 'rad', w: k, m, o: clone(m), s: toSrc(...p, r) }; }
  if (S.tab === 'retoque') { const sp = S.E.spots, s = sp[S.spot], R = q => Math.max(20, q.r * scrPerLong(r)); if (s && near(p, toScr(s.sx, s.sy, r), R(s))) return { k: 'spot', w: 's', s, o: clone(s), p0: toSrc(...p, r) }; for (let i = sp.length - 1; i >= 0; i--) if (near(p, toScr(sp[i].x, sp[i].y, r), R(sp[i]))) { const ch = S.spot !== i; S.spot = i; if (ch) build(); return { k: 'spot', w: 'd', s: sp[i], o: clone(sp[i]), p0: toSrc(...p, r) }; } }
  return null;
}
stage.addEventListener('pointerdown', e => {
  if (e.target.closest('#hist') || !S.cur?.img) return; stage.setPointerCapture(e.pointerId); const p = pos(e); F.set(e.pointerId, p); moved = 0; clearTimeout(hold);
  if (F.size === 2) { if (act?.k === 'paint' && act.st) { act.m.strokes.pop(); act.m.live = false; } endCmp(); act = null; const [a, b] = [...F.values()]; g0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], z: S.z, px: S.px, py: S.py }; return; }
  if (F.size > 2) return; act = S.pick ? { k: 'pick' } : grab(p) || { k: 'pan', px: S.px, py: S.py }; act.p = p;
  if (act.k === 'paint') { const m = S.E.masks[S.mask], s = toSrc(...p); act.m = m; act.st = { r: S.brush.r / 200 , hard: S.brush.hard / 100, flow: Math.max(.03, S.brush.flow / 100), erase: S.brush.erase, p: s.map(v => +v.toFixed(5)) }; m.strokes.push(act.st); m.live = true; S.live = true; S.finger = p; S.showMask = true; paint(); }
  if (act.k === 'pan') hold = setTimeout(() => { if (moved < 8 && F.size === 1) { S.cmp = true; act.cmp = true; $('#big').textContent = 'Original'; $('#big').hidden = false; paint(); } }, 380);
});
stage.addEventListener('pointermove', e => {
  if (!F.has(e.pointerId)) return; const p = pos(e), o = F.get(e.pointerId); moved += Math.hypot(p[0] - o[0], p[1] - o[1]); F.set(e.pointerId, p);
  if (F.size === 2 && g0) { const [a, b] = [...F.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], z = S.tab === 'encuadre' ? 1 : clamp(g0.z * d / g0.d, 1, 16), w = stage.clientWidth / 2, h = stage.clientHeight / 2, k = z / g0.z; S.z = z < 1.04 ? 1 : z; S.px = c[0] - w - (g0.c[0] - w - g0.px) * k; S.py = c[1] - h - (g0.c[1] - h - g0.py) * k; one(); return paint(); }
  if (!act) return; const r = rect(), dx = p[0] - act.p[0], dy = p[1] - act.p[1];
  if (act.k === 'pan' && !act.cmp) { if (moved > 8) clearTimeout(hold); S.px = act.px + dx; S.py = act.py + dy; if (S.z > 1) paint(); }
  else if (act.k === 'paint') { const s = toSrc(...p, r), q = act.st.p, n = q.length; S.finger = p; if (Math.hypot((s[0] - q[n - 2]) , (s[1] - q[n - 1])) > act.st.r * .12) q.push(+s[0].toFixed(5), +s[1].toFixed(5)); paint(); }
  else if (act.k === 'lin' || act.k === 'rad') { const s = toSrc(...p, r), u = s[0] - act.s[0], v = s[1] - act.s[1], m = act.m, q = act.o, A = asp(); S.live = true;
    if (act.k === 'lin') { if (act.w !== 'b') { m.x0 = q.x0 + u; m.y0 = q.y0 + v; } if (act.w !== 'a') { m.x1 = q.x1 + u; m.y1 = q.y1 + v; } }
    else if (act.w === 'c') { m.x = q.x + u; m.y = q.y + v; } else { const X = (s[0] - m.x) * A[0], Y = (s[1] - m.y) * A[1], d = Math.max(.01, Math.hypot(X, Y)); if (act.w === 'rx') { m.rx = d; m.rot = Math.atan2(Y, X); } else { m.ry = d; m.rot = Math.atan2(Y, X) - Math.PI / 2; } } paint(); }
  else if (act.k === 'spot') { const s = toSrc(...p, r), u = s[0] - act.p0[0], v = s[1] - act.p0[1]; if (act.w === 'd') { act.s.x = clamp(act.o.x + u, 0, 1); act.s.y = clamp(act.o.y + v, 0, 1); } act.s.sx = clamp(act.o.sx + u, 0, 1); act.s.sy = clamp(act.o.sy + v, 0, 1); heal(); paint(); }
  else if (act.k === 'crop') { const c = act.c, [ex, ey] = act.e, u = dx / r.w, v = dy / r.h; let [x, y, w, h] = c; S.live = true;
    if (!ex && !ey) { x = clamp(x + u, 0, 1 - w); y = clamp(y + v, 0, 1 - h); } else { let x1 = x + w, y1 = y + h; if (ex < 0) x = clamp(x + u, 0, x1 - .05); if (ex > 0) x1 = clamp(x1 + u, x + .05, 1); if (ey < 0) y = clamp(y + v, 0, y1 - .05); if (ey > 0) y1 = clamp(y1 + v, y + .05, 1); w = x1 - x; h = y1 - y; const a = wantAsp();
      if (a) { const k = a / frameAsp(); if (!ey) { h = w / k; } else if (!ex) { w = h * k; } else if (w / h > k) w = h * k; else h = w / k; const ax = ex < 0 ? c[0] + c[2] : ex > 0 ? c[0] : c[0] + c[2] / 2, ay = ey < 0 ? c[1] + c[3] : ey > 0 ? c[1] : c[1] + c[3] / 2, mw = ex < 0 ? ax : ex > 0 ? 1 - ax : 2 * Math.min(ax, 1 - ax), mh = ey < 0 ? ay : ey > 0 ? 1 - ay : 2 * Math.min(ay, 1 - ay), s = Math.min(1, mw / w, mh / h); w *= s; h *= s; x = ex < 0 ? ax - w : ex > 0 ? ax : ax - w / 2; y = ey < 0 ? ay - h : ey > 0 ? ay : ay - h / 2; } }
    S.E.geo.crop = [x, y, w, h]; paint(); }
});
const endCmp = () => { if (S.cmp) { S.cmp = false; $('#big').hidden = true; paint(); } };
const up = e => {
  if (!F.delete(e.pointerId)) return; clearTimeout(hold); const a = act, p = pos(e); S.live = false; S.finger = null; if (F.size) { act = null; return; } g0 = null; act = null; if (!a) return paint();
  if (a.cmp) return endCmp();
  if (a.k === 'paint') { a.m.live = false; commit(); return paint(); }
  if (['lin', 'rad', 'crop', 'spot'].includes(a.k)) { if (a.k === 'spot' && moved < 6) { build(); } commit(); return paint(); }
  if (moved > 10 || e.type === 'pointercancel') return paint();
  const r = rect(), s = toSrc(...p, r), inside = s.every(v => v > 0 && v < 1);
  if (a.k === 'pick' && inside) { if (S.pick === 'wb') { const im = S.cur.img, [T, t] = wbFromPixel(sample(...s), ...im.wb); S.E.temp = clamp(Math.round(T / 10) * 10, 2000, 25000); S.E.tint = Math.round(t); } else { const m = S.E.masks[S.mask], ev = 2 ** S.cur.img.look.ev; m.lab = oklab(...mulv(SRGB_FROM_2020, sample(...s)).map(v => Math.max(0, v * ev))); m.px = s; S.showMask = true; } S.pick = null; commit(); build(); return paint(); }
  if (S.tab === 'retoque' && inside) { if (S.E.spots.length > 99) return toast('Máximo cien retoques por foto.'); const im = S.cur.img, n = { x: s[0], y: s[1], r: S.heal.r / 100, f: .35, mode: S.heal.mode }; Object.assign(n, bestSource(im.data, im.w, im.h, n)); S.E.spots.push({ x: n.x, y: n.y, r: n.r, f: n.f, mode: n.mode, sx: n.sx, sy: n.sy }); S.spot = S.E.spots.length - 1; heal(); commit(); build(); return paint(); }
  if (e.timeStamp - lastTap < 320 && S.tab !== 'encuadre') { lastTap = 0; if (S.z > 1) zoom(1); else zoom(3, p); } else lastTap = e.timeStamp;
};
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
stage.addEventListener('wheel', e => { if (!S.cur?.img || S.tab === 'encuadre') return; e.preventDefault(); zoom(clamp(S.z * Math.exp(-e.deltaY * .0016), 1, 16), pos(e)); }, { passive: false });
function zoom(z, p = [stage.clientWidth / 2, stage.clientHeight / 2]) { const w = stage.clientWidth / 2, h = stage.clientHeight / 2, k = z / S.z; S.px = p[0] - w - (p[0] - w - S.px) * k; S.py = p[1] - h - (p[1] - h - S.py) * k; S.z = z; one(); paint(); }
const fullZ = () => { const z = S.z; S.z = 1; const r = rect(); S.z = z; return r.G.w * S.cur.img.full[0] / S.cur.img.w / (r.w * dpr()); };
const one = () => $('#one').setAttribute('aria-pressed', S.z > 1.01);

// ---------- Barra superior ----------
$('#undo').onclick = () => travel(S.past); $('#redo').onclick = () => travel(S.fut);
const cmp = $('#cmp'); cmp.onpointerdown = e => { cmp.setPointerCapture(e.pointerId); S.cmp = true; $('#big').textContent = 'Original'; $('#big').hidden = false; paint(); }; cmp.onpointerup = cmp.onpointercancel = endCmp; cmp.oncontextmenu = e => e.preventDefault();
cmp.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); S.cmp = !S.cmp; paint(); } };
$('#one').onclick = async () => {
  if (S.tab === 'encuadre') go('detalle'); if (S.z > 1.01) { zoom(1); if (S.tab === 'detalle') build(); return; }
  zoom(Math.max(1.5, fullZ())); if (S.tab === 'detalle') build(); const c = S.cur; if (c.full || !c.img.raw && c.img.w >= c.img.full[0]) return;
  try { const f = await openFull(c.file, c.img, say); if (S.cur === c && f) { c.full = f; paint(); } } catch { toast('El móvil no tiene memoria para la foto entera. Te enseño una versión a la mitad.'); } say();
};
$('#hist').onclick = () => { S.clip = !S.clip; $('#hist').setAttribute('aria-pressed', S.clip); if (S.clip) toast('Rojo: quemado. Azul: negro sin detalle.'); paint(); };
$('#save').onclick = saveUI; $('#roll').onclick = rollUI;
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? travel(S.fut) : travel(S.past); } if (e.key === 'Escape') shut(); });

// ---------- Hojas inferiores ----------
let back; const sheet = (...c) => { const s = $('#sheet'), d = s.querySelector('[role=dialog]'); back = back || document.activeElement; d.replaceChildren(...c.flat().filter(Boolean)); s.hidden = false; d.querySelector('button')?.focus({ preventScroll: true }); }, shut = () => { if ($('#sheet').hidden || busy) return; $('#sheet').hidden = true; back?.focus?.(); back = null; };
$('#sheet').onclick = e => { if (e.target.id === 'sheet') shut(); };
function rollUI() {
  const g = el('div', { class: 'grid' }, S.photos.map(p => { const c = el('canvas', { width: 200, height: 200 }); p.thumb && paintThumb(c, p.thumb); p.tc = c; return el('button', { class: 'ph', 'aria-current': p === S.cur, 'aria-label': p.file.name, onclick: () => { shut(); show(p); } }, c, el('span', {}, p.file.name)); }));
  const many = S.photos.length > 1;
  sheet(el('h2', {}, many ? S.photos.length + ' fotos abiertas' : 'Mis fotos'), g, wrap(btn('Abrir más', () => { shut(); $('#file').click(); }, { class: 'key main' }), many && btn('Aplicar estos ajustes a todas', () => { S.copied = clone(S.E); for (const p of S.photos) if (p !== S.cur) { const o = { E: clone(p.E || store.get(key(p.file), null) || BASE(!/\.(jpe?g|png|webp)$/i.test(p.file.name))), img: p.img || { raw: !/\.(jpe?g|png|webp)$/i.test(p.file.name) } }; pasteTo(o); p.E = o.E; p.past = null; store.set(key(p.file), o.E); } shut(); toast('Hecho. El encuadre y los retoques de cada foto no cambian.'); }), many && btn('Guardar todas', () => saveUI(true)), btn('Cerrar esta foto', () => { const i = S.photos.indexOf(S.cur); S.photos.splice(i, 1); S.cur = null; shut(); S.photos.length ? show(S.photos[Math.max(0, i - 1)]) : home(); })), el('p', { class: 'note' }, 'Tus ajustes se quedan en este móvil. Si vuelves a abrir la misma foto, siguen ahí. El archivo original nunca se toca.'),
    el('details', {}, el('summary', {}, 'Acerca de'), el('p', { class: 'note' }, 'Lectura de RAW: LibRaw 0.22 (LGPL 2.1 / CDDL 1.0), compilado por libraw-wasm. Letra: Barlow (OFL). Foto de ejemplo: aurora desde la Estación Espacial, NASA, ISS030-E-122639.')));
}
function paintThumb(c, b) { const x = c.getContext('2d'), k = 200 / Math.min(b.width, b.height), w = b.width * k, h = b.height * k; x.save(); x.translate(100, 100); if (b.turn) x.rotate(b.turn * Math.PI / 2); x.drawImage(b, -w / 2, -h / 2, w, h); x.restore(); }
function saveStyle() { const i = el('input', { type: 'text', id: 'sname', maxlength: 24, placeholder: 'Por ejemplo: Retrato cálido', 'aria-label': 'Nombre del estilo' }); sheet(el('h2', {}, 'Guardar como estilo'), i, note('Guarda contraste, color, curva, tinte y efectos. No guarda el encuadre ni los retoques.'), wrap(btn('Guardar', () => { const n = i.value.trim(); if (!n) return i.focus(); if (styleList().some(s => s.n === n)) return toast('Ya hay un estilo con ese nombre.'); const p = {}; for (const k of SK) p[k] = clone(S.E[k]); S.styles.push({ n, p }); store.set('styles', S.styles); S.E.style = { n, a: 100 }; shut(); go('estilos'); }, { class: 'key main' }), btn('Cancelar', shut))); i.focus(); }
function saveUI(all) {
  all = all === true; const o = S.out || (S.out = { fmt: 'jpg', max: 0, q: 92, who: '', ...store.get('out', {}) }), im = S.cur.img, [w, h] = outSize(im, S.E, o.max), who = el('input', { type: 'text', id: 'who', value: o.who, maxlength: 60, placeholder: 'Tu nombre (opcional)', 'aria-label': 'Autoría', oninput: e => o.who = e.target.value.trim() });
  const seg = (k, L) => wrap(L.map(([v, n]) => btn(n, () => { o[k] = v; saveUI(all); }, { 'aria-pressed': o[k] === v })));
  sheet(el('h2', {}, all ? `Guardar ${S.photos.length} fotos` : 'Guardar copia'), el('h3', {}, 'Formato'), seg('fmt', [['jpg', 'JPG'], ['tif', 'TIFF 16 bits'], ['png', 'PNG']]), note({ jpg: 'Para compartir, imprimir y redes.', tif: 'Máxima calidad para seguir editando en el ordenador. Pesa mucho.', png: 'Sin pérdida, 8 bits.' }[o.fmt]),
    el('h3', {}, 'Tamaño'), seg('max', [[0, 'Original'], [4096, '4096 px'], [2048, '2048 px'], [1080, '1080 px']]), !all && note(`${w} × ${h} píxeles, ${(w * h / 1e6).toFixed(1).replace('.', ',')} Mpx`),
    o.fmt === 'jpg' && el('div', { id: 'qbox' }, sl({ id: 'q', l: 'Calidad', min: 60, max: 100, def: 92, get: () => o.q, set: v => o.q = v })), el('h3', {}, 'Autoría en los datos de la foto'), who, el('div', { style: 'height:12px' }), wrap(btn('Guardar en el móvil', () => run(all), { class: 'key main' }), btn('Cancelar', shut)));
}
async function run(all) {
  const o = S.out; store.set('out', o); if (busy) return; $('#sheet').hidden = true; back = null; busy = 1; const list = all ? [...S.photos] : [S.cur], start = S.cur; let ok = 0, last = null, msg = '';
  let lock; try { lock = await navigator.wakeLock?.request('screen'); } catch { }
  for (const [i, p] of list.entries()) try {
    const pre = list.length > 1 ? `Foto ${i + 1} de ${list.length}. ` : ''; if (p !== S.cur) await show(p, true); if (!S.cur?.img) continue;
    const r = await develop(eng, p.img, S.E, p.file, o, p, m => say(pre + m), f => say(pre + 'Revelando…', f)); if (r.note) msg = r.note; if (list.length > 1) p.full = null;
    const name = p.file.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} ._-]/gu, '') + '-revelada.' + o.fmt; say(pre + 'Guardando…'); const q = await deliver(r.blob, name); last = { ...r, name, q }; if (q === 'ok') ok++; else if (q === 'grande') msg = 'El archivo es demasiado grande para guardarlo desde aquí. Prueba JPG o un tamaño menor.'; else if (q === 'error') msg = 'Desde aquí no se puede guardar. Si te han pasado un enlace, pide que te inviten por correo como comentarista. Si ya tienes acceso, abre la app en el navegador.';
  } catch (e) { console.error(e); msg = 'No he podido revelarla a ese tamaño: falta memoria. Prueba con 4096 px.'; }
  lock?.release?.(); busy = 0; say(); if (S.cur !== start && S.photos.includes(start)) await show(start); paint();
  if (ok && !all) { const mb = (last.blob.size / 1048576).toFixed(1).replace('.', ','), sh = canShare(last.blob, last.name); if (sh || msg) sheet(el('h2', {}, 'Foto guardada'), note(`${last.name}: ${last.w} × ${last.h} píxeles, ${mb} MB. ${msg}`), wrap(sh && btn('Compartir', () => share(last.blob, last.name).catch(() => { }), { class: 'key main' }), btn('Listo', shut))); else toast(`Guardada: ${last.w} × ${last.h} píxeles, ${mb} MB.`, 4500); } else if (ok) toast(`${ok} fotos guardadas. ${msg}`, 5000); else if (msg) toast(msg, 7000);
}

// ---------- Botón «atrás» del móvil: que un roce en el borde no cierre la app ----------
let guarded = false, backAt = 0; const guard = () => { if (!guarded && window.top === window) { history.pushState({}, ''); guarded = true; } };
addEventListener('popstate', () => { guarded = false; if (!$('#sheet').hidden) { shut(); guard(); } else if (!$('#edit').hidden) { if (Date.now() - backAt < 2600) return history.back(); backAt = Date.now(); guard(); toast('Pulsa «atrás» otra vez para salir. Tus ajustes ya están guardados.', 2600); } });

// ---------- Abrir ----------
function home() { $('#edit').hidden = true; $('#start').hidden = false; }
function start() { if (eng) return true; try { eng = new Engine(gl); eng.onrestore = () => { tile = null; paint(); }; return true; } catch { home(); toast('Este navegador no puede usar la gráfica (WebGL 2). Actualiza Chrome y vuelve a probar.', 9000); return false; } }
async function show(p, quiet) {
  if (!start()) return; guard(); $('#start').hidden = true; $('#edit').hidden = false; if (S.cur && S.cur !== p) { S.cur.past = S.past; S.cur.fut = S.fut; S.cur.full = null; if (S.photos.length > 3) S.cur.img = null; }
  tile && eng.gl.deleteTexture(tile.src.t); tile = null; patches = []; S.z = 1; S.px = S.py = 0; one();
  try { if (!p.img) { S.cur = null; p.img = await openPhoto(p.file, say); } } catch (e) { console.error(e); say(); S.photos = S.photos.filter(x => x !== p); toast(`No he podido abrir ${p.file.name}. Puede estar dañada o ser de una cámara que aún no se admite.`, 6000); S.photos.length ? show(S.photos[0]) : home(); return; }
  S.cur = p; S.E = clone(p.E || store.get(key(p.file), null) || {}); S.E = { ...BASE(p.img.raw), ...S.E }; S.E.geo = { ...BASE().geo, ...S.E.geo }; S.past = p.past || [JSON.stringify(S.E)]; S.fut = p.fut || []; S.mask = 0; S.spot = -1; S.pick = null; S.adding = false;
  say('Preparando la imagen…'); await new Promise(r => setTimeout(r, 30)); p.img.patches = []; eng.setImage(p.img); heal(); const i = p.img.info;
  $('#cap').textContent = i ? [i.name, i.mm && Math.round(i.mm) + ' mm', i.f && 'f/' + String(+i.f.toFixed(1)).replace('.', ','), i.exp && (i.exp >= .4 ? String(+i.exp.toFixed(1)).replace('.', ',') + ' s' : '1/' + Math.round(1 / i.exp) + ' s'), i.iso && 'ISO ' + Math.round(i.iso)].filter(Boolean).join('  ·  ') : p.file.name;
  if (!quiet) { build(); bar(); say(); } paint(); if (p.img.warn && !quiet) toast(p.img.warn, 7000);
  if (!p.thumb) { const s = eng.small(S.E, 200); if (s) { const c = document.createElement('canvas'); c.width = s.w; c.height = s.h; c.getContext('2d').putImageData(new ImageData(s.d, s.w, s.h), 0, 0); p.thumb = c; } }
}
let q = Promise.resolve();
export async function take(files) { const n = [...files].filter(f => f.size).map(file => ({ file, id: Math.random() })); if (!n.length) return; const f = n.filter(a => !S.photos.some(b => key(b.file) === key(a.file))); S.photos.push(...f); await show(f[0] || S.photos.find(b => key(b.file) === key(n[0].file))); for (const p of f.slice(1)) q = q.then(async () => { if (p.thumb || !S.photos.includes(p)) return; p.thumb = await quickThumb(p.file).catch(() => null); if (p.thumb && p.tc?.isConnected) paintThumb(p.tc, p.thumb); }); }
$('#file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; take(f); };
$('#open0').onclick = () => $('#file').click();
$('#demo').onclick = async () => { if (!start()) return; $('#start').hidden = true; $('#edit').hidden = false; try { say('Descargando el ejemplo…', 0); const r = await fetch('aurora-nasa.nef'), rd = r.body.getReader(), c = []; let n = 0; if (!r.ok) throw 0; for (; ;) { const { done, value } = await rd.read(); if (done) break; c.push(value); n += value.length; say('Descargando el ejemplo…', Math.min(1, n / 10656312)); } await take([new File(c, 'aurora-nasa.nef')]); } catch { say(); home(); toast('No he podido descargar el ejemplo. Abre una foto tuya.'); } };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); take(e.dataTransfer.files); });
new ResizeObserver(() => paint()).observe(stage); document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(); });
$('#strip').innerHTML = [-2, -1.3, -.7, 0, .7, 1.3, 2].map((v, i) => `<span style="left:${(i + .5) / 7 * 100}%">${v ? es(v, v % 1 ? 1 : 0) : '0'}</span>`).join('');

// Instalada como app: funciona sin conexión y recibe fotos desde «Compartir»
if ('serviceWorker' in navigator && window.top === window) navigator.serviceWorker.register('sw.js').then(async () => { if (!new URLSearchParams(location.search).has('compartido')) return; history.replaceState(null, '', './'); const c = await caches.open('ampliadora-compartido'), f = []; for (const k of await c.keys()) { const r = await c.match(k); f.push(new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') || 'foto.dng'))); await c.delete(k); } take(f); }).catch(() => { });
