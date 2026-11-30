// purpose: Service worker caching the patient app shell, latest care plan payload, and TTS audio assets for offline replay.
const SHELL_CACHE = "vani-patient-shell-v1";
const CARE_PLAN_CACHE = "vani-patient-careplan-v1";
const AUDIO_CACHE = "vani-patient-audio-v1";
const SHELL_ASSETS = [
  "/",
  "/manifest.json",
  "/icons/vani-icon-192.svg",
  "/icons/vani-icon-512.svg",
];

function isTtsAudioPathname(pathname) {
  return pathname.startsWith("/v1/tts/audio/") || pathname.startsWith("/tts/");
}

function isCacheableTtsUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      isTtsAudioPathname(parsed.pathname)
    );
  } catch {
    return false;
  }
}

async function cacheAudioUrlIfMissing(cache, rawUrl) {
  if (!isCacheableTtsUrl(rawUrl)) return;
  const resolvedUrl = new URL(rawUrl, self.location.origin).href;
  const existing = await cache.match(resolvedUrl);
  if (existing) return;

  const response = await fetch(resolvedUrl);
  if (response.ok && response.status === 200) {
    await cache.put(resolvedUrl, response.clone());
  }
}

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
            .filter(
              (key) =>
                key !== SHELL_CACHE &&
                key !== CARE_PLAN_CACHE &&
                key !== AUDIO_CACHE
            )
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
  } else if (data.type === "CACHE_TTS_AUDIO") {
    const urls = Array.isArray(data.urls)
      ? data.urls
      : typeof data.url === "string"
        ? [data.url]
        : [];
    if (urls.length === 0) return;

    event.waitUntil(
      caches.open(AUDIO_CACHE).then((cache) =>
        Promise.allSettled(urls.map((u) => cacheAudioUrlIfMissing(cache, u)))
      )
    );
  } else if (data.type === "CLEAR_TTS_AUDIO") {
    event.waitUntil(caches.delete(AUDIO_CACHE));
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

  // CacheFirst for immutable /v1/tts/audio/* and StaleWhileRevalidate for /tts/* prompts (including cross-origin apiBase)
  if (isTtsAudioPathname(url.pathname)) {
    const isPrerenderedPrompt = url.pathname.startsWith("/tts/");
    const isRangeRequest = request.headers.has("range");

    event.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const cached =
          (await cache.match(request)) || (await cache.match(url.href));

        const networkPromise = fetch(request)
          .then((response) => {
            if (response.ok && response.status === 200) {
              void cache.put(url.href, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached && !isRangeRequest) {
          if (isPrerenderedPrompt) {
            event.waitUntil(networkPromise);
          }
          return cached;
        }

        const networkResponse = await networkPromise;
        if (networkResponse) {
          return networkResponse;
        }
        return cached || Response.error();
      })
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
