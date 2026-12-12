// Offline cache for "Bakı Biznesi".
// - The page registers sw.js?v=<build id>, so every new build installs a fresh cache; old ones are deleted.
// - All paths are relative to the worker's own folder, so the app also works under a sub-path.
// - Install caches the page AND the hashed JS/CSS it links to, so the first offline relaunch works.
// - Navigation: network first (updates arrive), only good HTML is cached; assets: cache first.
const BASE = new URL("./", self.location.href); // folder of sw.js
// Cache names carry the app's folder, so a copy under another path on the same host never deletes this one's caches.
const PREFIX = "bakibiz-" + BASE.pathname + "-";
const VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE = PREFIX + VERSION;
// Paintings live in their own cache that survives code-only updates: bump ART_REV when an image changes but keeps
// its file name.
const ART_REV = "1";
const ART = PREFIX + "art-" + ART_REV;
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
  // Generated alongside the WebPs. Include future guests, unlocks and tabs
  // during install, without delaying the initial render on this download.
  const list = await fetch(url("art/list.json"), { cache: "no-store" });
  if (!list.ok) throw new Error("Missing art list");
  const pictures = (await list.json()).map((file) => url("art/" + file));
  const files = ["manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"].map(url);
  // The app shell must be complete, or install fails and the previous version stays in charge.
  await cache.addAll([...files, ...assets].map((path) => new Request(path, { cache: "reload" })));
  // Paintings are best effort: one missing file must not stop offline play. Already cached ones are not fetched again.
  const art = await caches.open(ART);
  await Promise.allSettled(
    pictures.map(async (href) => {
      if (await art.match(href)) return;
      const res = await fetch(href);
      if (res.ok) await art.put(href, res);
    }),
  );
}

self.addEventListener("install", (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  // Only this app's own old caches are removed, never other caches on the same origin.
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // this folder's old builds and old painting sets, plus caches from before names carried the folder
            .filter((k) => (k.startsWith(PREFIX) && k !== CACHE && k !== ART) || /^bakibiz-[^/]+$/.test(k))
            .map((k) => caches.delete(k)),
        ),
      )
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
