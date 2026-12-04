// Service worker: lets the installed app (and the website) open without a connection.
//
// Network first: every visit asks the website for the latest page and games, so updates show up on the
// next open. The saved copy is used only when the network fails or takes more than 4 seconds.
// The Google Sheet and other sites are never touched here; the page keeps its own copy of the last
// sheet it read (sy-sheet-cache in localStorage).
//
// This site shares tomfilbey.github.io (and so its Cache Storage) with other apps, such as Rising Sun.
// Only caches named "sy-…" belong to this app; never delete anything else.
//
// Changed the list of files below? Bump VERSION so old copies are cleared.
const PREFIX = "sy-";
const VERSION = PREFIX + "v1";
const CORE = [
  "./",
  "index.html",
  "data/games.json",
  "data/sheet.json",
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];
const WAIT_MS = 4000;   // slow game-night signal: fall back to the saved copy after this long

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(CORE.map(u => c.add(new Request(u, { cache: "reload" })).catch(() => {})))));
  self.skipWaiting();
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // the sheet, GitHub, anything else: straight to the network
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;   // another app on this domain
  e.respondWith(networkFirst(req, e));
});

async function networkFirst(req, e) {
  const cache = await caches.open(VERSION);
  const net = fetch(req).then(res => {
    if (res.ok && res.type === "basic") e.waitUntil(cache.put(req, res.clone()));
    return res;
  });
  net.catch(() => {});   // handled below; this only stops a late failure being reported twice
  const saved = async () => (await cache.match(req, { ignoreSearch: true }))
    || (req.mode === "navigate" ? (await cache.match("./")) || cache.match("index.html") : undefined);
  let timer;
  const slow = new Promise(resolve => { timer = setTimeout(() => saved().then(r => r && resolve(r)), WAIT_MS); });
  try {
    return await Promise.race([net, slow]);
  } catch (err) {
    const r = await saved();
    if (r) return r;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
