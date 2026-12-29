// What the browser edition needs to open without a network.

const BUILT = "/_next/static/";

/**
 * Stores the page as the network has it now, together with every file it names, which after a
 * deploy are not the ones this tab is running. The page goes in last, so a failure part way leaves
 * the earlier, matching copy. `loaded` are the built files this tab has fetched, fonts included.
 */
export async function keepOfflineCopy(
  cache: Cache,
  network: (path: string) => Promise<Response>,
  origin: string,
  loaded: string[],
): Promise<void> {
  const page = await network("/app");
  if (!page.ok) throw new Error("The page could not be fetched.");
  const html = await page.clone().text();
  if (!html.includes("data-local-app")) throw new Error("That was not the app's page.");
  const named = [...html.matchAll(/\/_next\/static\/[^"'\\\s<>)]+/g)].map(
    ([path]) => origin + path,
  );
  const files = [...new Set([...named, ...loaded])];
  await cache.addAll([...files, "/app.webmanifest"]);
  await cache.put("/app", page);
  // Files of earlier builds would pile up, in the same space as the user's data.
  for (const request of await cache.keys()) {
    if (request.url.includes(BUILT) && !files.includes(request.url)) await cache.delete(request);
  }
}
