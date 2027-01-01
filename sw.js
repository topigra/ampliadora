// Guarda la app en el móvil para que funcione sin conexión y recibe fotos desde «Compartir».
// Al publicar cambios, sube este número para que los móviles descarguen la versión nueva.
const V = 'ampliadora-1';
const F = ['./', 'index.html', 'ui.js', 'engine.js', 'shaders.js', 'color.js', 'proc.js', 'proc.worker.js', 'load.js', 'save.js', 'libraw.js', 'libraw.worker.js', 'libraw.wasm', 'barlow-400.woff2', 'barlow-500.woff2', 'barlow-600.woff2', 'tira.jpg', 'icono-192.png', 'icono-512.png', 'manifest.webmanifest'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(F.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('ampliadora-') && n !== V && n !== 'ampliadora-compartido').map(n => caches.delete(n)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (u.origin !== location.origin) return;
  if (e.request.method === 'POST' && u.pathname.endsWith('/recibir')) {
    e.respondWith((async () => {
      const d = await e.request.formData(), c = await caches.open('ampliadora-compartido'); let i = 0;
      for (const f of d.getAll('fotos')) if (f.size) await c.put(`foto-${Date.now()}-${i++}`, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name || 'foto.dng') } }));
      return Response.redirect('./?compartido', 303);
    })()); return;
  }
  if (e.request.method === 'GET') e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
