// Bump the release key whenever a cached asset changes.
const prefix = 'estimador-ph:' + self.registration.scope + ':';
const cacheName = prefix + '4';
const files = ['./index.html','./style.css','./app.mjs','./model.mjs','./storage.mjs',
  './manifest.json','./icon-192.png','./icon-512.png'];
const urls = new Set(files.map(file=>new URL(file,self.registration.scope).href));
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(cacheName).then(cache=>
    cache.addAll(files.map(file=>new Request(file,{cache:'reload'})))));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(key=>key.startsWith(prefix)&&key!==cacheName).map(key=>caches.delete(key))))
    .then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  if (event.request.method!=='GET') return;
  const url=event.request.url;
  const isHome=event.request.mode==='navigate' && url.split('?')[0]===self.registration.scope;
  if (!isHome && !urls.has(url)) return;
  event.respondWith(caches.open(cacheName).then(async cache=>
    await cache.match(isHome?'./index.html':event.request) ?? fetch(event.request)));
});