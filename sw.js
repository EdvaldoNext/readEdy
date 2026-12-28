/* ReadEdy · service worker
   Com internet, a rede responde como hoje.
   Sem internet, devolve a cópia já visitada da página, do CSS e do JS. */
var SHELL_CACHE = 'readedy-shell-v20';

var SHELL_URLS = [
    './',
    './index.html',
    './manifest.webmanifest',
    './config.js?v=20261031b',
    './css/app.css?v=20261228i',
    './libs/pdf.min.js',
    './libs/pdf.worker.min.js',
    './docs/mockups/favicon-logo.png',
    './docs/mockups/icons/icon-180.png',
    './docs/mockups/icons/icon-192.png',
    './docs/mockups/icons/icon-512.png',
    './js/cloud-client.js?v=20261206a',
    './js/auth.js?v=20261228b',
    './js/billing.js?v=20260824b',
    './js/app/core/polyfills.js?v=20261031d',
    './js/app/core/utils.js?v=20261228a',
    './js/app/privacy.js?v=20261228f',
    './js/app/core/state.js?v=20261206z',
    './js/app/core/routes.js?v=20261228a',
    './js/app/ui/base.js?v=20261031d',
    './js/app/ui/layout.js?v=20261206z',
    './js/app/ui/settings.js?v=20261222a',
    './js/app/ui/idle-chrome.js?v=20261210a',
    './js/app/tts/engine.js?v=20261031d',
    './js/app/tts/webspeech.js?v=20261128a',
    './js/app/tts/rate.js?v=20261217a',
    './js/app/tts/audio-stream.js?v=20261213a',
    './js/app/tts/playback.js?v=20261213a',
    './js/app/tts/highlight.js?v=20261213b',
    './js/app/tts/controls.js?v=20261128e',
    './js/app/features/ocr.js?v=20261102b',
    './js/app/account/access.js?v=20261228a',
    './js/app/account/auth-ui.js?v=20261228c',
    './js/app/cloud/client.js?v=20261128d',
    './js/app/cloud/library.js?v=20261031d',
    './js/app/cloud/documents.js?v=20261228a',
    './js/app/home/covers.js?v=20261031d',
    './js/app/home/mini-player.js?v=20261031d',
    './js/app/home/stats.js?v=20261031d',
    './js/app/home/library.js?v=20261228a',
    './js/app/home/favorites-notes.js?v=20261031d',
    './js/app/home/navigation.js?v=20261228a',
    './js/app/home/lists.js?v=20261031d',
    './js/app/home/wire.js?v=20261228a',
    './js/app/reader/pdf-loader.js?v=20261228a',
    './js/app/reader/render.js?v=20261210a',
    './js/app/reader/marks.js?v=20261213c',
    './js/app/offline/store.js?v=20261206a',
    './js/app/offline/library.js?v=20261206a',
    './js/app/offline/voice.js?v=20261206c',
    './js/app/offline/android-voice.js?v=20261213a',
    './js/app/offline/playback.js?v=20261206d',
    './js/app/offline/shell.js?v=20261228a',
    './js/app/boot.js?v=20261228b'
];

self.addEventListener('install', function(event) {
    event.waitUntil(
        caches.open(SHELL_CACHE).then(function(cache) {
            return Promise.all(SHELL_URLS.map(function(url) {
                return cache.add(url).catch(function() {});
            }));
        }).then(function() { return self.skipWaiting(); })
    );
});

self.addEventListener('activate', function(event) {
    event.waitUntil(
        caches.keys().then(function(keys) {
            return Promise.all(keys.map(function(key) {
                if (key !== SHELL_CACHE) return caches.delete(key);
            }));
        }).then(function() { return self.clients.claim(); })
    );
});

self.addEventListener('fetch', function(event) {
    var req = event.request;
    if (req.method !== 'GET') return;
    var url;
    try { url = new URL(req.url); } catch (e) { return; }
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        fetch(req).then(function(res) {
            if (res && res.ok) {
                var copy = res.clone();
                caches.open(SHELL_CACHE).then(function(cache) {
                    cache.put(req, copy);
                });
            }
            return res;
        }).catch(function() {
            return caches.match(req).then(function(cached) {
                if (cached) return cached;
                if (req.mode === 'navigate') return caches.match('./index.html');
                return new Response('', { status: 504, statusText: 'offline' });
            });
        })
    );
});
