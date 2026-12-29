import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { keepOfflineCopy } from "./offline-copy";

// Runs the real service worker against a stand-in cache and network.

const ORIGIN = "https://tracker.test";
const source = readFileSync(join(process.cwd(), "public/app-sw.js"), "utf8");

const PAGE = (chunk: string) =>
  `<main data-local-app><script src="/_next/static/${chunk}"></script></main>`;

function worker(network: () => Promise<Response>, stored?: string, missing = false, full = false) {
  const held = new Map<string, Response>(
    stored === undefined ? [] : [["/app", new Response(stored)]],
  );
  const listeners: Record<string, (event: unknown) => void> = {};
  const name = (key: { url: string } | string) =>
    new URL(typeof key === "string" ? key : key.url, ORIGIN).pathname;
  const cache = {
    put: async (key: { url: string } | string, value: Response) => {
      if (full) throw new Error("QuotaExceededError");
      held.set(name(key), value);
    },
    match: async (key: { url: string } | string) => held.get(name(key))?.clone(),
  };
  runInNewContext(source, {
    URL,
    Response,
    setTimeout: (run: () => void) => setTimeout(run, 5),
    // The page's files are asked for by address, the page itself with its request.
    fetch: async (request: unknown) =>
      typeof request === "string"
        ? new Response("file", { status: missing ? 500 : 200 })
        : network(),
    caches: { open: async () => cache, match: cache.match },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (event: string, run: (value: unknown) => void) => {
        listeners[event] = run;
      },
    },
  });
  const get = (path: string, mode = "navigate") => {
    let answer: Promise<Response> | undefined;
    listeners.fetch?.({
      request: { url: ORIGIN + path, method: "GET", mode },
      respondWith: (value: Promise<Response>) => {
        answer = value;
      },
      waitUntil: () => {},
    });
    return answer;
  };
  const text = async (path: string) => (await get(path))?.text();
  return { get, text, stored: () => held.get("/app")?.clone().text() };
}

const offline = () => Promise.reject(new TypeError("offline"));
const answers =
  (body: string, status = 200) =>
  async () =>
    new Response(body, { status });

describe("service worker", () => {
  it("opens the saved page without a network, whatever the address ends with", async () => {
    for (const path of ["/app", "/app/", "/app?utm_source=x"]) {
      await expect(worker(offline, "saved").text(path)).resolves.toBe("saved");
    }
  });

  it("prefers the saved page to any error page", async () => {
    for (const status of [402, 404, 429, 500]) {
      await expect(worker(answers("broken", status), "saved").text("/app")).resolves.toBe("saved");
    }
  });

  it("serves and saves a new page once its files are in", async () => {
    const sw = worker(answers(PAGE("new.js")), "saved");
    await expect(sw.text("/app")).resolves.toBe(PAGE("new.js"));
    await expect(sw.stored()).resolves.toBe(PAGE("new.js"));
  });

  it("keeps the saved page when a new file cannot be fetched", async () => {
    const sw = worker(answers(PAGE("new.js")), "saved", true);
    await expect(sw.text("/app")).resolves.toBe("saved");
    await expect(sw.stored()).resolves.toBe("saved");
  });

  it("serves a new page that arrived in full, even when storage is full", async () => {
    const sw = worker(answers(PAGE("new.js")), "saved", false, true);
    await expect(sw.text("/app")).resolves.toBe(PAGE("new.js"));
    await expect(sw.stored()).resolves.toBe("saved");
  });

  it("does not take some other page for the app", async () => {
    const sw = worker(answers("<p>Down for maintenance</p>"), "saved");
    await expect(sw.text("/app")).resolves.toBe("saved");
  });

  it("does not wait on a body that stalls", async () => {
    const stalled = async () => new Response(new ReadableStream({ start() {} }));
    await expect(worker(stalled, "saved").text("/app")).resolves.toBe("saved");
  });

  it("passes the server's own answer on when nothing is saved", async () => {
    await expect(worker(answers("broken", 500)).text("/app")).resolves.toBe("broken");
  });
});

describe("the offline copy", () => {
  const at = (path: string) => `${ORIGIN}/_next/static/${path}`;
  const html = (chunk: string) =>
    `<main data-local-app><script src="/_next/static/${chunk}"></script><script>x(\\"/_next/static/${chunk}\\")</script>`;

  function stand(served: string, missing: string[] = []) {
    const held = new Map<string, string>([
      ["/app", html("old.js")],
      [at("old.js"), "old"],
    ]);
    const cache = {
      addAll: async (urls: string[]) => {
        if (urls.some((url) => missing.includes(url))) throw new TypeError("404");
        for (const url of urls) held.set(url, "file");
      },
      put: async (url: string, response: Response) => {
        held.set(url, await response.text());
      },
      keys: async () => [...held.keys()].map((url) => ({ url: new URL(url, ORIGIN).href })),
      delete: async (request: { url: string }) => held.delete(request.url),
    };
    const network = async () => new Response(served);
    return { held, cache: cache as unknown as Cache, network };
  }

  it("caches the files of the page it stores, even when this tab runs older ones", async () => {
    const { held, cache, network } = stand(html("new.js"));
    await keepOfflineCopy(cache, network, ORIGIN, [at("old.js")]);
    expect(held.get("/app")).toBe(html("new.js"));
    expect([...held.keys()]).toEqual(expect.arrayContaining([at("new.js"), at("old.js")]));
  });

  it("keeps the old page when a file of the new one cannot be fetched", async () => {
    const { held, cache, network } = stand(html("new.js"), [at("new.js")]);
    await expect(keepOfflineCopy(cache, network, ORIGIN, [])).rejects.toThrow();
    expect(held.get("/app")).toBe(html("old.js"));
    expect(held.has(at("old.js"))).toBe(true);
  });

  it("does not save some other page", async () => {
    const { held, cache, network } = stand("<p>Down for maintenance</p>");
    await expect(keepOfflineCopy(cache, network, ORIGIN, [])).rejects.toThrow();
    expect(held.get("/app")).toBe(html("old.js"));
  });

  it("drops the files of earlier builds", async () => {
    const { held, cache, network } = stand(html("new.js"));
    await keepOfflineCopy(cache, network, ORIGIN, []);
    expect(held.has(at("old.js"))).toBe(false);
  });
});

describe("visit analytics", () => {
  it("is not loaded by the root layout or the browser edition", () => {
    const files = [
      "src/app/layout.tsx",
      ...["src/app/app", "src/components/local"].flatMap((dir) =>
        readdirSync(dir).map((name) => join(dir, name)),
      ),
    ];
    for (const file of files)
      expect(readFileSync(file, "utf8")).not.toMatch(
        /@vercel\/analytics|site-analytics|SiteAnalytics/,
      );
  });
});
