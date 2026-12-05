import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isExportableSetting } from "../backup/registry";
import { getDashboard } from "../db/repositories/dashboard";
import { isDue, nextDueAt, requestScrape } from "../db/repositories/scraper";
import { getScraperRun, SCRAPER, SCRAPER_RUN, setSetting } from "../db/repositories/settings";
import { backlogItems, jobPostings, tasks } from "../db/schema";
import { createTestDb } from "../db/testing";
import type { ScraperRun } from "../db/validation";
import { ORIGIN } from "./freejobalert";
import { runScraper } from "./run";
import { fakeClock, fakeSite, reply } from "./testing";

// Invented notices (ADR 0013).

let t: Awaited<ReturnType<typeof createTestDb>>;
let site: Awaited<ReturnType<typeof fakeSite>> | undefined;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(async () => {
  await site?.close();
  site = undefined;
  await t.cleanup();
});

const SITEMAP = "/google-news-sitemap.xml";

const listing = (entries: [slug: string, title: string, day: number][]) =>
  reply(
    200,
    `<urlset>${entries
      .map(
        ([slug, title, day]) => `<url><loc>${ORIGIN}/articles/${slug}</loc>
        <news:publication_date>2027-03-0${day}T10:00:00+05:30</news:publication_date>
        <news:title>${title}</news:title></url>`,
      )
      .join("")}</urlset>`,
  );

const article = (title: string, validThrough = "2027-04-30") =>
  reply(
    200,
    `<script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting",
      title,
      hiringOrganization: { name: "Northvale Water Board" },
      validThrough,
    })}</script>`,
  );

const switchOn = (keywords = ["clerk"]) => setSetting(t.db, SCRAPER, { enabled: true, keywords });

async function start(routes: Parameters<typeof fakeSite>[0]) {
  site = await fakeSite({ "/robots.txt": reply(404), ...routes });
  const clock = fakeClock();
  const run = (signal = new AbortController().signal) =>
    runScraper({ db: t.db, signal, origin: site?.origin, now: clock.now, pause: clock.pause });
  return { clock, run };
}

describe("runScraper", () => {
  it("asks for nothing while it is off or has no keywords", async () => {
    const { run } = await start({});
    expect(await run()).toBeNull();
    await setSetting(t.db, SCRAPER, { enabled: false, keywords: ["clerk"] });
    expect(await run()).toBeNull();
    await switchOn([]);
    expect(await run()).toBeNull();
    expect(site?.asked).toEqual([]);
  });

  it("adds the new openings whose titles hold a keyword, oldest first, under the real address", async () => {
    await switchOn(["clerk", "nurse"]);
    await t.db.insert(backlogItems).values({
      sourceType: "SCRAPER",
      sourceUrl: `${ORIGIN}/articles/rejected`,
      contentHash: "x",
      status: "rejected",
      candidate: {},
    });
    await t.db.insert(jobPostings).values({
      sourceType: "MANUAL",
      sectorType: "GOVERNMENT",
      organization: "Org",
      title: "Clerk",
      sourceUrl: `${ORIGIN}/articles/tracked`,
    });
    const { run } = await start({
      [SITEMAP]: listing([
        ["newer", "NWB Nurse Recruitment 2027 – Apply Online", 5],
        ["older", "NWB Clerk Recruitment 2027 – Apply Online", 2],
        ["rejected", "NWB Clerk Recruitment 2027 – Apply Offline", 3],
        ["tracked", "NWB Clerk Recruitment 2027 – Walkin", 3],
        ["other", "NWB Driver Recruitment 2027 – Apply Online", 3],
        ["result", "NWB Clerk Result 2027 – Download PDF", 3],
      ]),
      "/articles/older": article("NWB Clerk Recruitment 2027 – Apply Online"),
      "/articles/newer": article("NWB Nurse Recruitment 2027 – Apply Online"),
    });

    const result = await run();
    expect(site?.paths()).toEqual(["/robots.txt", SITEMAP, "/articles/older", "/articles/newer"]);
    expect(result).toMatchObject({ error: null, stoppedBy: "done", failures: 0 });
    expect(result?.counts).toMatchObject({
      listed: 6,
      openings: 5,
      matched: 4,
      opened: 2,
      created: 2,
      left: 0,
    });
    const added = (await t.db.select().from(backlogItems)).filter((i) => i.status === "pending");
    expect(added.map((item) => item.sourceUrl).sort()).toEqual([
      `${ORIGIN}/articles/newer`,
      `${ORIGIN}/articles/older`,
    ]);
    expect(await getScraperRun(t.db)).toEqual(result);
  });

  it("counts, and does not add, closed openings, pages without details and missing pages", async () => {
    await switchOn();
    const { run } = await start({
      [SITEMAP]: listing([
        ["closed", "NWB Clerk Recruitment 2027 – Apply Online", 1],
        ["bare", "NWB Clerk Recruitment 2027 – Apply Online", 2],
        ["gone", "NWB Clerk Recruitment 2027 – Apply Online", 3],
        ["open", "NWB Clerk Recruitment 2027 – Apply Online", 4],
      ]),
      "/articles/closed": article("Clerk", "2027-03-09"),
      "/articles/bare": reply(200, "<html></html>"),
      "/articles/open": article("Clerk", "2027-03-10"),
    });
    expect((await run())?.counts).toMatchObject({
      opened: 4,
      expired: 1,
      noPosting: 1,
      failed: 1,
      created: 1,
    });
  });

  it("runs once a day, and later after repeated failures", async () => {
    await switchOn();
    const { run, clock } = await start({ [SITEMAP]: reply(200, "<!DOCTYPE urlset><urlset/>") });
    expect(await run()).toMatchObject({ stoppedBy: "error", failures: 1, lastOkAt: null });
    expect(await run()).toBeNull();
    clock.advance(24 * 3_600_000);
    expect(await run()).toMatchObject({ failures: 2 });
    clock.advance(24 * 3_600_000);
    expect(await run()).toBeNull();
    clock.advance(24 * 3_600_000);
    expect(await run()).toMatchObject({ failures: 3 });
  });

  it("records a site that refuses twice, keeping what the run had done", async () => {
    await switchOn();
    const { run } = await start({
      [SITEMAP]: listing([
        ["a", "NWB Clerk Recruitment 2027 – Apply Online", 1],
        ["b", "NWB Clerk Recruitment 2027 – Apply Online", 2],
        ["c", "NWB Clerk Recruitment 2027 – Apply Online", 3],
      ]),
      "/articles/a": article("Clerk"),
      "/articles/b": reply(403),
      "/articles/c": reply(403),
    });
    expect(await run()).toMatchObject({ stoppedBy: "site", failures: 1, counts: { created: 1 } });
  });

  it("calls a run failed when no article could be fetched", async () => {
    await switchOn();
    const { run } = await start({
      [SITEMAP]: listing([["gone", "NWB Clerk Recruitment 2027 – Apply Online", 1]]),
    });
    expect(await run()).toMatchObject({
      error: "No article could be fetched. The site answered 404.",
      failures: 1,
    });
  });

  it("leaves the rest for the next run at the request limit, without calling it a failure", async () => {
    await switchOn();
    const entries = Array.from(
      { length: 60 },
      (_, i) =>
        [`a${i}`, "NWB Clerk Recruitment 2027 – Apply Online", 1] as [string, string, number],
    );
    const pages = Object.fromEntries(
      entries.map(([slug]) => [`/articles/${slug}`, article("Clerk")]),
    );
    const { run } = await start({ [SITEMAP]: listing(entries), ...pages });
    expect(await run()).toMatchObject({
      error: null,
      stoppedBy: "requests",
      counts: { opened: 48, left: 12 },
    });
    expect(site?.asked).toHaveLength(50);
  });

  it.each<[string, [string, string, number][], string]>([
    ["an empty sitemap", [], "listed no articles"],
    [
      "twenty posts without one opening",
      Array.from({ length: 20 }, (_, i) => [`a${i}`, "Clerk Result 2027", 1]),
      "looks like an opening",
    ],
    [
      "pages that cannot be read",
      ["a", "b", "c"].map((slug) => [slug, "NWB Clerk Recruitment 2027 – Apply Online", 1]),
      "could not be read",
    ],
  ])("calls a run with %s broken", async (_case, entries, message) => {
    await switchOn();
    const bare = Object.fromEntries(["a", "b", "c"].map((s) => [`/articles/${s}`, reply(200)]));
    const { run } = await start({ [SITEMAP]: listing(entries), ...bare });
    const result = await run();
    expect(result).toMatchObject({ failures: 1, lastOkAt: null });
    expect(result?.error).toContain(message);
  });

  it("does not call a quiet day broken", async () => {
    await switchOn(["astronaut"]);
    const { run } = await start({
      [SITEMAP]: listing(
        Array.from({ length: 30 }, (_, i) => [
          `a${i}`,
          "NWB Clerk Recruitment 2027 – Apply Online",
          1,
        ]),
      ),
    });
    expect(await run()).toMatchObject({ error: null, counts: { matched: 0 } });
  });

  it("tries again in 3 hours, without backing off, when nothing answers at all", async () => {
    await switchOn();
    const { run, clock } = await start({ "/robots.txt": (response) => response.destroy() });
    const first = await run();
    expect(first).toMatchObject({
      stoppedBy: "unreachable",
      failures: 0,
      error: "The site could not be reached.",
    });
    expect(nextDueAt(first ?? undefined)).toBe((first?.finishedAt ?? 0) + 3 * 3_600_000);
    clock.advance(3 * 3_600_000);
    expect(await run()).toMatchObject({ stoppedBy: "unreachable", failures: 0 });
  });

  it("backs off by days once nothing has answered four times in a row", async () => {
    await switchOn();
    const { run, clock } = await start({ "/robots.txt": (response) => response.destroy() });
    for (let i = 1; i < 4; i++) {
      expect(await run()).toMatchObject({ unreachable: i, failures: 0 });
      clock.advance(3 * 3_600_000);
    }
    expect(await run()).toMatchObject({ unreachable: 4, failures: 1 });
    clock.advance(3 * 3_600_000);
    expect(await run()).toBeNull();
    clock.advance(21 * 3_600_000);
    expect(await run()).toMatchObject({ unreachable: 5, failures: 2 });
  });

  it("starts the count of unanswered runs again once the site answers", async () => {
    await switchOn();
    const drop = (response: { destroy: () => void }) => void response.destroy();
    const { run, clock } = await start({
      "/robots.txt": [drop, drop, drop, reply(404)],
      [SITEMAP]: listing([["a", "NWB Driver Recruitment 2027 – Apply Online", 1]]),
    });
    expect(await run()).toMatchObject({ unreachable: 1 });
    clock.advance(3 * 3_600_000);
    expect(await run()).toMatchObject({ unreachable: 0, failures: 0, error: null });
  });

  it("counts a server error as the site answering", async () => {
    await switchOn();
    const { run } = await start({ "/robots.txt": reply(503) });
    expect(await run()).toMatchObject({ stoppedBy: "site", failures: 1 });
  });

  it("records nothing when the worker shuts down, so the run can start again", async () => {
    await switchOn();
    const stop = new AbortController();
    const { run } = await start({
      [SITEMAP]: () => stop.abort(new Error("shutting down")),
    });
    await expect(run(stop.signal)).rejects.toThrow("shutting down");
    expect(await getScraperRun(t.db)).toBeUndefined();
  });
});

describe("isDue", () => {
  const last = (finishedAt: string, extra: Partial<ScraperRun> = {}) =>
    ({ finishedAt: Date.parse(finishedAt), failures: 0, holdUntil: null, ...extra }) as ScraperRun;
  const at = (time: string) => Date.parse(time);

  it("waits for a new day and 20 hours, and for as long as the site asked", () => {
    // Without a zone these are local times, so the calendar day is the machine's own.
    expect(isDue(undefined, 0)).toBe(true);
    expect(isDue(last("2027-03-10T01:00:00"), at("2027-03-10T23:00:00"))).toBe(false);
    expect(isDue(last("2027-03-10T09:00:00"), at("2027-03-11T04:00:00"))).toBe(false);
    expect(isDue(last("2027-03-10T09:00:00"), at("2027-03-11T08:00:00"))).toBe(true);
    const held = last("2027-03-10T09:00:00", { holdUntil: at("2027-03-13T00:00:00") });
    expect(isDue(held, at("2027-03-12T09:00:00"))).toBe(false);
  });
});

it("backs up the keywords and keeps the run state with the installation", () => {
  expect(isExportableSetting(SCRAPER)).toBe(true);
  expect(isExportableSetting(SCRAPER_RUN)).toBe(false);
});

describe("requestScrape", () => {
  const queued = async () => (await t.db.select().from(tasks)).length;

  it("queues one run, only while the scraper is on and due", async () => {
    expect(await requestScrape(t.db)).toBe(false);
    await switchOn([]);
    expect(await requestScrape(t.db)).toBe(false);
    await switchOn();
    expect(await requestScrape(t.db)).toBe(true);
    expect(await requestScrape(t.db)).toBe(false);
    expect(await queued()).toBe(1);
  });

  it("queues nothing before the next run is due", async () => {
    await switchOn();
    const { run, clock } = await start({ [SITEMAP]: listing([]) });
    await run();
    expect(await requestScrape(t.db, clock.now())).toBe(false);
    expect(await requestScrape(t.db, clock.now() + 3 * 86_400_000)).toBe(true);
  });
});

describe("the dashboard", () => {
  it("warns of a failed run only while the scraper is on", async () => {
    await switchOn();
    const { run, clock } = await start({ [SITEMAP]: listing([]) });
    await run();
    const warnings = async () =>
      (await getDashboard(t.db, new Date(clock.now()))).reminders.map((r) => r.type);
    expect(await warnings()).toEqual(["scraper_failed"]);
    await setSetting(t.db, SCRAPER, { enabled: false, keywords: ["clerk"] });
    expect(await warnings()).toEqual([]);
  });
});
