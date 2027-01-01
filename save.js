// Guarda el resultado: JPG con datos de cámara, TIFF de 16 bits o PNG.
import { geometry } from './engine.js';
import { openFull } from './load.js';

const rat = x => { if (x >= 1) return [Math.round(x * 1000), 1000]; const d = Math.round(1 / x); return Math.abs(1 / d - x) / x < 0.03 ? [1, d] : [Math.round(x * 1e6), 1e6]; };
const day = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const ascii = s => [...new TextEncoder().encode(s.normalize('NFC')), 0];

// Directorio de etiquetas TIFF/EXIF (formato pequeño-primero)
function ifd(list, at) {
  const e = list.filter(x => x).sort((a, b) => a[0] - b[0]), n = e.length, head = new DataView(new ArrayBuffer(2 + n * 12 + 4)), extra = []; let off = at + head.byteLength;
  head.setUint16(0, n, true);
  e.forEach(([tag, type, val], i) => {
    const o = 2 + i * 12; let b;
    if (type === 2) b = ascii(val); else if (type === 3) b = val.flatMap(v => [v & 255, v >> 8]); else if (type === 4) b = val.flatMap(v => [v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24]);
    else b = val.flat().flatMap(v => [v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24]);
    const c = type === 2 ? b.length : val.length; head.setUint16(o, tag, true); head.setUint16(o + 2, type, true); head.setUint32(o + 4, c, true);
    if (b.length <= 4) b.forEach((v, j) => head.setUint8(o + 8 + j, v)); else { head.setUint32(o + 8, off, true); if (b.length % 2) b.push(0); extra.push(...b); off += b.length; }
  });
  return { bytes: [...new Uint8Array(head.buffer), ...extra], end: off };
}
const exifList = (i, w, h) => [i?.exp && [0x829a, 5, [rat(i.exp)]], i?.f && [0x829d, 5, [[Math.round(i.f * 10), 10]]], i?.iso && [0x8827, 3, [Math.min(65535, Math.round(i.iso))]], i?.date && [0x9003, 2, day(i.date)], i?.mm && [0x920a, 5, [[Math.round(i.mm * 10), 10]]], [0xa001, 3, [1]], [0xa002, 4, [w]], [0xa003, 4, [h]], i?.lens && [0xa434, 2, i.lens]];
const baseList = (i, who) => [i?.make && [0x10f, 2, i.make], i?.model && [0x110, 2, i.model], [0x112, 3, [1]], [0x131, 2, 'Ampliadora'], i?.date && [0x132, 2, day(i.date)], who && [0x13b, 2, who], who && [0x8298, 2, '© ' + who]];
function withExif(buf, i, who, w, h) {
  const b = new Uint8Array(buf), l = baseList(i, who), n = [...l, [0x8769, 4, [0]]], a = ifd(n, 8), x = ifd(exifList(i, w, h), a.end), a2 = ifd([...l, [0x8769, 4, [a.end]]], 8);
  const t = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0, ...a2.bytes, ...x.bytes], len = t.length + 2;
  return new Blob([b.subarray(0, 2), new Uint8Array([0xff, 0xe1, len >> 8, len & 255, ...t]), b.subarray(2)], { type: 'image/jpeg' });
}

export function outSize(img, E, max) {
  const g = geometry(E, img.full[0], img.full[1]); let w = g.w, h = g.h, k = max ? Math.min(1, max / Math.max(w, h)) : 1;
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), k];
}
// o: {fmt, max, q, who}. cache: {full}
export async function develop(eng, img, E, file, o, cache, say, prog) {
  const [W, H, k] = outSize(img, E, o.max), half = img.w / img.full[0]; let big = img, note = '';
  if (k > half * 1.02 && half < 0.99) {
    try { big = cache.full || (cache.full = await openFull(file, img, say)) || img; } catch { big = img; }
    if (big === img && !img.warn) note = 'El móvil no tenía memoria para el tamaño completo: la he guardado a la mitad.';
  }
  let w = W, h = H; if (big === img && k > half) { const q = half / k; w = Math.round(W * q); h = Math.round(H * q); }
  say('Revelando…');
  if (o.fmt === 'tif') {
    const head = [...baseList(img.info, o.who), [0x100, 4, [w]], [0x101, 4, [h]], [0x102, 3, [16, 16, 16]], [0x103, 3, [1]], [0x106, 3, [2]], [0x115, 3, [3]], [0x11a, 5, [[300, 1]]], [0x11b, 5, [[300, 1]]], [0x11c, 3, [1]], [0x128, 3, [2]]];
    const rows = new Map(); await eng.tiles(E, big, w, h, true, (x, y, tw, th, d) => {
      let r = rows.get(y); if (!r) rows.set(y, r = { h: th, d: new Uint16Array(w * th * 3) });
      for (let j = 0; j < th; j++) for (let i = 0, p = j * tw * 4, q = (j * w + x) * 3; i < tw; i++, p += 4, q += 3) { r.d[q] = d[p]; r.d[q + 1] = d[p + 1]; r.d[q + 2] = d[p + 2]; }
      if (x + tw >= w) { r.b = new Blob([r.d]); r.d = null; }
    }, prog);
    const ys = [...rows.keys()].sort((a, b) => a - b), rh = rows.get(0).h, L = f => [...head, [0x116, 4, [rh]], [0x111, 4, f], [0x117, 4, ys.map(y => rows.get(y).b.size)]];
    const sz = ifd(L(ys.map(() => 0)), 8).end; let at = sz + (sz % 2); const st = at, off = ys.map(y => { const v = at; at += rows.get(y).b.size; return v; });
    const bytes = new Uint8Array(st); bytes.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]); bytes.set(ifd(L(off), 8).bytes, 8);
    return { blob: new Blob([bytes, ...ys.map(y => rows.get(y).b)], { type: 'image/tiff' }), w, h, note };
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); if (!x) throw new Error('memoria');
  await eng.tiles(E, big, w, h, false, (X, Y, tw, th, d) => x.putImageData(new ImageData(d, tw, th), X, Y), prog);
  say('Creando el archivo…');
  let b = await new Promise(r => c.toBlob(r, o.fmt === 'png' ? 'image/png' : 'image/jpeg', o.q / 100)); c.width = c.height = 0;
  if (!b) throw new Error('memoria');
  if (o.fmt === 'jpg') b = withExif(await b.arrayBuffer(), img.info, o.who, w, h);
  return { blob: b, w, h, note };
}

export async function deliver(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); return 'ok';
}
export const canShare = (blob, name) => { try { return !!navigator.canShare?.({ files: [new File([blob], name, { type: blob.type })] }); } catch { return false; } };
export const share = (blob, name) => navigator.share({ files: [new File([blob], name, { type: blob.type })] });
