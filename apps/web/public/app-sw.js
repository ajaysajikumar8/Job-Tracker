// Offline copy of the browser edition. Built files never change under their name, so they come from
// the cache. The page comes from the network when the whole of it, and every file it names, arrives
// in time; otherwise from the last complete copy.
const CACHE = "job-tracker-app";
const SLOW_MS = 4000;
const PAGE = "/app";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const held = (request) => caches.match(request, { ignoreVary: true });

/** A full cache must never cost the reply that did arrive. */
async function keep(request, response) {
  try {
    const cache = await caches.open(CACHE);
    await cache.put(request, response);
  } catch {}
}

/**
 * Saves the page after every file it names, so a saved copy always works. Throws if the reply is not
 * the whole app; a full cache only means nothing is saved.
 */
async function save(response) {
  const html = await response.clone().text();
  if (!html.includes("data-local-app")) throw new Error("not the app's page");
  const urls = new Set();
  for (const [path] of html.matchAll(/\/_next\/static\/[^"'\\\s<>)]+/g)) {
    urls.add(self.location.origin + path);
  }
  const files = [];
  for (const url of urls) if (!(await held(url))) files.push(url);
  const replies = await Promise.all(
    files.map(async (url) => {
      const file = await fetch(url);
      if (!file.ok) throw new Error("a file of the page is missing");
      return [url, file];
    }),
  );
  try {
    const cache = await caches.open(CACHE);
    for (const [url, file] of replies) await cache.put(url, file);
    await cache.put(PAGE, response);
  } catch {}
}

async function page(event) {
  const reply = fetch(event.request);
  const copy = await held(PAGE);
  if (!copy) return reply;

  const fresh = reply.then(async (response) => {
    // A sign-in redirect belongs to the browser.
    if (response.type === "opaqueredirect") return response;
    if (!response.ok) throw new Error("error page");
    await save(response.clone());
    return response;
  });
  const usable = fresh.catch(() => null);
  event.waitUntil(usable);
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS));
  return (await Promise.race([usable, slow])) ?? copy;
}

async function builtFile(request) {
  const copy = await held(request);
  if (copy) return copy;
  const response = await fetch(request);
  if (response.ok) await keep(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (url.pathname === PAGE || url.pathname === `${PAGE}/`) event.respondWith(page(event));
  } else if (url.pathname.startsWith("/_next/static/")) event.respondWith(builtFile(request));
  else if (url.pathname === "/app.webmanifest" || url.pathname.startsWith("/app-icons/")) {
    event.respondWith(fetch(request).catch(async () => (await held(request)) ?? Response.error()));
  }
});
