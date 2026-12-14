// Hors ligne : réseau d'abord (code et données à jour), cache en secours ; affiches : cache d'abord.
// Supabase n'est jamais mis en cache.
const APP = 'intrigue-app-v23', IMAGES = 'intrigue-images', DATA = 'intrigue-donnees';
const FILES = ['./', 'index.html', 'style.css', 'theme.css', 'apparence.js', 'polices/outfit.woff2',
  'ds/1.0/ds.js', 'ds/1.0/tokens.css', 'ds/1.0/base.css', 'ds/1.0/composants.css', 'ds/1.0/icones.svg', 'ds/1.0/polices/inter.woff2',
  'app.js', 'sync.js', 'rappels.js', 'decouverte.js', 'extras.js', 'mangas.js', 'duo.js', 'manifest.json', 'icon.png',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(k => k.startsWith('intrigue-') && k !== APP && k !== IMAGES && k !== DATA).map(k => caches.delete(k)))));
  self.clients.claim();
});

async function put(name, request, response) {
  if (response.ok || response.type === 'opaque') (await caches.open(name)).put(request, response.clone());
  return response;
}

self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET' || url.hostname.endsWith('supabase.co')) return;
  if (url.hostname === 'image.tmdb.org') {
    e.respondWith(caches.match(request).then(hit => hit || fetch(request).then(r => put(IMAGES, request, r))));
    return;
  }
  e.respondWith(fetch(request).then(r => put(APP, request, r))
    .catch(async () => await caches.match(request) || Response.error()));
});

self.addEventListener('push', e => {
  const data = e.data?.json() || {};
  e.waitUntil(self.registration.showNotification(data.titre || 'Intrigue', { body: data.texte || '', icon: 'icon.png', tag: data.cle }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const opened = list.find(c => c.url.startsWith(self.registration.scope));
    return opened ? opened.focus() : clients.openWindow('./');
  }));
});
