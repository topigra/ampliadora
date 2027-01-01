import { prepare, fromRGBA, noiseLevel } from './proc.js';
onmessage = ({ data: m }) => {
  try {
    if (m.op === 'prepare') {
      if (m.rgba) m.data = fromRGBA(new Uint8ClampedArray(m.rgba), m.w, m.h);
      const r = prepare(m);
      postMessage({ ok: r }, [...new Set([r.data.buffer, r.half.buffer, r.small.buffer, r.maps.buffer, r.haze.buffer, r.lg.buffer])]);
    } else if (m.op === 'linear') {
      const d = m.rgba ? fromRGBA(new Uint8ClampedArray(m.rgba), m.w, m.h) : m.data;
      postMessage({ ok: { data: d, w: m.w, h: m.h, noise: noiseLevel(d, m.w, m.h) } }, [d.buffer]);
    }
  } catch (e) { postMessage({ error: String(e?.message || e) }); }
};
