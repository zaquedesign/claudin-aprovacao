/* Service worker: cache do app, badge e notificações */
const VERSAO = 'aprov-v10';
const APP = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO && k !== 'aprov-config').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// App: rede primeiro, cache se offline. Dados do backend nunca vão para o cache.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // no-cache: sempre confere no servidor se há versão nova do app (cai no cache só offline)
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(r => {
    const copia = r.clone();
    caches.open(VERSAO).then(c => c.put(e.request, copia));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

// Config (link do backend) guardada para o sync em segundo plano
self.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.tipo === 'config') caches.open('aprov-config').then(c => c.put('cfg', new Response(JSON.stringify(m.cfg))));
  if (m.tipo === 'badge') definirBadge(m.n);
});
async function lerCfg() {
  const r = await (await caches.open('aprov-config')).match('cfg');
  return r ? r.json() : null;
}
function definirBadge(n) {
  if (!self.navigator.setAppBadge) return Promise.resolve();
  return (n ? self.navigator.setAppBadge(n) : self.navigator.clearAppBadge()).catch(() => {});
}

// Checagem periódica (Chrome/Edge com o app instalado)
self.addEventListener('periodicsync', (e) => {
  if (e.tag !== 'pendencias') return;
  e.waitUntil((async () => {
    const cfg = await lerCfg();
    if (!cfg?.api) return;
    const r = await fetch(`${cfg.api}?action=contagem&token=${encodeURIComponent(cfg.token)}`);
    const j = await r.json();
    if (j.ok) await definirBadge(j.data.count);
  })().catch(() => {}));
});

// Push (enviado pelo robô de notificação)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { count: 0 }; }
  const n = Number(d.count) || 0;
  const titulo = d.titulo || (n === 1 ? '1 publicação aguardando aprovação' : `${n} publicações aguardando aprovação`);
  e.waitUntil(Promise.all([
    definirBadge(n),
    self.registration.showNotification(titulo, {
      body: d.corpo || 'Toque para ver e responder.',
      icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', tag: 'pendencias', renotify: true, data: { url: './' }
    })
  ]));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => 'focus' in x);
    return w ? w.focus() : self.clients.openWindow('./');
  }));
});
