// purpose: Minimal service worker caching the patient app shell and latest care plan payload for offline replay.
const SHELL_CACHE = "vani-patient-shell-v1";
const CARE_PLAN_CACHE = "vani-patient-careplan-v1";
const SHELL_ASSETS = [
  "/",
  "/manifest.json",
  "/icons/vani-icon-192.svg",
  "/icons/vani-icon-512.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(url))))
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== CARE_PLAN_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .finally(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "CACHE_CARE_PLAN" && typeof data.key === "string") {
    const cacheUrl = `/_offline/care-plan/${encodeURIComponent(data.key)}`;
    const response = new Response(JSON.stringify(data.payload ?? null), {
      headers: { "Content-Type": "application/json" },
    });
    event.waitUntil(
      caches.open(CARE_PLAN_CACHE).then((cache) => cache.put(cacheUrl, response))
    );
  } else if (data.type === "CLEAR_CARE_PLAN") {
    event.waitUntil(
      typeof data.key === "string"
        ? caches
            .open(CARE_PLAN_CACHE)
            .then((cache) => cache.delete(`/_offline/care-plan/${encodeURIComponent(data.key)}`))
        : caches.delete(CARE_PLAN_CACHE)
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Serve cached offline care-plan payload when requested explicitly
  if (url.origin === self.location.origin && url.pathname.startsWith("/_offline/care-plan/")) {
    event.respondWith(
      caches.open(CARE_PLAN_CACHE).then((cache) =>
        cache.match(url.pathname).then((cached) => cached || Response.error())
      )
    );
    return;
  }

  // Network-first with offline cache fallback for latest prescription payload
  if (url.pathname.endsWith("/rx/latest")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CARE_PLAN_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return cached || Response.error();
        })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Network-first for HTML navigations so / and /s/[token] work offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          return (
            (await caches.match(request)) ||
            (await caches.match("/")) ||
            Response.error()
          );
        })
    );
    return;
  }

  // Stale-while-revalidate for same-origin static assets
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.json"
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
