// キャッシュバージョン（アプリ更新時は番号を上げると旧キャッシュを削除）
const CACHE_NAME = 'reversi-pwa-v9';

// オフライン動作用に事前キャッシュするファイル一覧
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './board3d.js',
  './assets/models/reversi_board.glb',
  './assets/models/reversi_disc.glb',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

// インストール時：HTTPキャッシュをバイパスして最新ファイルを取得・キャッシュし、即座に有効化へ進む
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        ASSETS.map((url) =>
          fetch(new Request(url, { cache: 'reload' }))
            .then((res) => {
              if (res && res.ok) {
                return cache.put(url, res);
              }
            })
            .catch(() => {
              // オフライン等で個別取得に失敗してもインストール自体は継続
            })
        )
      )
    )
  );
  self.skipWaiting();
});

// クライアントからの即時適用要求に対応
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// 有効化時：古いバージョンのキャッシュをすべて削除し、開いているPWAを即制御
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// リクエスト時：同一オリジンは Network First（オンライン時は必ず最新を取得してキャッシュ更新）
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) {
    // 外部CDN（Three.js等）はブラウザの標準フェッチに委ねる
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return response;
      })
      .catch(() =>
        caches
          .match(event.request, { ignoreSearch: true })
          .then((cached) => cached || caches.match('./index.html'))
      )
  );
});
