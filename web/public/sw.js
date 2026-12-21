// Lets Ethrayi open without signal, so a bill can still be photographed and saved to read later.
// Pages: network first, falling back to the last copy. Built assets (hashed names): cache first.
// The API, sign-in and the ChatGPT plugin are never cached.
const CACHE = "ethrayi-shell-v3";
const SHELL = ["/", "/manifest.webmanifest", "/logo.svg", "/apple-touch-icon.png", "/icon-192.png",
  "/art/welcome.webp", "/art/receipt.webp", "/art/people.webp", "/art/trophy.webp",
  "/sfx/done.mp3"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    // Also cache the scripts and styles the current page uses, so the very next offline open works.
    const html = await (await fetch("/", { cache: "no-store" })).text();
    const assets = [...new Set(html.match(/\/assets\/[^"'\s>]+/g) || [])];
    await Promise.all(assets.map((a) => cache.add(a).catch(() => {})));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (/^\/(api|auth|mcp)(\/|$)/.test(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE).then((c) => c.put("/", copy));
      return response;
    }).catch(() => caches.match("/")));
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE).then((c) => c.put(request, copy));
      return response;
    })));
    return;
  }
  event.respondWith(fetch(request).catch(() => caches.match(request)));
});
