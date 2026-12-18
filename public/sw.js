"use strict";

/**
 * Workbox service worker for Travel Order offline support.
 * - Precaches offline shell fallback (/offline-travel-orders.html, /agent/tasks)
 * - NetworkOnly for /api/travel-orders* (role-scoped; never share)
 * - NetworkFirst for other travel-order / agents API GETs (no short timeout)
 * - StaleWhileRevalidate for Next static chunks
 * - /work/* (and other non-agent) navigations: NetworkOnly + offline fallback
 * - /agent navigations: NetworkFirst + offline fallback (no short timeout)
 * - Background Sync tag wakes clients to flush the Dexie pending queue
 */

/* eslint-disable no-undef */
importScripts("https://storage.googleapis.com/workbox-cdn/releases/7.1.0/workbox-sw.js");

const WB = self.workbox;
const TRAVEL_ORDER_SYNC_TAG = "travel-order-sync";
const SHELL_CACHE = "travel-order-shell-v3";
const PAGES_CACHE = "travel-order-pages-v3";
const API_CACHE = "travel-order-api-v4";
const STATIC_CACHE = "travel-order-static-v3";
const OFFLINE_FALLBACK_URL = "/offline-travel-orders.html";
const SHELL_URLS = [OFFLINE_FALLBACK_URL, "/agent/tasks"];

WB.setConfig({ debug: false });
WB.core.clientsClaim();
WB.core.skipWaiting();

WB.precaching.precacheAndRoute(self.__WB_MANIFEST || []);

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all(
    SHELL_URLS.map(async (url) => {
      try {
        const response = await fetch(url, { credentials: "same-origin", cache: "reload" });
        if (response && response.ok) {
          await cache.put(url, response.clone());
          const pages = await caches.open(PAGES_CACHE);
          await pages.put(url, response.clone());
        }
      } catch {
        // Offline install — keep whatever was already cached.
      }
    }),
  );
}

async function warmShellUrls(urls) {
  const list = Array.isArray(urls) && urls.length ? urls : SHELL_URLS;
  const pages = await caches.open(PAGES_CACHE);
  const shell = await caches.open(SHELL_CACHE);
  await Promise.all(
    list.map(async (url) => {
      try {
        // Only warm dedicated offline shells — never cache live app routes
        // like /work/work-plans (those go stale and force hard refreshes).
        const path = typeof url === "string" ? url : "";
        if (
          path !== OFFLINE_FALLBACK_URL &&
          !path.startsWith("/agent/tasks") &&
          !path.startsWith("/offline")
        ) {
          return;
        }
        const response = await fetch(url, {
          credentials: "same-origin",
          cache: "reload",
        });
        if (response && response.ok) {
          await pages.put(url, response.clone());
          await shell.put(url, response.clone());
        }
      } catch {
        // Ignore warm failures (offline / auth redirect).
      }
    }),
  );
}

async function matchOfflineDocument(request) {
  const pages = await caches.open(PAGES_CACHE);
  const shell = await caches.open(SHELL_CACHE);

  const candidates = [];
  if (request && request.url) {
    candidates.push(request);
    try {
      const u = new URL(request.url);
      candidates.push(u.pathname);
      if (u.pathname.startsWith("/agent")) {
        candidates.push("/agent/tasks");
      }
    } catch {
      // ignore
    }
  }
  candidates.push("/agent/tasks", OFFLINE_FALLBACK_URL);

  for (const key of candidates) {
    const hit = (await pages.match(key)) || (await shell.match(key)) || (await caches.match(key));
    if (hit) return hit;
  }
  return undefined;
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      // Drop superseded caches so the new build is fetched fresh after deploy.
      const keep = new Set([SHELL_CACHE, PAGES_CACHE, API_CACHE, STATIC_CACHE]);
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((name) => name.startsWith("travel-order-") && !keep.has(name))
          .map((name) => caches.delete(name).catch(() => undefined)),
      );
      // Refresh shell when we can; ignore failures.
      await precacheShell();
    })(),
  );
});

// Role-scoped lists must never be shared via SW cache (Personnel-Guard vs travelers
// get different /api/travel-orders payloads for the same URL).
WB.routing.registerRoute(
  ({ url, request }) =>
    request.method === "GET" &&
    (url.pathname === "/api/travel-orders" ||
      url.pathname.startsWith("/api/travel-orders/")),
  new WB.strategies.NetworkOnly(),
);

WB.routing.registerRoute(
  ({ url, request }) =>
    request.method === "GET" &&
    (url.pathname.includes("/travel-orders") || url.pathname.startsWith("/api/agents")),
  new WB.strategies.NetworkFirst({
    cacheName: API_CACHE,
    // Wait for the network — a short timeout was serving stale API JSON while
    // the request was still in flight (felt like the UI needed a hard refresh).
    plugins: [
      new WB.expiration.ExpirationPlugin({ maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 7 }),
    ],
  }),
);

WB.routing.registerRoute(
  ({ request, url }) =>
    request.destination === "script" ||
    request.destination === "style" ||
    url.pathname.startsWith("/_next/static/"),
  new WB.strategies.StaleWhileRevalidate({
    cacheName: STATIC_CACHE,
    plugins: [
      new WB.expiration.ExpirationPlugin({ maxEntries: 160, maxAgeSeconds: 60 * 60 * 24 * 30 }),
    ],
  }),
);

// App routes (/work/*, etc.): always hit the network. Cached HTML was the main
// reason soft navigations looked stuck until a hard refresh.
WB.routing.registerRoute(
  ({ request, url }) =>
    (request.mode === "navigate" || request.destination === "document") &&
    !url.pathname.startsWith("/agent") &&
    url.pathname !== OFFLINE_FALLBACK_URL,
  new WB.strategies.NetworkOnly({
    plugins: [
      {
        handlerDidError: async ({ request }) => matchOfflineDocument(request),
      },
    ],
  }),
);

WB.routing.registerRoute(
  ({ request, url }) =>
    request.mode === "navigate" ||
    (request.destination === "document" &&
      (url.pathname.startsWith("/agent") || url.pathname === OFFLINE_FALLBACK_URL)),
  new WB.strategies.NetworkFirst({
    cacheName: PAGES_CACHE,
    // No networkTimeoutSeconds: waiting beats flashing a day-old shell.
    plugins: [
      new WB.expiration.ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 }),
      {
        handlerDidError: async ({ request }) => matchOfflineDocument(request),
      },
    ],
  }),
);

WB.routing.registerRoute(
  ({ request }) => request.destination === "image" || request.destination === "font",
  new WB.strategies.CacheFirst({
    cacheName: "travel-order-assets",
    plugins: [
      new WB.expiration.ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 }),
    ],
  }),
);

WB.routing.setCatchHandler(async ({ request }) => {
  if (request.mode === "navigate" || request.destination === "document") {
    const fallback = await matchOfflineDocument(request);
    if (fallback) return fallback;
  }
  return Response.error();
});

self.addEventListener("sync", (event) => {
  if (event.tag !== TRAVEL_ORDER_SYNC_TAG) return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: "TRAVEL_ORDER_SYNC" });
      }
    }),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
  if (data.type === "REQUEST_TRAVEL_ORDER_SYNC") {
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: "TRAVEL_ORDER_SYNC" });
      }
    });
  }
  if (data.type === "WARM_TRAVEL_ORDER_SHELL") {
    event.waitUntil(warmShellUrls(data.urls));
  }
});
