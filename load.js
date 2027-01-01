// Abre archivos: RAW con LibRaw (en segundo plano) y fotos normales con el propio navegador.
import LibRaw from './libraw.js';
import { asShot, fitLook } from './color.js';

const RAW = /\.(3fr|ari|arw|bay|cap|cr2|cr3|crw|dcr|dcs|dng|erf|fff|gpr|iiq|k25|kdc|mdc|mef|mos|mrw|nef|nrw|orf|ori|pef|ptx|raf|raw|rw2|rwl|sr2|srf|srw|x3f)$/i;
export const isRaw = f => RAW.test(f.name) || /x-(adobe-dng|canon-c|nikon-n|sony-a|fuji-raf|olympus-orf|panasonic)/i.test(f.type);
const OPT = { outputBps: 16, gamm: [1, 1], noAutoBright: true, useCameraWb: true, outputColor: 8, highlight: 2 };
export const MAXP = 3800;

export function job(msg, tr = []) {
  return new Promise((ok, no) => {
    const w = new Worker(new URL('./proc.worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => { w.terminate(); data.error ? no(new Error(data.error)) : ok(data.ok); };
    w.onerror = e => { w.terminate(); no(new Error(e.message || 'proceso')); };
    w.postMessage(msg, tr);
  });
}
async function bitmapPixels(src, max) {
  const b = src instanceof Blob ? await createImageBitmap(src) : src, k = Math.min(1, max / Math.max(b.width, b.height)), w = Math.round(b.width * k), h = Math.round(b.height * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, w, h); const d = x.getImageData(0, 0, w, h), fw = b.width, fh = b.height; b.close?.(); c.width = 0;
  return { d: d.data, w, h, fw, fh };
}
const txt = s => String(s ?? '').replace(/\0/g, '').trim();
function info(m) {
  const mk = txt(m.camera_make), md = txt(m.camera_model), t = m.timestamp instanceof Date && m.timestamp.getFullYear() > 1985 ? m.timestamp : null;
  return { make: mk, model: md, name: md.toLowerCase().startsWith(mk.toLowerCase().split(' ')[0]) ? md : txt(mk + ' ' + md), iso: m.iso_speed || 0, exp: m.shutter || 0, f: m.aperture || 0, mm: m.focal_len || 0, lens: txt(m.lens?.Lens), date: t };
}

export async function openPhoto(file, say) {
  if (!isRaw(file)) {
    say('Abriendo la foto…');
    const p = await bitmapPixels(file, MAXP), full = [p.fw, p.fh];
    say('Preparando la imagen…');
    const r = await job({ op: 'prepare', rgba: p.d.buffer, w: p.w, h: p.h, max: MAXP }, [p.d.buffer]);
    return { ...r, raw: false, full, look: { ev: 0, c: 1, sat: 1 }, wb: [6504, -10], info: null };
  }
  say('Leyendo el RAW…');
  const L = new LibRaw(); let m, im, th = null;
  try {
    await L.open(new Uint8Array(await file.arrayBuffer()), { ...OPT, halfSize: true, userQual: 0 });
    m = await L.metadata(true);
    try { const t = await L.thumbnailData(); if (t?.format === 'jpeg' && t.data?.length) th = new Blob([t.data], { type: 'image/jpeg' }); } catch { }
    try { im = await L.imageData(); } catch (e) {
      if (!th) throw e;
      L.dispose(); const r = await openPhoto(new File([th], file.name + '.jpg', { type: 'image/jpeg' }), say);
      return { ...r, info: info(m), warn: 'Esta cámara comprime el RAW de una forma que aún no sé leer. He abierto la copia JPG que lleva dentro.' };
    }
  } finally { L.dispose(); }
  say('Midiendo la luz…');
  let tp = null;
  if (th) try { const q = await bitmapPixels(th, 160); tp = new Uint8Array(q.w * q.h * 3); for (let i = 0; i < q.w * q.h; i++) { tp[i * 3] = q.d[i * 4]; tp[i * 3 + 1] = q.d[i * 4 + 1]; tp[i * 3 + 2] = q.d[i * 4 + 2]; } } catch { tp = null; }
  const full = [im.width * 2, im.height * 2];
  const r = await job({ op: 'prepare', data: im.data, w: im.width, h: im.height, max: MAXP }, [im.data.buffer]);
  // tamaño real: el de la cámara, salvo que LibRaw dé otro al revelar entero
  const swap = m.width && (m.width > m.height) !== (im.width > im.height), mw = swap ? m.height : m.width, mh = swap ? m.width : m.height;
  if (mw && Math.abs(mw - full[0]) < 40 && Math.abs(mh - full[1]) < 40) full.splice(0, 2, mw, mh);
  if (mw && Math.abs(mw - im.width) < 4) full.splice(0, 2, im.width, im.height);
  return { ...r, raw: true, full, look: fitLook(r.smp, tp), wb: asShot(m.color_data) || [5500, 0], info: info(m) };
}

export async function openFull(file, img, say) {
  if (!img.raw) {
    say('Abriendo la foto entera…');
    const src = img.warn ? null : file; if (!src) return null;
    const p = await bitmapPixels(src, 1e5); return job({ op: 'linear', rgba: p.d.buffer, w: p.w, h: p.h }, [p.d.buffer]);
  }
  say('Revelando el RAW a tamaño completo…');
  const L = new LibRaw();
  try {
    await L.open(new Uint8Array(await file.arrayBuffer()), { ...OPT, halfSize: false, userQual: /fuji/i.test(img.info?.make || '') ? 2 : 3 });
    const im = await L.imageData(); L.dispose();
    return await job({ op: 'linear', data: im.data, w: im.width, h: im.height }, [im.data.buffer]);
  } finally { L.dispose(); }
}
// Miniatura rápida para la hoja de contactos
export async function quickThumb(file) {
  if (!isRaw(file)) { const b = await createImageBitmap(file, { resizeWidth: 220, resizeQuality: 'medium' }); return b; }
  const L = new LibRaw();
  try { await L.open(new Uint8Array(await file.arrayBuffer()), { halfSize: true }); const m = await L.metadata(), t = await L.thumbnailData(); if (t?.format !== 'jpeg') return null;
    const b = await createImageBitmap(new Blob([t.data], { type: 'image/jpeg' })); b.turn = b.width > b.height && (m.flip === 5 || m.flip === 6) ? (m.flip === 6 ? 1 : 3) : 0; return b;
  } catch { return null; } finally { L.dispose(); }
}
