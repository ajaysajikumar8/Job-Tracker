import { afterEach, describe, expect, it } from "vitest";
import { createFetcher, type FetcherOptions, FetchFailed, RunStopped, USER_AGENT } from "./fetcher";
import { fakeClock, fakeSite, reply } from "./testing";

let site: Awaited<ReturnType<typeof fakeSite>>;
afterEach(() => site.close());

async function setUp(
  routes: Parameters<typeof fakeSite>[0],
  options: Partial<FetcherOptions> = {},
) {
  site = await fakeSite({ "/robots.txt": reply(404), ...routes });
  const clock = fakeClock();
  const fetcher = createFetcher({
    origin: site.origin,
    signal: new AbortController().signal,
    now: clock.now,
    pause: clock.pause,
    ...options,
  });
  return { clock, get: (path: string) => fetcher.get(site.origin + path) };
}

const caught = (work: Promise<unknown>) =>
  work.then(
    () => expect.unreachable(),
    (error: unknown) => error,
  );

describe("createFetcher", () => {
  it("reads robots.txt first and once, names itself, and spaces requests 5 seconds apart", async () => {
    const { get, clock } = await setUp({ "/a": reply(200, "A"), "/b": reply(200, "B") });
    expect([await get("/a"), await get("/b")]).toEqual(["A", "B"]);
    expect(site.paths()).toEqual(["/robots.txt", "/a", "/b"]);
    expect(site.asked.every((one) => one.agent === USER_AGENT)).toBe(true);
    expect(clock.waits).toEqual([5000, 5000]);
  });

  it("never asks for what robots.txt disallows", async () => {
    const { get } = await setUp({
      "/robots.txt": reply(200, "User-agent: *\nDisallow: /private"),
    });
    await expect(get("/private/a")).rejects.toThrow("robots.txt does not allow");
    expect(site.paths()).toEqual(["/robots.txt"]);
  });

  it("fetches nothing when robots.txt gets a server error, after two retries", async () => {
    const { get, clock } = await setUp({ "/robots.txt": reply(503), "/a": reply(200, "A") });
    expect(await caught(get("/a"))).toMatchObject({ name: "RunStopped", reason: "site" });
    expect(site.paths()).toEqual(["/robots.txt", "/robots.txt", "/robots.txt"]);
    expect(clock.waits).toEqual([10_000, 30_000]);
  });

  it("retries a server error and gives up after the second retry", async () => {
    const { get } = await setUp({
      "/a": [reply(502), reply(200, "A")],
      "/b": reply(500),
    });
    expect(await get("/a")).toBe("A");
    expect(await caught(get("/b"))).toMatchObject({ name: "FetchFailed", status: 500 });
    expect(site.paths().filter((path) => path === "/b")).toHaveLength(3);
  });

  it("does not retry a missing page", async () => {
    const { get } = await setUp({});
    await expect(get("/gone")).rejects.toBeInstanceOf(FetchFailed);
    expect(site.paths()).toEqual(["/robots.txt", "/gone"]);
  });

  it("waits as Retry-After asks before the next request", async () => {
    const { get, clock } = await setUp({
      "/a": reply(429, "", { "retry-after": "60" }),
      "/b": reply(200, "B"),
    });
    await expect(get("/a")).rejects.toThrow("429");
    expect(await get("/b")).toBe("B");
    expect(clock.waits).toEqual([5000, 60_000]);
  });

  it("ends the run when asked to wait longer than a run lasts, and says until when", async () => {
    const { get, clock } = await setUp({ "/a": reply(503, "", { "retry-after": "3600" }) });
    const error = await caught(get("/a"));
    expect(error).toMatchObject({ reason: "site", holdUntil: clock.now() + 3_600_000 });
    expect(site.paths()).toEqual(["/robots.txt", "/a"]);
  });

  it("ends the run at the second refusal", async () => {
    const { get } = await setUp({ "/a": reply(403), "/b": reply(429), "/c": reply(200) });
    await expect(get("/a")).rejects.toBeInstanceOf(FetchFailed);
    await expect(get("/b")).rejects.toBeInstanceOf(RunStopped);
  });

  it("follows a redirect within the site and refuses one off it", async () => {
    const other = await fakeSite({});
    const { get } = await setUp({
      "/a": reply(301, "", { location: "/b" }),
      "/b": reply(200, "B"),
      "/away": reply(302, "", { location: `${other.origin}/x` }),
    });
    expect(await get("/a")).toBe("B");
    await expect(get("/away")).rejects.toThrow("not on the site");
    expect(other.asked).toEqual([]);
    await other.close();
  });

  it("cuts off an answer over the size limit, whatever length it declares", async () => {
    const { get } = await setUp(
      {
        "/big": (response) => {
          response.write("x".repeat(600));
          response.end("x".repeat(600));
        },
      },
      { limits: { maxBytes: 1000 } },
    );
    await expect(get("/big")).rejects.toThrow("too large");
  });

  it("gives up on an answer that does not finish in time", async () => {
    const { get } = await setUp(
      { "/slow": (response) => void response.write("start") },
      { limits: { timeoutMs: 100, retryWaitsMs: [] } },
    );
    await expect(get("/slow")).rejects.toThrow("did not answer");
  });

  it("stops at the request limit, counting robots.txt and retries", async () => {
    const { get } = await setUp({ "/a": reply(500) }, { limits: { maxRequests: 3 } });
    expect(await caught(get("/a"))).toMatchObject({ reason: "requests" });
    expect(site.asked).toHaveLength(3);
  });

  it("starts no request that could end after the run's time", async () => {
    const { get, clock } = await setUp({ "/a": reply(200, "A") });
    await get("/a");
    clock.advance(10 * 60_000 - 30_000);
    expect(await caught(get("/a"))).toMatchObject({ reason: "time" });
  });

  it("stops at once when the worker shuts down, even while an answer is coming", async () => {
    const stop = new AbortController();
    const { get } = await setUp(
      {
        "/slow": (response) => {
          response.write("start");
          setTimeout(() => stop.abort(new Error("shutting down")), 20);
        },
      },
      { signal: stop.signal },
    );
    await expect(get("/slow")).rejects.toThrow("shutting down");
  });
});
