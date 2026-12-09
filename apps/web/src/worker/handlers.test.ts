import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveProfile } from "../db/repositories/profile";
import { getScraperRun, SCRAPER, setSetting } from "../db/repositories/settings";
import { applications, jobPostings } from "../db/schema";
import { seedLookups } from "../db/seed/seed";
import { createTestDb } from "../db/testing";
import { profileInputSchema } from "../db/validation";
import { handlers } from "./handlers";
import { PermanentTaskError } from "./registry";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
});
afterEach(() => t.cleanup());

const run = (payload: unknown) =>
  handlers.recompute_eligibility?.execute(payload, {
    db: t.db,
    signal: new AbortController().signal,
    taskId: "test-task",
    requestRestart: () => {},
  });

async function setUp(dob: string) {
  await saveProfile(
    t.db,
    profileInputSchema.parse({
      demographics: { dob, category: "cat:obc", domicile_region: "reg:kerala" },
      professional: { years_of_experience: 1 },
    }),
  );
  const [job] = await t.db
    .insert(jobPostings)
    .values({
      sourceType: "MANUAL",
      sectorType: "GOVERNMENT",
      organization: "Org",
      title: "Clerk",
      eligibilityCriteria: { schema_version: 1, age: { max: 30, as_on: "2026-01-01" } },
    })
    .returning({ id: jobPostings.id });
  const [app] = await t.db
    .insert(applications)
    .values({ jobId: job?.id as string, lifecycleStage: "DISCOVERED" })
    .returning({ id: applications.id });
  const id = app?.id as string;
  const load = async () =>
    (await t.db.select().from(applications).where(eq(applications.id, id)))[0];
  return { load };
}

describe("recompute_eligibility handler", () => {
  it("recomputes quietly for an old payload with no report flag", async () => {
    const { load } = await setUp("1994-06-15");
    await run({});
    expect(await load()).toMatchObject({
      eligibilityStatus: "ineligible",
      eligibilityChangedAt: null,
    });

    await saveProfile(
      t.db,
      profileInputSchema.parse({
        demographics: { dob: "1998-06-15", category: "cat:obc", domicile_region: "reg:kerala" },
        professional: { years_of_experience: 1 },
      }),
    );
    await run({});
    expect(await load()).toMatchObject({
      eligibilityStatus: "eligible",
      eligibilityChangedAt: null,
    });
  });

  it("records changed verdicts when the payload asks to report", async () => {
    const { load } = await setUp("1994-06-15");
    await run({ report: false });
    await saveProfile(
      t.db,
      profileInputSchema.parse({
        demographics: { dob: "1998-06-15", category: "cat:obc", domicile_region: "reg:kerala" },
        professional: { years_of_experience: 1 },
      }),
    );
    await run({ report: true });
    expect(await load()).toMatchObject({
      eligibilityStatus: "eligible",
      previousEligibilityStatus: "ineligible",
    });
  });

  it("rejects an invalid payload without retrying", async () => {
    await expect(run({ report: "yes" })).rejects.toBeInstanceOf(PermanentTaskError);
  });
});

describe("backup_export handler", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("fails for good in the demo, which has no data to back up", async () => {
    vi.stubEnv("DEMO_MODE", "1");
    vi.stubEnv("TURSO_DATABASE_URL", "libsql://demo.example.turso.io");
    await expect(
      handlers.backup_export?.execute(
        {},
        {
          db: t.db,
          signal: new AbortController().signal,
          taskId: "test-task",
          requestRestart: () => {},
        },
      ),
    ).rejects.toBeInstanceOf(PermanentTaskError);
  });
});

describe("backup_restore handler", () => {
  afterEach(() => vi.unstubAllEnvs());
  const context = () => ({
    db: t.db,
    signal: new AbortController().signal,
    taskId: "test-task",
    requestRestart: vi.fn(),
  });
  const upload = "upload-00000000-0000-0000-0000-000000000000.zip";

  it("refuses an upload name this app did not make, before doing anything", async () => {
    await expect(
      handlers.backup_restore?.execute({ upload: "../../app.db", key: "a".repeat(64) }, context()),
    ).rejects.toBeInstanceOf(PermanentTaskError);
  });

  it("fails for good in the demo, and without a key", async () => {
    vi.stubEnv("DEMO_MODE", "1");
    vi.stubEnv("TURSO_DATABASE_URL", "libsql://demo.example.turso.io");
    await expect(
      handlers.backup_restore?.execute({ upload, key: "a".repeat(64) }, context()),
    ).rejects.toThrow(/not available in the demo/);
    vi.stubEnv("DEMO_MODE", "0");
    vi.stubEnv("RECOVERY_KEY", "b".repeat(64));
    const ctx = context();
    await expect(handlers.backup_restore?.execute({ upload }, ctx)).rejects.toThrow(
      /key is missing/,
    );
    expect(ctx.requestRestart).not.toHaveBeenCalled();
  });

  it("is marked as holding a secret and as never retried", () => {
    expect(handlers.backup_restore).toMatchObject({ retry: false, secretFields: ["key"] });
  });
});

describe("scrape_source", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("fails for good when a run fails, so the runner does not visit the site again", async () => {
    vi.stubEnv("DEMO_MODE", "0");
    vi.stubEnv("RECOVERY_KEY", "a".repeat(64));
    // A wait longer than a run ends it at the first request, without any pause.
    const answer = vi.fn(
      async () => new Response(null, { status: 503, headers: { "retry-after": "3600" } }),
    );
    vi.stubGlobal("fetch", answer);
    await setSetting(t.db, SCRAPER, { enabled: true, keywords: ["clerk"] });

    const task = handlers.scrape_source?.execute(
      {},
      { db: t.db, signal: new AbortController().signal, taskId: "task", requestRestart: () => {} },
    );
    await expect(task).rejects.toBeInstanceOf(PermanentTaskError);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(await getScraperRun(t.db, "freejobalert")).toMatchObject({
      stoppedBy: "site",
      failures: 1,
    });
  });

  it("ends a manual run that did not happen with the reason, and an automatic one quietly", async () => {
    vi.stubEnv("DEMO_MODE", "0");
    vi.stubEnv("RECOVERY_KEY", "a".repeat(64));
    const answer = vi.fn();
    vi.stubGlobal("fetch", answer);
    await setSetting(t.db, SCRAPER, {
      enabled: false,
      keywords: ["clerk"],
      sources: ["freejobalert"],
    });
    const run = (payload: unknown) =>
      handlers.scrape_source?.execute(payload, {
        db: t.db,
        signal: new AbortController().signal,
        taskId: "task",
        requestRestart: () => {},
      });

    await expect(run({ source: "freejobalert", manual: true })).rejects.toThrow(
      /^Not run: .*switched off/,
    );
    await expect(run({ source: "freejobalert" })).resolves.toBeUndefined();
    await setSetting(t.db, SCRAPER, {
      enabled: true,
      keywords: ["clerk"],
      sources: ["freejobalert"],
    });
    await expect(run({ source: "himalayas", manual: true })).rejects.toThrow(
      "Not run: Himalayas is no longer selected.",
    );
    expect(answer).not.toHaveBeenCalled();
  });
});
