// Minimal service worker: makes the app installable and loads the shell fast.
// Network-first for app files (so updates arrive immediately), cache as fallback.
const CACHE = "gt-v12";
const SHELL = ["./", "./index.html", "./style.css", "./app.js", "./vendor/anthropic-sdk.js", "./manifest.webmanifest",
               "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE && k !== "gt-share").map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Android share target (POST multipart): stash image, or forward text, then open the app.
  if (e.request.method === "POST" && url.pathname.endsWith("/share")) {
    e.respondWith((async () => {
      const base = url.pathname.replace(/share$/, "");
      const form = await e.request.formData();
      const file = form.get("image");
      if (file && file.size) {
        const c = await caches.open("gt-share");
        await c.put("shared-image", new Response(file, { headers: { "content-type": file.type || "image/jpeg" } }));
        return Response.redirect(base + "?sharedImage=1", 303);
      }
      const text = form.get("text") || form.get("title") || form.get("url") || "";
      return Response.redirect(base + (text ? "?text=" + encodeURIComponent(text) : ""), 303);
    })());
    return;
  }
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
