// Keeps a copy of the page on the phone, so it opens without signal. Sales are not in here, see js/store.js.
// VERSION must change whenever one of the files does, or phones keep the old page. npm test says what to put here.
const VERSION = 'dae73958';
const FILES = [
  './', 'style.css', 'js/app.js', 'js/rules.js', 'js/store.js', 'js/sync.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
];
const PREFIX = 'booth-buddy-'; // other pages on the same address keep copies too
const CACHE = PREFIX + VERSION;

// All files of one version or none, so an update can't mix old and new ones.
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(
    names.filter(name => name.startsWith(PREFIX) && name !== CACHE).map(name => caches.delete(name)))));
});

// The phone's copy first: it is there right away, even on a bad signal. A new version shows the next time the page is opened.
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return; // such as the sheet script
  event.respondWith(caches.open(CACHE)
    .then(cache => cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true }))
    .then(copy => copy ?? fetch(request)));
});
