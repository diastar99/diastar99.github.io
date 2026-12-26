/* 올겐 플레이어 PWA — 오프라인 셸 서비스 워커 (같은 출처 파일만 캐시) */
const CACHE = 'olgen-pwa-v1.0.0';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './themes.js',
  './app.js',
  './manifest.json',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-32.png',
  './samples/sample-track.m4a',
  './samples/sample-lyrics.lrc'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.headers.get('range')) {
    // 오디오 조각 요청은 그대로 네트워크(또는 브라우저 캐시)로
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      // 셸은 캐시 우선, 뒤에서 조용히 새 파일로 갱신
      event.waitUntil(fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); }).catch(() => {}));
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch (e) {
      const fallback = await cache.match('./index.html');
      if (fallback) return fallback;
      throw e;
    }
  })());
});
