const CACHE="nutrichef-shell-2.23.0";
const assets=["/offline.html","/offline.js","/style.css","/manifest.webmanifest","/app-icon.png","/app-icon-192.png"];
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(assets)));
});
self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys()) if(key.startsWith("nutrichef-shell-") && key!==CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch",event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=="GET" || url.origin!==location.origin) return;
  if(event.request.mode==="navigate" && url.pathname==="/") {
    event.respondWith(fetch(event.request).catch(()=>caches.match("/offline.html")));
  } else if(assets.includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(()=>caches.match(url.pathname)));
  }
});
