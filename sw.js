// Offline cache for "Bakı Biznesi".
// - The page registers sw.js?v=<build id>, so every new build installs a fresh cache; old ones are deleted.
// - All paths are relative to the worker's own folder, so the app also works under a sub-path.
// - Install caches the page AND the hashed JS/CSS it links to, so the first offline relaunch works.
// - Navigation: network first (updates arrive), only good HTML is cached; assets: cache first.
const PREFIX = "bakibiz-";
const VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE = PREFIX + VERSION;
const BASE = new URL("./", self.location.href); // folder of sw.js
const url = (path) => new URL(path, BASE).href;
const INDEX = url("index.html");

async function precache() {
  const cache = await caches.open(CACHE);
  const res = await fetch(INDEX, { cache: "no-store" });
  if (!res.ok) throw new Error("index.html not available");
  const html = await res.clone().text();
  // Built asset links look like src="/assets/x.js" or src="./assets/x.js" depending on the base.
  // A Set: the same file can be linked twice (preload + script), and addAll() fails on duplicates.
  const assets = [...new Set([...html.matchAll(/(?:src|href)="([^"]*assets\/[^"]+)"/g)].map((m) => new URL(m[1], INDEX).href))];
  await cache.put(INDEX, res);
  await cache.addAll([url("manifest.webmanifest"), url("icon.svg"), ...assets]);
}

self.addEventListener("install", (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  // Only this app's own old caches are removed, never other caches on the same origin.
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // The offline page is only the one cached at install, together with its own files: a newer page from a
          // later deploy would point to files this cache does not have.
          if (res.ok) return res;
          return caches.match(INDEX, { ignoreVary: true }).then((hit) => hit || res);
        })
        .catch(() => caches.match(INDEX, { ignoreVary: true }).then((hit) => hit || Response.error())),
    );
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
          }
          return res;
        }).catch(() => Response.error()),
    ),
  );
});
