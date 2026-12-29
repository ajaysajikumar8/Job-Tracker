import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isExportableSetting } from "../backup/registry";
import { acceptBacklogItem } from "../db/repositories/backlog";
import { getDashboard } from "../db/repositories/dashboard";
import {
  anyActive,
  getScrapeTasks,
  heldUntil,
  isDue,
  isStalled,
  nextDueAt,
  requestManualScrape,
  requestScrape,
  STALLED_AFTER_MS,
  scrapeState,
  whyNotRun,
} from "../db/repositories/scraper";
import {
  getScraperRun,
  getScraperSettings,
  SCRAPER,
  SCRAPER_RUN,
  scraperRunKey,
  setSetting,
} from "../db/repositories/settings";
import { backlogItems, jobPostings, tasks } from "../db/schema";
import { createTestDb } from "../db/testing";
import { jobInputSchema, type ScraperRun, type ScraperSource } from "../db/validation";
import { ORIGIN } from "./freejobalert";
import { listUrl } from "./govtjobsalert";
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

async function start(
  routes: Parameters<typeof fakeSite>[0],
  source: ScraperSource = "freejobalert",
) {
  site = await fakeSite({ "/robots.txt": reply(404), ...routes });
  const clock = fakeClock();
  const run = (signal = new AbortController().signal) =>
    runScraper({
      db: t.db,
      signal,
      source,
      origin: site?.origin,
      now: clock.now,
      pause: clock.pause,
    });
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
    expect(await getScraperRun(t.db, "freejobalert")).toEqual(result);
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
    expect(await getScraperRun(t.db, "freejobalert")).toBeUndefined();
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

describe("heldUntil", () => {
  const held = { holdUntil: 5_000 } as ScraperRun;

  it("applies only while the site's wait lasts, unless the developer switch is set", () => {
    expect(heldUntil(undefined, 0)).toBeNull();
    expect(heldUntil({ holdUntil: null } as ScraperRun, 0)).toBeNull();
    expect(heldUntil(held, 4_000)).toBe(5_000);
    expect(heldUntil(held, 5_000)).toBeNull();
    expect(heldUntil(held, 4_000, true)).toBeNull();
  });
});

it("backs up the keywords and keeps the run state with the installation", () => {
  expect(isExportableSetting(SCRAPER)).toBe(true);
  expect(isExportableSetting(SCRAPER_RUN)).toBe(false);
  expect(isExportableSetting(scraperRunKey("freejobalert"))).toBe(false);
  expect(isExportableSetting("scraper_run_himalayas")).toBe(false);
});

describe("the sources", () => {
  it("read as FreeJobAlert alone in settings saved before there were sources", async () => {
    await setSetting(t.db, SCRAPER, { enabled: true, keywords: ["clerk"] });
    expect(await getScraperSettings(t.db)).toEqual({
      enabled: true,
      keywords: ["clerk"],
      sources: ["freejobalert"],
    });
  });

  it("keep FreeJobAlert's run under the key it always had", () => {
    expect(scraperRunKey("freejobalert")).toBe(SCRAPER_RUN);
  });

  it("are not looked in once none is selected", async () => {
    await setSetting(t.db, SCRAPER, { enabled: true, keywords: ["clerk"], sources: [] });
    const { run } = await start({});
    expect(await run()).toBeNull();
    expect(await requestScrape(t.db)).toEqual([]);
    expect(await requestManualScrape(t.db)).toEqual({ status: "off" });
    expect(site?.asked).toEqual([]);
  });
});

describe("requestScrape", () => {
  const queued = async () => (await t.db.select().from(tasks)).length;

  it("queues one run, only while the scraper is on and due", async () => {
    expect(await requestScrape(t.db)).toEqual([]);
    await switchOn([]);
    expect(await requestScrape(t.db)).toEqual([]);
    await switchOn();
    expect(await requestScrape(t.db)).toEqual(["freejobalert"]);
    expect(await requestScrape(t.db)).toEqual([]);
    expect(await queued()).toBe(1);
  });

  it("queues nothing before the next run is due", async () => {
    await switchOn();
    const { run, clock } = await start({ [SITEMAP]: listing([]) });
    await run();
    expect(await requestScrape(t.db, clock.now())).toEqual([]);
    expect(await requestScrape(t.db, clock.now() + 3 * 86_400_000)).toEqual(["freejobalert"]);
  });
});

describe("the keywords of a run", () => {
  it("are kept with it, and a run stored without them still reads", async () => {
    await switchOn(["clerk", "Nurse"]);
    const { run } = await start({ [SITEMAP]: listing([]) });
    const finished = await run();
    expect(finished?.keywords).toEqual(["clerk", "Nurse"]);
    expect((await getScraperRun(t.db, "freejobalert"))?.keywords).toEqual(["clerk", "Nurse"]);

    const { keywords: _kept, ...older } = finished as ScraperRun;
    await setSetting(t.db, SCRAPER_RUN, older);
    expect((await getScraperRun(t.db, "freejobalert"))?.keywords).toEqual([]);
  });
});

describe("a manual run", () => {
  it("runs inside the daily limit, but not while the site asked us to wait", async () => {
    await switchOn();
    const { clock } = await start({ [SITEMAP]: listing([]) });
    const go = (manual: { ignoreHold: boolean }) =>
      runScraper({
        db: t.db,
        signal: new AbortController().signal,
        source: "freejobalert",
        origin: site?.origin,
        now: clock.now,
        pause: clock.pause,
        manual,
      });
    expect(await go({ ignoreHold: false })).not.toBeNull();
    expect(
      await runScraper({ db: t.db, signal: new AbortController().signal, source: "freejobalert" }),
    ).toBeNull();
    expect(await go({ ignoreHold: false })).not.toBeNull();

    const last = await getScraperRun(t.db, "freejobalert");
    await setSetting(t.db, SCRAPER_RUN, { ...last, holdUntil: clock.now() + 3_600_000 });
    expect(await go({ ignoreHold: false })).toBeNull();
    expect(await go({ ignoreHold: true })).not.toBeNull();
  });
});

describe("requestManualScrape", () => {
  const queued = async () => (await t.db.select().from(tasks)).length;

  it("queues one run whenever the scraper is on, even right after a run", async () => {
    expect(await requestManualScrape(t.db)).toEqual({ status: "off" });
    await switchOn();
    const { run, clock } = await start({ [SITEMAP]: listing([]) });
    await run();
    expect(await requestScrape(t.db, clock.now())).toEqual([]);
    expect(await requestManualScrape(t.db, false, clock.now())).toEqual({
      status: "queued",
      sources: ["freejobalert"],
    });
    expect(await requestManualScrape(t.db, false, clock.now())).toEqual({ status: "busy" });
    expect(await queued()).toBe(1);
    const [task] = await t.db.select().from(tasks);
    expect(task?.payload).toEqual({ source: "freejobalert", manual: true, ignoreHold: false });
  });

  it("is refused while the site asked us to wait, unless the switch is set", async () => {
    await switchOn();
    const { run, clock } = await start({ [SITEMAP]: listing([]) });
    await run();
    const last = await getScraperRun(t.db, "freejobalert");
    await setSetting(t.db, SCRAPER_RUN, { ...last, holdUntil: clock.now() + 3_600_000 });
    expect(await requestManualScrape(t.db, false, clock.now())).toEqual({ status: "held" });
    expect(await queued()).toBe(0);
    expect(await requestManualScrape(t.db, true, clock.now())).toEqual({
      status: "queued",
      sources: ["freejobalert"],
    });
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

describe("a Himalayas run", () => {
  const HIMALAYAS = "https://himalayas.app";
  const search = (keyword: string) => `/jobs/api/search?q=${keyword}&country=IN&sort=recent`;
  const job = (slug: string, extra: Record<string, unknown> = {}) => ({
    title: `Engineer ${slug}`,
    companyName: "Example Works",
    excerpt: "A short summary.",
    expiryDate: Date.parse("2027-04-01T12:00:00") / 1000,
    applicationLink: `${HIMALAYAS}/companies/example-works/jobs/${slug}?utm_source=api`,
    guid: `${HIMALAYAS}/companies/example-works/jobs/${slug}`,
    ...extra,
  });
  const jobs = (...list: unknown[]) => reply(200, JSON.stringify({ jobs: list }));
  const switchOnHimalayas = (keywords = ["react"]) =>
    setSetting(t.db, SCRAPER, { enabled: true, keywords, sources: ["himalayas"] });

  it("searches once for each keyword and adds each job once, under its own page", async () => {
    await switchOnHimalayas(["react", "vue"]);
    const { run } = await start(
      {
        [search("react")]: jobs(
          job("a"),
          job("b"),
          job("old", { expiryDate: Date.parse("2027-03-01T12:00:00") / 1000 }),
        ),
        [search("vue")]: jobs(job("b"), job("c"), { title: 5 }),
      },
      "himalayas",
    );
    const result = await run();
    expect(site?.paths()).toEqual(["/robots.txt", search("react"), search("vue")]);
    expect(result).toMatchObject({ error: null, stoppedBy: "done", keywords: ["react", "vue"] });
    expect(result?.counts).toMatchObject({
      listed: 4,
      matched: 4,
      opened: 2,
      created: 3,
      expired: 1,
      invalid: 1,
    });
    const items = await t.db.select().from(backlogItems);
    expect(items.map((item) => item.sourceUrl).sort()).toEqual(
      ["a", "b", "c"].map((slug) => `${HIMALAYAS}/companies/example-works/jobs/${slug}`),
    );
    expect(items[0]).toMatchObject({
      sourceType: "SCRAPER",
      candidate: { sector_type: "PRIVATE", work_model: "remote", deadline_on: "2027-04-01" },
    });
  });

  it("leaves an item the job form accepts, with the listing's last day as its last date", async () => {
    await switchOnHimalayas();
    const { run } = await start({ [search("react")]: jobs(job("a")) }, "himalayas");
    await run();
    const [item] = await t.db.select().from(backlogItems);
    const data = jobInputSchema.parse({
      ...(item?.candidate as object),
      source_url: item?.sourceUrl,
    });
    const accepted = await acceptBacklogItem(t.db, item?.id as string, data);
    expect(accepted.ok).toBe(true);
    const [posting] = await t.db.select().from(jobPostings);
    expect(posting).toMatchObject({
      sectorType: "PRIVATE",
      workModel: "remote",
      deadlineOn: "2027-04-01",
      sourceUrl: `${HIMALAYAS}/companies/example-works/jobs/a`,
    });
  });

  it("finding nothing is an ordinary run, not a failure", async () => {
    await switchOnHimalayas(["ssc"]);
    const { run } = await start({ [search("ssc")]: jobs() }, "himalayas");
    expect(await run()).toMatchObject({
      error: null,
      failures: 0,
      counts: { listed: 0, opened: 1 },
    });
  });

  it("fails, and says the site may have changed, when the reply is not a job list", async () => {
    await switchOnHimalayas();
    const { run } = await start(
      { [search("react")]: reply(200, "<html>moved</html>") },
      "himalayas",
    );
    expect(await run()).toMatchObject({
      stoppedBy: "error",
      failures: 1,
      error: expect.stringMatching(/may have changed/),
    });
    expect(await t.db.select().from(backlogItems)).toEqual([]);
  });

  it("fails when no search could be answered", async () => {
    await switchOnHimalayas(["react", "vue"]);
    const { run } = await start(
      { [search("react")]: reply(404), [search("vue")]: reply(404) },
      "himalayas",
    );
    expect(await run()).toMatchObject({
      error: expect.stringMatching(/^No search could be fetched/),
    });
  });

  it("is limited and recorded on its own, apart from FreeJobAlert", async () => {
    await setSetting(t.db, SCRAPER, {
      enabled: true,
      keywords: ["react"],
      sources: ["freejobalert", "himalayas"],
    });
    const { run, clock } = await start({ [search("react")]: jobs(job("a")) }, "himalayas");
    await run();
    expect(await getScraperRun(t.db, "himalayas")).not.toBeUndefined();
    expect(await getScraperRun(t.db, "freejobalert")).toBeUndefined();
    // Himalayas has run today; FreeJobAlert, which has not, is still due.
    expect(await requestScrape(t.db, clock.now())).toEqual(["freejobalert"]);
    const queued = (await t.db.select().from(tasks)).filter(
      (task) => task.type === "scrape_source",
    );
    expect(queued.map((task) => task.payload)).toEqual([{ source: "freejobalert" }]);
  });
});

describe("a Technopark run", () => {
  const TECHNOPARK = "https://technopark.in";
  const list = (page: number) => `/api/paginated-jobs?page=${page}&search=&type=`;
  const job = (id: number, title: string, company = "Example Soft Pvt Ltd", extra = {}) => ({
    id,
    job_title: title,
    company: { company },
    closing_date: "2027-03-20",
    is_walk_in: 0,
    walk_in_start_date: null,
    ...extra,
  });
  const listPage = (jobs: unknown[], current: number, last: number) =>
    reply(200, JSON.stringify({ current_page: current, last_page: last, data: jobs }));
  const switchOnTechnopark = (keywords = ["java"]) =>
    setSetting(t.db, SCRAPER, { enabled: true, keywords, sources: ["technopark"] });

  it("reads every page and adds the jobs whose title or company holds a keyword, each once", async () => {
    await switchOnTechnopark(["java", "UST"]);
    const { run } = await start(
      {
        [list(1)]: listPage([job(1, "Senior Java Developer"), job(2, "Accountant")], 1, 2),
        [list(2)]: listPage(
          [
            job(1, "Senior Java Developer"),
            job(3, "Tester", "UST Global"),
            job(4, "Old Java Role", "Example", { closing_date: "2027-03-01" }),
            job(5, "Javascript Lead"),
            { id: "bad" },
          ],
          2,
          2,
        ),
      },
      "technopark",
    );
    const result = await run();
    expect(site?.paths()).toEqual(["/robots.txt", list(1), list(2)]);
    expect(result).toMatchObject({ error: null, stoppedBy: "done", keywords: ["java", "UST"] });
    expect(result?.counts).toMatchObject({
      listed: 5,
      openings: 5,
      matched: 3,
      opened: 2,
      created: 2,
      expired: 1,
      invalid: 1,
    });
    const items = await t.db.select().from(backlogItems);
    expect(items.map((item) => item.sourceUrl).sort()).toEqual([
      `${TECHNOPARK}/job-details/1`,
      `${TECHNOPARK}/job-details/3`,
    ]);
    expect(items[0]).toMatchObject({
      sourceType: "SCRAPER",
      candidate: { sector_type: "PRIVATE", work_model: "onsite" },
    });
  });

  it("sends no keyword to the site", async () => {
    await switchOnTechnopark(["secretword"]);
    const { run } = await start({ [list(1)]: listPage([job(1, "Nurse")], 1, 1) }, "technopark");
    expect(await run()).toMatchObject({ error: null });
    expect(site?.paths().join(" ")).not.toContain("secretword");
  });

  it("leaves an item the job form accepts, with a walk-in drive's day in its description", async () => {
    await switchOnTechnopark();
    const { run } = await start(
      {
        [list(1)]: listPage(
          [job(7, "Java Walk-in", "Example", { is_walk_in: 1, walk_in_start_date: "2027-03-19" })],
          1,
          1,
        ),
      },
      "technopark",
    );
    await run();
    const [item] = await t.db.select().from(backlogItems);
    const data = jobInputSchema.parse({
      ...(item?.candidate as object),
      source_url: item?.sourceUrl,
    });
    expect((await acceptBacklogItem(t.db, item?.id as string, data)).ok).toBe(true);
    const [posting] = await t.db.select().from(jobPostings);
    expect(posting).toMatchObject({
      sectorType: "PRIVATE",
      workModel: "onsite",
      deadlineOn: "2027-03-20",
      descriptionText: expect.stringContaining("Walk-in drive on 2027-03-19"),
    });
  });

  it("keeps the jobs read before a page it could not get, and says so", async () => {
    await switchOnTechnopark();
    const { run } = await start(
      { [list(1)]: listPage([job(1, "Java Developer")], 1, 3), [list(2)]: reply(500) },
      "technopark",
    );
    const result = await run();
    expect(result?.counts).toMatchObject({ created: 1, opened: 2, failed: 1 });
    expect(result?.error).toBeNull();
  });

  it("fails, saying the site may have changed, when the reply is not a job list", async () => {
    await switchOnTechnopark();
    const { run } = await start({ [list(1)]: reply(200, "<html>moved</html>") }, "technopark");
    expect(await run()).toMatchObject({
      stoppedBy: "error",
      failures: 1,
      error: expect.stringMatching(/may have changed/),
    });
  });

  it("fails when the list holds no job, which is not a quiet day", async () => {
    await switchOnTechnopark();
    const { run } = await start({ [list(1)]: listPage([], 1, 1) }, "technopark");
    expect(await run()).toMatchObject({
      stoppedBy: "done",
      failures: 1,
      error: "The list held no jobs. The site may have changed.",
    });
  });

  it("fails when not even the first page could be fetched", async () => {
    await switchOnTechnopark();
    const { run } = await start({ [list(1)]: reply(404) }, "technopark");
    expect(await run()).toMatchObject({
      error: expect.stringMatching(/^No page could be fetched/),
    });
  });
});

describe("a run that is already active", () => {
  const sources = ["freejobalert", "himalayas"] as const;
  const switchOnBoth = () =>
    setSetting(t.db, SCRAPER, { enabled: true, keywords: ["clerk"], sources: [...sources] });
  const taskOf = async (source: (typeof sources)[number], status: "queued" | "running" | "done") =>
    t.db.insert(tasks).values({
      type: "scrape_source",
      payload: { source },
      status,
      runAfter: 0,
      dedupeKey: source === "freejobalert" ? "scrape_source" : `scrape_source:${source}`,
    });

  it("is not queued again, while the other source still is", async () => {
    await switchOnBoth();
    await taskOf("himalayas", "running");
    expect(await requestScrape(t.db)).toEqual(["freejobalert"]);
    expect(await requestScrape(t.db)).toEqual([]);
    expect(await requestManualScrape(t.db)).toEqual({ status: "busy" });
  });

  it("leaves a manual run to the sources that are free", async () => {
    await switchOnBoth();
    await taskOf("freejobalert", "queued");
    expect(await requestManualScrape(t.db)).toEqual({ status: "queued", sources: ["himalayas"] });
  });
});

describe("getScrapeTasks", () => {
  it("gives each source its latest task, FreeJobAlert's under the key it always had", async () => {
    const make = (source: string, status: "done" | "failed", dedupeKey: string, at: number) =>
      t.db.insert(tasks).values({
        type: "scrape_source",
        payload: { source },
        status,
        runAfter: 0,
        dedupeKey,
        createdAt: at,
        updatedAt: at,
        lastError: status === "failed" ? "Not run: x" : null,
      });
    await make("freejobalert", "done", "scrape_source", 1_000);
    await make("himalayas", "done", "scrape_source:himalayas", 2_000);
    await make("himalayas", "failed", "scrape_source:himalayas", 3_000);
    const latest = await getScrapeTasks(t.db);
    expect(latest.freejobalert).toMatchObject({ status: "done", createdAt: 1_000 });
    expect(latest.himalayas).toMatchObject({ status: "failed", lastError: "Not run: x" });
    expect(latest.technopark).toBeUndefined();
  });
});

describe("scrapeState", () => {
  const task = (status: "queued" | "running" | "done", createdAt = 0) => ({
    status,
    createdAt,
    updatedAt: createdAt,
    lastError: null,
  });

  it("says what a source's run is doing, and warns of a missing worker only when none is running", () => {
    expect(scrapeState("himalayas", {}, 0)).toBeNull();
    expect(scrapeState("himalayas", { himalayas: task("done") }, 0)).toBeNull();
    expect(scrapeState("himalayas", { himalayas: task("running") }, 0)).toEqual({
      tone: "neutral",
      label: "Running",
    });
    expect(scrapeState("himalayas", { himalayas: task("queued") }, 5_000)).toEqual({
      tone: "neutral",
      label: "Queued",
    });
    const behind = { freejobalert: task("running"), himalayas: task("queued") };
    expect(scrapeState("himalayas", behind, 600_000)).toEqual({
      tone: "neutral",
      label: "Queued, after FreeJobAlert",
    });
    expect(isStalled(behind, 600_000)).toBe(false);
    const alone = { himalayas: task("queued") };
    expect(scrapeState("himalayas", alone, STALLED_AFTER_MS + 1)).toEqual({
      tone: "warn",
      label: "Waiting for the worker",
    });
    expect(isStalled(alone, STALLED_AFTER_MS + 1)).toBe(true);
    expect(anyActive(alone)).toBe(true);
    expect(anyActive({ himalayas: task("done") })).toBe(false);
  });
});

describe("whyNotRun", () => {
  it("names why a run was not made, and has no reason when it was merely not due", async () => {
    expect(await whyNotRun(t.db, "himalayas", false)).toMatch(/switched off/);
    await setSetting(t.db, SCRAPER, {
      enabled: true,
      keywords: ["clerk"],
      sources: ["freejobalert"],
    });
    expect(await whyNotRun(t.db, "himalayas", false)).toBe("Himalayas is no longer selected.");
    expect(await whyNotRun(t.db, "freejobalert", false)).toBeNull();
    const { run, clock } = await start({ [SITEMAP]: listing([]) });
    await run();
    const last = await getScraperRun(t.db, "freejobalert");
    await setSetting(t.db, SCRAPER_RUN, { ...last, holdUntil: clock.now() + 3_600_000 });
    expect(await whyNotRun(t.db, "freejobalert", false, clock.now())).toMatch(
      /FreeJobAlert asked us to wait until/,
    );
    expect(await whyNotRun(t.db, "freejobalert", true, clock.now())).toBeNull();
  });
});

describe("a GovtJobsAlert run", () => {
  const list = (since: string) => {
    const { pathname, search } = new URL(listUrl(1, since));
    return pathname + search;
  };
  const post = (slug: string, post_type: string, last_date: string) => ({
    link: `https://govtjobsalert.in/${slug}/`,
    title: { rendered: "Northvale Water Board Recruitment 2027" },
    modified: "2027-03-09T10:00:00",
    meta: { post_type, last_date, short_title: slug },
  });
  const switchOnGovt = (sources: ScraperSource[] = ["govtjobsalert"]) =>
    setSetting(t.db, SCRAPER, { enabled: true, keywords: [], sources });
  // 60 days before the test clock's day, then two days before the last run.
  const FULL = "2027-01-09";
  const SINCE = "2027-03-08";

  it("needs no keyword, adds only open jobs, and then reads what changed since", async () => {
    await switchOnGovt();
    const { run, clock } = await start(
      {
        [list(FULL)]: reply(
          200,
          JSON.stringify([
            post("open", "Job Post", "20/03/2027"),
            post("closed", "Job Post", "01/03/2027"),
            post("marks", "Result", ""),
          ]),
        ),
        [list(SINCE)]: reply(200, "[]"),
      },
      "govtjobsalert",
    );
    expect(await run()).toMatchObject({
      error: null,
      keywords: [],
      counts: { listed: 3, openings: 2, created: 1, expired: 1 },
    });
    expect((await t.db.select().from(backlogItems)).map((item) => item.sourceUrl)).toEqual([
      "https://govtjobsalert.in/open",
    ]);
    clock.advance(24 * 3_600_000);
    expect(await run()).toMatchObject({ error: null, counts: { listed: 0 } });
    expect(site?.paths().at(-1)).toBe(list(SINCE));
  });

  it("leaves the sources that need a keyword alone while there is none", async () => {
    await switchOnGovt(["freejobalert", "govtjobsalert"]);
    expect(await requestScrape(t.db)).toEqual(["govtjobsalert"]);
    expect(await whyNotRun(t.db, "freejobalert", false)).toBe("FreeJobAlert needs a keyword.");
  });

  const fullPage = Array.from({ length: 100 }, (_, n) =>
    post(`job-${n}`, "Job Post", "20/03/2027"),
  );
  const second = (since: string) => list(since).replace("&page=1&", "&page=2&");

  it("reads on past a full page", async () => {
    await switchOnGovt();
    const { run } = await start(
      {
        [list(FULL)]: reply(200, JSON.stringify(fullPage)),
        [second(FULL)]: reply(200, JSON.stringify([post("last", "Job Post", "20/03/2027")])),
      },
      "govtjobsalert",
    );
    expect(await run()).toMatchObject({ error: null, counts: { opened: 2, created: 101 } });
  });

  it("takes a 400 after a full page as the end of the list", async () => {
    await switchOnGovt();
    const { run } = await start(
      { [list(FULL)]: reply(200, JSON.stringify(fullPage)), [second(FULL)]: reply(400) },
      "govtjobsalert",
    );
    expect(await run()).toMatchObject({
      error: null,
      stoppedBy: "done",
      counts: { failed: 0, created: 100 },
    });
  });

  it("stores nothing when the jobs have lost their last dates", async () => {
    await switchOnGovt();
    const { run } = await start(
      {
        [list(FULL)]: reply(
          200,
          JSON.stringify(fullPage.map((one) => ({ ...one, meta: { ...one.meta, last_date: "" } }))),
        ),
      },
      "govtjobsalert",
    );
    expect(await run()).toMatchObject({ error: expect.stringContaining("last date") });
    expect(await t.db.select().from(backlogItems)).toEqual([]);
  });
});
