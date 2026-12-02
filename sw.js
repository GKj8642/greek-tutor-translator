// Minimal service worker: makes the app installable and loads the shell fast.
// Network-first for app files (so updates arrive immediately), cache as fallback.
const CACHE = "gt-v2";
const SHELL = ["./", "./index.html", "./style.css", "./app.js", "./vendor/anthropic-sdk.js", "./manifest.webmanifest",
               "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        // Share-target / hotkey URLs carry query strings: cache under the bare path.
        caches.open(CACHE).then((c) => c.put(url.pathname, copy));
        return res;
      })
      .catch(() => caches.match(url.pathname).then((r) => r || caches.match("./")))
  );
});
