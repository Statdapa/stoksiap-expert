'use strict';

const cacheName = 'stoksiap-shell-v40';
const appFiles = [
  'StokSiap-Beranda.html', 'StokSiap-Mulai.html', 'StokSiap-Cara-Kerja.html', 'StokSiap-FAQ.html',
  'StokSiap-Tentang.html', 'StokSiap-Katalog.html', 'StokSiap-Android.js', 'StokSiap-Akun.js',
  'StokSiap.webmanifest', 'StokSiap-Icon-192.png', 'StokSiap-Icon-512.png'
].map((name) => new URL(name, self.registration.scope).pathname);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(appFiles)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('stoksiap-shell-') && key !== cacheName).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const siteRoot = new URL(self.registration.scope).pathname;
  if (request.method !== 'GET' || url.origin !== self.location.origin || (!appFiles.includes(url.pathname) && url.pathname !== siteRoot)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const key = url.pathname === siteRoot ? appFiles[0] : url.pathname;
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(key, response.clone()).catch(() => {});
      return response;
    } catch {
      return await cache.match(key) || Response.error();
    }
  })());
});
